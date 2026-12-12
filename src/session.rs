use anyhow::{Context, Result, ensure};
use rmcp::{ServiceExt, model::CallToolRequestParams};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    time::timeout,
};

fn socket(root: &Path, name: &str, argv: &[String]) -> Result<PathBuf> {
    let dir = root.join("sessions");
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&dir)?;
        let meta = dir.symlink_metadata()?;
        ensure!(
            meta.is_dir() && meta.permissions().mode() & 0o077 == 0,
            "Expected private session directory"
        );
    }
    #[cfg(windows)]
    fs::create_dir_all(&dir)?;
    let mut hash = Sha256::new();
    hash.update(env!("CARGO_PKG_VERSION"));
    hash.update(serde_json::to_vec(&(name, argv))?);
    hash.update(std::env::current_dir()?.as_os_str().as_encoded_bytes());
    Ok(dir.join(&format!("{:x}", hash.finalize())[..20]))
}

#[cfg(unix)]
mod transport {
    pub use tokio::net::{UnixListener as Listener, UnixStream as Stream};
}

#[cfg(windows)]
mod transport {
    use super::*;
    use std::io;
    use tokio::net::windows::named_pipe::{
        ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
    };

    // An inherited pipe handle keeps the caller waiting for EOF after uth exits.
    pub fn detach_stdio() -> io::Result<()> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Foundation::{
            HANDLE_FLAG_INHERIT, INVALID_HANDLE_VALUE, SetHandleInformation,
        };
        for handle in [
            io::stdin().as_raw_handle(),
            io::stdout().as_raw_handle(),
            io::stderr().as_raw_handle(),
        ] {
            if !handle.is_null() && handle != INVALID_HANDLE_VALUE {
                // SAFETY: the process owns these live standard handles. Only inheritance changes.
                if unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) } == 0 {
                    return Err(io::Error::last_os_error());
                }
            }
        }
        Ok(())
    }
    pub struct Stream;
    impl Stream {
        pub async fn connect(file: &Path) -> io::Result<NamedPipeClient> {
            let descriptor = fs::read(file)?;
            if descriptor.len() != 32 {
                return Err(ErrorKind::NotFound.into());
            }
            let mut client = ClientOptions::new().open(pipe(&descriptor))?;
            client.write_all(&descriptor[16..]).await?;
            Ok(client)
        }
    }
    fn pipe(d: &[u8]) -> String {
        format!(
            r"\\.\pipe\uth-{:032x}",
            u128::from_le_bytes(d[..16].try_into().unwrap())
        )
    }
    pub struct Listener {
        server: NamedPipeServer,
        descriptor: [u8; 32],
    }
    impl Listener {
        pub fn bind(file: &Path) -> Result<Self> {
            let mut descriptor = [0; 32];
            getrandom::fill(&mut descriptor)
                .map_err(|_| anyhow::anyhow!("Cannot generate pipe identity"))?;
            let server = ServerOptions::new()
                .first_pipe_instance(true)
                .reject_remote_clients(true)
                .create(pipe(&descriptor))?;
            fs::write(file, descriptor)?;
            Ok(Self { server, descriptor })
        }
        pub async fn accept(&mut self) -> io::Result<(NamedPipeServer, ())> {
            loop {
                self.server.connect().await?;
                let next = ServerOptions::new()
                    .reject_remote_clients(true)
                    .create(pipe(&self.descriptor))?;
                let mut conn = std::mem::replace(&mut self.server, next);
                // Pipe names are enumerable. Keep the proof in the user's private UTH home.
                let mut proof = [0; 16];
                if matches!(
                    timeout(Duration::from_secs(5), conn.read_exact(&mut proof)).await,
                    Ok(Ok(_))
                ) && proof == self.descriptor[16..]
                {
                    return Ok((conn, ()));
                }
            }
        }
    }
}
use transport::{Listener, Stream};

// Named pipes cannot signal the end of a request by closing only the write half.
async fn send(conn: &mut (impl tokio::io::AsyncWrite + Unpin), bytes: &[u8]) -> Result<()> {
    conn.write_u32(bytes.len().try_into()?).await?;
    conn.write_all(bytes).await?;
    Ok(())
}

async fn receive(conn: &mut (impl tokio::io::AsyncRead + Unpin), max: usize) -> Result<Vec<u8>> {
    let len = conn.read_u32().await? as usize;
    ensure!(len <= max, "MCP frame too large");
    let mut bytes = Vec::new();
    conn.take(len as u64).read_to_end(&mut bytes).await?;
    ensure!(bytes.len() == len, "Incomplete MCP frame");
    Ok(bytes)
}

pub async fn call(
    root: &Path,
    name: &str,
    argv: &[String],
    req: CallToolRequestParams,
) -> Result<Value> {
    let file = socket(root, name, argv)?;
    let mut conn = match Stream::connect(&file).await {
        Ok(conn) => conn,
        Err(e) if matches!(e.kind(), ErrorKind::ConnectionRefused | ErrorKind::NotFound) => {
            #[cfg(windows)]
            transport::detach_stdio()?;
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
                    if let Ok(s) = Stream::connect(&file).await {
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
    send(&mut conn, &serde_json::to_vec(&req)?).await?;
    let buf = timeout(
        Duration::from_secs(365),
        receive(&mut conn, u32::MAX as usize),
    )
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
    match Stream::connect(&file).await {
        Ok(mut conn) => {
            send(&mut conn, b"stop").await?;
            let reply = timeout(Duration::from_secs(5), receive(&mut conn, 16)).await??;
            ensure!(reply == b"ok", "Worker did not confirm stop");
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
    let listener = Listener::bind(&file)?;
    #[cfg(windows)]
    let mut listener = listener;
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
        let Ok(Ok(buf)) =
            timeout(Duration::from_secs(5), receive(&mut conn, 16 * 1024 * 1024)).await
        else {
            continue;
        };
        if buf == b"stop" {
            drop(_cleanup);
            send(&mut conn, b"ok").await?;
            break;
        }
        let Ok(req) = serde_json::from_slice::<CallToolRequestParams>(&buf) else {
            continue;
        };
        let reply = match timeout(Duration::from_secs(300), client.call_tool(req)).await {
            Ok(Ok(result)) => json!({"result":result}),
            _ => json!({"error":true}),
        };
        let _ = send(&mut conn, &serde_json::to_vec(&reply)?).await;
        if client.is_closed() {
            break;
        }
    }
    let _ = client.cancel().await;
    Ok(Value::Null)
}
