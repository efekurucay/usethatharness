mod api;
mod catalog;
mod knowledge;
mod mcp;
mod memory;
mod output;
mod relations;
mod review;
mod session;
mod setup;
mod vault;
mod workspace;
use anyhow::{Context, Result, ensure};
use clap::{Parser, Subcommand};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{self, Read, Write},
    path::PathBuf,
    process::Command,
};

#[derive(Parser)]
#[command(
    version,
    about = "Discover local skills and commands. Start with search, then grep or show."
)]
struct Args {
    #[arg(long, global = true)]
    json: bool,
    /// Bypass output storage and forward complete tool results.
    #[arg(long, global = true)]
    full: bool,
    #[arg(long, global = true)]
    home: Option<PathBuf>,
    #[command(subcommand)]
    action: Action,
}
#[derive(Subcommand)]
enum Action {
    /// Discover project actions and manage checkout-local terminals.
    #[command(subcommand)]
    Workspace(workspace::Action),
    /// Local weekly coding activity, feedback and discovery counters.
    #[command(subcommand)]
    Review(review::Action),
    /// Discover local skills and optionally configure agents and project docs.
    Setup(setup::Args),
    /// Use named system credential entries scoped to a folder or globally.
    Vault(vault::Vault),
    /// Capture, search and recover temporary output.
    #[command(subcommand)]
    Output(output::Action),
    /// Index and search local project documentation.
    Docs(knowledge::Docs),
    /// Serve local REST or Streamable HTTP MCP with UTH_API_TOKEN.
    Serve(api::Args),
    /// Manage local stdio MCP servers.
    #[command(subcommand)]
    Mcp(mcp::Action),
    /// Invoke a registered MCP tool with a JSON object or - for stdin.
    Call {
        id: String,
        #[arg(default_value = "{}")]
        input: String,
    },
    /// Replace the skill index from trusted directories. First occurrence wins.
    Index {
        #[arg(required = true)]
        roots: Vec<PathBuf>,
    },
    /// Check catalog integrity and local paths without starting tools.
    Doctor,
    /// List capabilities by type or MCP server.
    List(Filter),
    /// Search metadata with one phrase or alternatives like 'web speed|lighthouse'.
    Search {
        #[command(flatten)]
        filter: Filter,
        query: String,
        #[arg(long, default_value_t = 3)]
        limit: usize,
    },
    /// Find the first literal match per skill. Separate alternatives with |.
    Grep {
        query: String,
        #[arg(long, default_value_t = 5)]
        limit: usize,
    },
    Describe {
        id: String,
    },
    /// Read a skill when needed.
    Show {
        id: String,
    },
    /// Register an executable or local connector adapter by absolute path.
    Add {
        id: String,
        executable: PathBuf,
        description: String,
    },
    /// Unregister a command without deleting the executable.
    Remove {
        id: String,
    },
    /// Run a registered executable with literal arguments.
    Run {
        id: String,
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Run trusted JavaScript from stdin with Node and the local user's permissions.
    Exec,
    /// Manage personal notes explicitly. No automatic writes or recall.
    Memory(memory::Memory),
    /// Interactive, read-only terminal catalog.
    Ui,
}
#[derive(clap::Args)]
struct Filter {
    #[arg(long, value_name = "skill|mcp|command")]
    kind: Option<String>,
    /// Exact registered MCP server alias.
    #[arg(long)]
    server: Option<String>,
}
impl Filter {
    fn scope(&self) -> Result<catalog::Scope<'_>> {
        catalog::Scope::new(self.kind.as_deref(), self.server.as_deref())
    }
}

fn show(entries: &[Value]) {
    for row in entries {
        let preview = row["description"]
            .as_str()
            .unwrap_or_default()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        println!(
            "  ID: {}  ·  {}\n      {}",
            row["id"].as_str().unwrap(),
            row["kind"].as_str().unwrap(),
            preview.chars().take(70).collect::<String>()
        );
    }
}
fn ui(db: &Connection) -> Result<()> {
    let rows = catalog::list(db)?;
    let count = rows.iter().filter(|x| x["kind"] == "skill").count();
    let tools = rows.iter().filter(|x| x["kind"] == "mcp").count();
    println!(
        "\n  USE THAT HARNESS    /    local catalog      {count} skills   ·   {} commands   ·   {tools} MCP tools",
        rows.len() - count - tools
    );
    println!("  /list   /skills   /commands   /mcp   /next   /prev   /info ID   /quit");
    println!("  Search with one phrase or alternatives separated by |");
    let mut results = rows.clone();
    let size = 6;
    let mut page = 0;
    loop {
        let start = page * size;
        let end = (start + size).min(results.len());
        if results.is_empty() {
            println!("\n  No results. Try English keywords or uth grep.")
        } else {
            println!(
                "\n  {}–{} of {}    ·    page {} of {}\n",
                start + 1,
                end,
                results.len(),
                page + 1,
                results.len().div_ceil(size)
            );
            show(&results[start..end]);
        }
        loop {
            print!("\n  uth › ");
            io::stdout().flush()?;
            let mut line = String::new();
            if io::stdin().read_line(&mut line)? == 0 {
                return Ok(());
            }
            let q = line.trim();
            match q {
                "/quit" => return Ok(()),
                "/next" | "" => {
                    if end < results.len() {
                        page += 1;
                    }
                    break;
                }
                "/prev" => {
                    page = page.saturating_sub(1);
                    break;
                }
                "/list" => results = rows.clone(),
                "/skills" | "/commands" | "/mcp" => {
                    results = rows
                        .iter()
                        .filter(|x| x["kind"] == q.trim_start_matches('/').trim_end_matches('s'))
                        .cloned()
                        .collect()
                }
                _ if q.starts_with("/info ") => {
                    match catalog::get(db, q[6..].trim()) {
                        Ok(v) => println!(
                            "\n  {}  ·  {}\n  {}\n  {}",
                            v["id"], v["kind"], v["description"], v["location"]
                        ),
                        Err(e) => println!("{e}"),
                    }
                    continue;
                }
                _ => {
                    let started = std::time::Instant::now();
                    match catalog::search(db, q, rows.len(), Default::default()) {
                        Ok(items) => results = items,
                        Err(e) => {
                            println!("{e}");
                            continue;
                        }
                    }
                    println!(
                        "  Search   ·   {:.2} ms",
                        started.elapsed().as_secs_f64() * 1000.
                    );
                }
            }
            page = 0;
            break;
        }
    }
}
fn runtime() -> Result<tokio::runtime::Runtime> {
    Ok(tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?)
}
fn main() -> Result<()> {
    let a = Args::parse();
    let root = a
        .home
        .or_else(|| env::var_os("UTH_HOME").map(PathBuf::from))
        .or_else(|| env::home_dir().map(|home| home.join(".local/share/usethatharness")))
        .context("Set UTH_HOME to a private local directory")?;
    if let Action::Review(action) = a.action {
        return review::handle(&root, action, a.json);
    }
    if let Action::Vault(args) = a.action {
        return vault::handle(&root, args);
    }
    if let Action::Workspace(action) = a.action {
        let verifying = matches!(action, workspace::Action::Verify { .. });
        let result = workspace::handle(action, &root)?;
        if a.json {
            println!("{result}");
        } else {
            println!("{result:#}");
        }
        if verifying && result["ready"] != true {
            std::process::exit(1);
        }
        return Ok(());
    }
    output::expire(&root)?;
    if let Action::Output(action) = a.action {
        return output::handle(&root, action, a.json, a.full);
    }
    if let Action::Memory(args) = a.action {
        let v = memory::handle(&root, args)?;
        if a.json {
            println!("{v}")
        } else {
            println!("{v:#}")
        }
        return Ok(());
    }
    if let Action::Serve(args) = a.action {
        return runtime()?.block_on(api::serve(root, args));
    }
    let mut db = catalog::open(&root)?;
    let searching = matches!(a.action, Action::Search { .. });
    let v = match a.action {
        Action::Docs(args) => knowledge::handle(&root, args)?,
        Action::Index { roots } => catalog::index(&mut db, &roots, true)?,
        Action::Setup(args) => return setup::run(&root, &mut db, args, a.json),
        Action::Doctor => catalog::doctor(&db)?,
        Action::List(filter) => Value::Array(filter.scope()?.list(&db)?),
        Action::Mcp(action) => runtime()?.block_on(mcp::handle(&root, &mut db, action))?,
        Action::Call { id, input } => {
            let args = if input == "-" {
                serde_json::from_reader(io::stdin().lock())?
            } else {
                serde_json::from_str(&input)?
            };
            let result = runtime()?.block_on(mcp::call(&root, &mut db, &id, args))?;
            if a.full {
                result
            } else {
                let mut bytes = serde_json::to_vec(&result)?;
                bytes.push(b'\n');
                return output::capture(&root, &bytes[..])?.print(false, io::stdout());
            }
        }
        Action::Search {
            query,
            limit,
            filter,
        } => {
            let hits = catalog::preview(&db, &query, limit, filter.scope()?)?;
            if limit > 0 {
                review::record(
                    &root,
                    review::Event::Search(hits.as_array().is_some_and(Vec::is_empty)),
                );
            }
            if !a.json && hits.as_array().is_some_and(Vec::is_empty) {
                println!(
                    "No results. Retry once with short English synonyms separated by |. Omit generic words."
                );
                return Ok(());
            }
            hits
        }
        Action::Grep { query, limit } => {
            let mut hits = vec![];
            ensure!(!query.trim().is_empty(), "Empty query");
            let needles = catalog::alternatives(&query)?;
            for e in catalog::list(&db)? {
                if hits.len() >= limit {
                    break;
                }
                if e["kind"] != "skill" {
                    continue;
                }
                let file = e["location"].as_str().unwrap();
                let content = fs::read_to_string(file)
                    .with_context(|| format!("Reindex missing skill {file}"))?;
                for (i, line) in content.lines().enumerate() {
                    let lower = line.to_lowercase();
                    if let Some((pos, needle)) = needles
                        .iter()
                        .filter_map(|n| lower.find(n).map(|pos| (pos, n)))
                        .min()
                    {
                        let start = lower[..pos].chars().count().saturating_sub(55);
                        hits.push(json!({"id":e["id"],"line":i+1,"phrase":needle,"match":line.chars().skip(start).take(160).collect::<String>()}));
                        break;
                    }
                }
            }
            Value::Array(hits)
        }
        Action::Describe { id } => mcp::describe(&db, &id)?,
        Action::Show { id } => {
            let e = catalog::get(&db, &id)?;
            ensure!(e["kind"] == "skill", "Use describe for commands");
            let s = fs::read_to_string(e["location"].as_str().unwrap())?;
            review::record(
                &root,
                review::Event::Read(&id, (!a.json).then_some(s.as_str())),
            );
            if !a.json {
                print!("{s}");
                return Ok(());
            }
            json!(s)
        }
        Action::Add {
            id,
            executable,
            description,
        } => {
            ensure!(
                executable.is_absolute() && executable.is_file(),
                "Expected an absolute path to a file"
            );
            ensure!(
                !id.is_empty()
                    && id
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c)),
                "Invalid ID"
            );
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                ensure!(
                    executable.metadata()?.permissions().mode() & 0o111 != 0,
                    "File is not executable"
                );
            }
            let file = executable;
            ensure!(
                catalog::insert(
                    &db,
                    &id,
                    &description,
                    "command",
                    &file.display().to_string()
                )?,
                "ID already registered"
            );
            json!({"registered":id})
        }
        Action::Remove { id } => {
            ensure!(
                db.execute("DELETE FROM items WHERE id=? AND kind='command'", [&id])? == 1,
                "Unknown command"
            );
            json!({"removed":id})
        }
        Action::Run { id, args } => {
            let e = catalog::get(&db, &id)?;
            ensure!(e["kind"] == "command", "Skills are instructions, use show");
            let mut c = Command::new(e["location"].as_str().unwrap());
            c.args(args);
            if !a.full {
                c.stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::piped());
                return output::child(&root, c.spawn()?, a.json);
            }
            if !a.json {
                std::process::exit(c.status()?.code().unwrap_or(1))
            }
            let out = c.output()?;
            ensure!(
                out.status.success(),
                "{}: {}",
                out.status,
                String::from_utf8_lossy(&out.stderr)
            );
            json!(String::from_utf8_lossy(&out.stdout))
        }
        Action::Exec => {
            let mut code = String::new();
            io::stdin().read_to_string(&mut code)?;
            let mut node = Command::new("node");
            node.args(["-e", include_str!("exec.cjs")])
                .env("UTH_BIN", env::current_exe()?)
                .env("UTH_HOME", root.canonicalize()?)
                .stdin(std::process::Stdio::piped());
            if !a.full {
                node.stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::piped());
            }
            let mut child = node.spawn()?;
            child.stdin.take().unwrap().write_all(code.as_bytes())?;
            if !a.full {
                return output::child(&root, child, false);
            }
            std::process::exit(child.wait()?.code().unwrap_or(1))
        }
        Action::Workspace(_) | Action::Vault(_) | Action::Review(_) => unreachable!(),
        Action::Ui => return ui(&db),
        Action::Output(_) | Action::Memory(_) | Action::Serve(_) => unreachable!(),
    };
    if !a.json
        && let Some(arr) = v.as_array()
        && arr.first().is_some_and(|e| e.get("kind").is_some())
    {
        show(arr);
        if searching && arr.iter().any(|row| row["kind"] == "skill") {
            println!("Read a matching skill with: uth show ID");
        }
    } else {
        println!(
            "{}",
            if a.json {
                v.to_string()
            } else {
                format!("{v:#}")
            }
        )
    }
    Ok(())
}
