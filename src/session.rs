use anyhow::{Context, Result, ensure};
use rmcp::{ServiceExt, model::CallToolRequestParams};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::ErrorKind,
    os::unix::fs::{DirBuilderExt, PermissionsExt},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{UnixListener, UnixStream},
    time::timeout,
};

fn socket(root: &Path, name: &str, argv: &[String]) -> Result<PathBuf> {
    let dir = root.join("sessions");
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&dir)?;
    let meta = dir.symlink_metadata()?;
    ensure!(
        meta.is_dir() && meta.permissions().mode() & 0o077 == 0,
        "Expected private session directory"
    );
    let mut hash = Sha256::new();
    hash.update(serde_json::to_vec(&(name, argv))?);
    hash.update(std::env::current_dir()?.as_os_str().as_encoded_bytes());
    Ok(dir.join(&format!("{:x}", hash.finalize())[..20]))
}

pub async fn call(
    root: &Path,
    name: &str,
    argv: &[String],
    req: CallToolRequestParams,
) -> Result<Value> {
    let file = socket(root, name, argv)?;
    let mut conn = match UnixStream::connect(&file).await {
        Ok(conn) => conn,
        Err(e) if matches!(e.kind(), ErrorKind::ConnectionRefused | ErrorKind::NotFound) => {
            let mut worker = tokio::process::Command::new(std::env::current_exe()?)
                .arg("--home")
                .arg(root)
                .args(["mcp", "worker", name])
                .env_remove("UTH_API_TOKEN")
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .stdout(Stdio::null())
                .spawn()?;
            tokio::spawn(async move {
                let _ = worker.wait().await;
            });
            timeout(Duration::from_secs(5), async {
                loop {
                    tokio::time::sleep(Duration::from_millis(25)).await;
                    if let Ok(s) = UnixStream::connect(&file).await {
                        return s;
                    }
                }
            })
            .await
            .context("Unable to start local MCP session")?
        }
        Err(e) => return Err(e.into()),
    };
    // Never replay a request after it may have reached the server.
    conn.write_all(&serde_json::to_vec(&req)?).await?;
    conn.shutdown().await?;
    let mut buf = Vec::new();
    timeout(Duration::from_secs(365), conn.read_to_end(&mut buf))
        .await
        .context("MCP session timed out. Check side effects before retrying")??;
    let mut reply: Value = serde_json::from_slice(&buf)
        .context("Session ended. Check side effects before retrying")?;
    ensure!(
        reply.get("result").is_some(),
        "MCP session failed. Check side effects before retrying"
    );
    Ok(reply["result"].take())
}

pub async fn stop(root: &Path, name: &str, argv: &[String]) -> Result<Value> {
    let file = socket(root, name, argv)?;
    match UnixStream::connect(file).await {
        Ok(mut conn) => {
            conn.write_all(b"stop").await?;
            conn.shutdown().await?;
            let mut buf = Vec::new();
            timeout(Duration::from_secs(5), conn.read_to_end(&mut buf)).await??;
            Ok(json!({"stopped":name}))
        }
        Err(e) if matches!(e.kind(), ErrorKind::ConnectionRefused | ErrorKind::NotFound) => {
            Ok(json!({"stopped":false}))
        }
        Err(e) => Err(e.into()),
    }
}
struct Cleanup(PathBuf);
impl Drop for Cleanup {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

pub async fn serve(root: &Path, name: &str, argv: &[String]) -> Result<Value> {
    let file = socket(root, name, argv)?;
    // Concurrent cold starts must not unlink a live worker's socket.
    let lock = fs::File::create(file.with_extension("lock"))?;
    lock.try_lock()?;
    if file.exists() {
        fs::remove_file(&file)?;
    }
    let listener = UnixListener::bind(&file)?;
    let _cleanup = Cleanup(file);
    let mut child = tokio::process::Command::new(&argv[0])
        .args(&argv[1..])
        .kill_on_drop(true)
        .env_remove("UTH_API_TOKEN")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let client = timeout(
        Duration::from_secs(60),
        ().serve((child.stdout.take().unwrap(), child.stdin.take().unwrap())),
    )
    .await??;
    while let Ok(accepted) = timeout(Duration::from_secs(600), listener.accept()).await {
        let (mut conn, _) = accepted?;
        let mut buf = Vec::new();
        if !matches!(
            timeout(
                Duration::from_secs(5),
                (&mut conn).take(16 * 1024 * 1024).read_to_end(&mut buf)
            )
            .await,
            Ok(Ok(_))
        ) {
            continue;
        }
        if buf == b"stop" {
            drop(_cleanup);
            break;
        }
        let Ok(req) = serde_json::from_slice::<CallToolRequestParams>(&buf) else {
            continue;
        };
        let reply = match timeout(Duration::from_secs(300), client.call_tool(req)).await {
            Ok(Ok(result)) => json!({"result":result}),
            _ => json!({"error":true}),
        };
        let _ = conn.write_all(&serde_json::to_vec(&reply)?).await;
        if client.is_closed() {
            break;
        }
    }
    let _ = client.cancel().await;
    Ok(Value::Null)
}
