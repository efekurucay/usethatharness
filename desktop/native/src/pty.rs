use crate::{Event, Proxy};
use anyhow::{Result, ensure};
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::{
    io::{Read, Write},
    path::Path,
    sync::mpsc::{Receiver, SyncSender, sync_channel},
    thread,
};

pub fn size(cols: u16, rows: u16) -> Result<PtySize> {
    ensure!(
        (2..=1000).contains(&cols) && (2..=500).contains(&rows),
        "Invalid dimensions"
    );
    Ok(PtySize {
        cols,
        rows,
        ..Default::default()
    })
}

pub struct Pane {
    pub name: String,
    pub master: Box<dyn MasterPty + Send>,
    pub input: SyncSender<String>,
    pub output: Receiver<Vec<u8>>,
    pub waiting: bool,
    pub exit: Option<u32>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

impl Drop for Pane {
    fn drop(&mut self) {
        if self.exit.is_none() {
            let _ = self.killer.kill();
        }
    }
}

impl Pane {
    pub fn start(
        id: u64,
        name: String,
        mode: &str,
        cli: &Path,
        dimensions: PtySize,
        proxy: Proxy,
    ) -> Result<Self> {
        let pair = native_pty_system().openpty(dimensions)?;
        let mut cmd = if mode == "attach" {
            let mut c = CommandBuilder::new(cli);
            c.args(["workspace", "attach", &name]);
            c
        } else if mode == "shell" {
            #[cfg(windows)]
            let c = {
                let mut c = CommandBuilder::new("powershell.exe");
                c.args(["-NoLogo", "-NoProfile"]);
                c
            };
            #[cfg(not(windows))]
            let c =
                CommandBuilder::new(std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into()));
            c
        } else {
            let mut c = CommandBuilder::new(cli);
            c.args(["workspace", "run", &name]);
            c
        };
        cmd.cwd(std::env::current_dir()?);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        let mut reader = pair.master.try_clone_reader()?;
        let mut writer = pair.master.take_writer()?;
        let mut child = pair.slave.spawn_command(cmd)?;
        drop(pair.slave);
        let killer = child.clone_killer();
        // Never wait for a slow PTY on the window thread.
        let (input, keys) = sync_channel::<String>(128);
        thread::spawn(move || {
            for text in keys {
                if writer.write_all(text.as_bytes()).is_err() {
                    break;
                }
            }
        });
        let (tx, output) = sync_channel(16);
        thread::spawn(move || {
            let mut buf = [0; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        if tx.send(buf[..n].to_vec()).is_err()
                            || proxy.send_event(Event::Ready(id)).is_err()
                        {
                            break;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
            let code = child.wait().map_or(1, |s| s.exit_code());
            let _ = proxy.send_event(Event::Exit(id, code));
        });
        Ok(Self {
            name,
            master: pair.master,
            input,
            output,
            waiting: false,
            exit: None,
            killer,
        })
    }
}
