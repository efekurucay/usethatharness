use crate::catalog;
use anyhow::{Context, Result, ensure};
use clap::Subcommand;
use rmcp::{ServiceExt, model::CallToolRequestParams};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};

#[derive(Subcommand)]
pub enum Action {
    /// Register a trusted local stdio server and index its tools.
    Add {
        name: String,
        executable: PathBuf,
        /// Reuse the process in this directory until idle for ten minutes.
        #[cfg(unix)]
        #[arg(long)]
        session: bool,
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Register an HTTPS MCP endpoint. Resolve its bearer name on every call.
    #[cfg(target_os = "macos")]
    AddHttp {
        name: String,
        url: String,
        #[arg(long)]
        vault_key: String,
    },
    #[cfg(unix)]
    #[command(hide = true)]
    Worker { name: String },
    /// End a shared MCP session in the current folder.
    #[cfg(unix)]
    Stop { name: String },
    /// Replace this server's tools only after successful discovery.
    Refresh { name: String },
    /// Show cached server names and tool counts without launching them.
    List,
    /// Unregister the server and its tools.
    Remove { name: String },
}

fn load(db: &Connection, name: &str) -> Result<Vec<String>> {
    let argv: String = db
        .query_row("SELECT argv FROM mcp_servers WHERE name=?", [name], |r| {
            r.get(0)
        })
        .context("Unknown MCP server")?;
    Ok(serde_json::from_str(&argv)?)
}

fn endpoint(url: &str) -> Result<()> {
    let uri = reqwest::Url::parse(url).map_err(|_| anyhow::anyhow!("Invalid MCP endpoint"))?;
    ensure!(
        url.starts_with("https://")
            && uri.host().is_some()
            && uri.username().is_empty()
            && uri.password().is_none()
            && uri.query().is_none()
            && uri.fragment().is_none(),
        "Use an HTTPS endpoint without credentials, query or fragment"
    );
    Ok(())
}

async fn invoke(
    client: rmcp::service::RunningService<rmcp::RoleClient, ()>,
    request: Option<CallToolRequestParams>,
) -> Result<Value> {
    let result = match request {
        Some(req) => serde_json::to_value(client.call_tool(req).await?),
        None => serde_json::to_value(client.list_all_tools().await?),
    };
    let _ = client.cancel().await;
    Ok(result?)
}

async fn exchange(
    _root: &Path,
    argv: &[String],
    request: Option<CallToolRequestParams>,
) -> Result<Value> {
    let timeout = Duration::from_secs(if request.is_some() { 300 } else { 60 });
    let limit = "MCP timed out. Check side effects before retrying";
    #[cfg(target_os = "macos")]
    if let [url, key] = argv
        && url.starts_with("https://")
    {
        use rmcp::transport::{
            StreamableHttpClientTransport,
            streamable_http_client::StreamableHttpClientTransportConfig,
        };
        endpoint(url)?;
        let token = crate::vault::bearer(_root, key)?;
        let http = reqwest::Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        let config = StreamableHttpClientTransportConfig::with_uri(url.clone()).auth_header(token);
        let transport = StreamableHttpClientTransport::with_client(http, config);
        return tokio::time::timeout(timeout, async {
            let client = ().serve(transport).await.map_err(|_| {
                anyhow::anyhow!(
                    "HTTPS MCP initialization failed. Check endpoint and vault credentials"
                )
            })?;
            invoke(client, request).await
        })
        .await
        .context(limit)?;
    }
    let mut child = tokio::process::Command::new(argv.first().context("Empty MCP command")?)
        .args(&argv[1..])
        .env_remove("UTH_API_TOKEN")
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .context("MCP startup failed")?;
    let pipes = (child.stdout.take().unwrap(), child.stdin.take().unwrap());
    let result = tokio::time::timeout(timeout, async {
        let client = ().serve(pipes).await.context("MCP initialization failed")?;
        invoke(client, request).await
    })
    .await;
    if tokio::time::timeout(Duration::from_millis(500), child.wait())
        .await
        .is_err()
    {
        let _ = child.kill().await;
    }
    result.context(limit)?
}

pub async fn handle(root: &Path, db: &mut Connection, action: Action) -> Result<Value> {
    #[cfg(unix)]
    let persistent = matches!(&action, Action::Add { session: true, .. });
    let (name, argv, new) = match action {
        #[cfg(unix)]
        Action::Worker { name } => {
            let argv = load(db, &name)?;
            ensure!(has_session(db, &name)?, "Session is disabled");
            return crate::session::serve(root, &name, &argv).await;
        }
        #[cfg(unix)]
        Action::Stop { name } => return crate::session::stop(root, &name, &load(db, &name)?).await,
        Action::List => {
            let mut s=db.prepare("SELECT s.name,count(t.id) FROM mcp_servers s LEFT JOIN mcp_tools t ON t.server=s.name GROUP BY s.name ORDER BY s.name")?;
            return Ok(Value::Array(
                s.query_map([], |r| {
                    Ok(json!({"server":r.get::<_,String>(0)?,"tools":r.get::<_,usize>(1)?}))
                })?
                .collect::<rusqlite::Result<_>>()?,
            ));
        }
        Action::Remove { name } => {
            let tx = db.transaction()?;
            ensure!(
                tx.execute("DELETE FROM mcp_servers WHERE name=?", [&name])? == 1,
                "Unknown MCP server"
            );
            tx.execute("DELETE FROM items WHERE kind='mcp' AND location=?", [&name])?;
            tx.commit()?;
            return Ok(json!({"removed":name}));
        }
        Action::Refresh { name } => {
            let argv = load(db, &name)?;
            (name, argv, false)
        }
        #[cfg(target_os = "macos")]
        Action::AddHttp {
            name,
            url,
            vault_key,
        } => {
            endpoint(&url)?;
            (name, vec![url, vault_key], true)
        }
        Action::Add {
            name,
            executable,
            args,
            ..
        } => {
            ensure!(
                executable.is_absolute() && executable.is_file(),
                "Expected absolute server executable path"
            );
            let mut argv = vec![
                executable
                    .to_str()
                    .context("Invalid executable path")?
                    .to_owned(),
            ];
            argv.extend(args);
            (name, argv, true)
        }
    };
    if new {
        ensure!(
            !name.is_empty()
                && name
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c)),
            "Use letters, digits, - or _ for the server name"
        );
        ensure!(
            !db.query_row(
                "SELECT EXISTS(SELECT 1 FROM mcp_servers WHERE name=?)",
                [&name],
                |r| r.get::<_, bool>(0)
            )?,
            "Server already registered"
        );
    }
    let response = exchange(root, &argv, None).await?;
    let tools = response.as_array().context("Invalid tool list")?;
    let tx = db.transaction()?;
    if new {
        tx.execute(
            "INSERT INTO mcp_servers VALUES(?,?)",
            params![name, serde_json::to_string(&argv)?],
        )?;
        #[cfg(unix)]
        if persistent {
            tx.execute("INSERT INTO mcp_sessions VALUES(?)", [&name])?;
        }
    } else {
        ensure!(load(&tx, &name)? == argv, "Server changed during refresh");
        tx.execute("DELETE FROM items WHERE kind='mcp' AND location=?", [&name])?;
        tx.execute("DELETE FROM mcp_tools WHERE server=?", [&name])?;
    }
    for tool in tools {
        let method = tool["name"].as_str().context("Missing MCP tool name")?;
        let id = format!("{name}.{method}");
        let desc = tool["description"]
            .as_str()
            .or(tool["title"].as_str())
            .unwrap_or(method);
        ensure!(
            catalog::insert(&tx, &id, desc, "mcp", &name)?,
            "Duplicate tool ID {id}"
        );
        tx.execute(
            "INSERT INTO mcp_tools VALUES(?,?,?)",
            params![id, name, tool.to_string()],
        )?;
    }
    tx.commit()?;
    Ok(json!({"server":name,"tools":tools.len()}))
}

pub fn describe(db: &Connection, id: &str) -> Result<Value> {
    let mut entry = catalog::get(db, id)?;
    if entry["kind"] == "mcp" {
        let spec: String =
            db.query_row("SELECT spec FROM mcp_tools WHERE id=?", [id], |r| r.get(0))?;
        entry["tool"] = serde_json::from_str(&spec)?;
    }
    Ok(entry)
}

#[cfg(unix)]
fn has_session(db: &Connection, name: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM mcp_sessions WHERE server=?)",
        [name],
        |row| row.get(0),
    )?)
}

pub async fn call(root: &Path, db: &Connection, id: &str, input: Value) -> Result<Value> {
    let entry = describe(db, id)?;
    let name = entry["tool"]["name"]
        .as_str()
        .context("Expected a registered MCP tool")?;
    let argv = load(db, entry["location"].as_str().unwrap())?;
    let Value::Object(args) = input else {
        anyhow::bail!("Tool arguments must be a JSON object")
    };
    let req = CallToolRequestParams::new(name.to_string()).with_arguments(args);
    #[cfg(unix)]
    {
        let server = entry["location"].as_str().unwrap();
        if has_session(db, server)? {
            return crate::session::call(root, server, &argv, req).await;
        }
    }
    exchange(root, &argv, Some(req)).await
}
