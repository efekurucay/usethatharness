use anyhow::{Context, Result, bail, ensure};
use clap::{Args, Subcommand};
use security_framework::passwords::{
    delete_generic_password, get_generic_password, set_generic_password,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
};

#[derive(Args)]
pub struct Vault {
    #[arg(long, conflicts_with = "folder")]
    global: bool,
    #[arg(long)]
    folder: Option<PathBuf>,
    #[command(subcommand)]
    action: Action,
}
#[derive(Subcommand)]
enum Action {
    /// Enter a value privately at the terminal, or pipe it with --stdin.
    Set {
        key: String,
        #[arg(long)]
        stdin: bool,
    },
    /// Show only the source scope.
    Which { key: String },
    /// Delete only from the exact selected scope.
    Forget { key: String },
    /// Inject selected keys into a trusted command. Separate command with --.
    Run {
        #[arg(required = true)]
        keys: Vec<String>,
        #[arg(last = true, required = true)]
        command: Vec<std::ffi::OsString>,
    },
}

fn validate(key: &str) -> Result<()> {
    ensure!(
        !key.is_empty()
            && key.len() <= 128
            && key.bytes().enumerate().all(|(i, b)| b == b'_'
                || b.is_ascii_alphabetic()
                || (i > 0 && b.is_ascii_digit())),
        "Expected an environment name only"
    );
    Ok(())
}

fn resolve(service: &str, scopes: &[String], key: &str) -> Result<(String, String)> {
    validate(key)?;
    for scope in scopes {
        match get_generic_password(service, &account(scope, key)) {
            Ok(bytes) => {
                let value = String::from_utf8(bytes)
                    .map_err(|_| anyhow::anyhow!("Invalid secret encoding"))?;
                ensure!(!value.is_empty() && !value.contains('\0'), "Invalid secret");
                return Ok((scope.clone(), value));
            }
            Err(e) if e.code() == -25300 => continue, // errSecItemNotFound
            Err(e) => return Err(e.into()),
        }
    }
    bail!("No vault entry for {key}")
}
fn account(scope: &str, key: &str) -> String {
    format!("{key}.{:x}", Sha256::digest(scope.as_bytes()))
}

fn context(root: &Path, global: bool, folder: Option<PathBuf>) -> Result<(String, Vec<String>)> {
    fs::create_dir_all(root)?;
    let service = format!(
        "usethatharness.{:x}",
        Sha256::digest(root.canonicalize()?.as_os_str().as_encoded_bytes())
    );
    let mut scopes = vec![];
    if !global {
        let folder = folder
            .unwrap_or_else(|| PathBuf::from("."))
            .canonicalize()?;
        ensure!(folder.is_dir(), "Expected a directory");
        for dir in folder.ancestors() {
            scopes.push(dir.to_str().context("Expected UTF-8 path")?.to_owned());
        }
    }
    scopes.push("global".into());
    Ok((service, scopes))
}

pub fn bearer(root: &Path, key: &str) -> Result<String> {
    let (service, scopes) = context(root, false, None)?;
    Ok(resolve(&service, &scopes, key)?.1)
}

pub fn handle(root: &Path, args: Vault) -> Result<()> {
    let (service, scopes) = context(root, args.global, args.folder)?;
    let scope = &scopes[0];
    let result = match args.action {
        Action::Set { key, stdin } => {
            validate(&key)?;
            let mut value = if stdin {
                use std::io::IsTerminal;
                ensure!(!io::stdin().is_terminal(), "Omit --stdin for hidden entry");
                let mut input = String::new();
                io::stdin().take(16387).read_to_string(&mut input)?;
                if input.ends_with('\n') {
                    input.pop();
                    if input.ends_with('\r') {
                        input.pop();
                    }
                }
                input
            } else {
                rpassword::prompt_password("Secret (hidden): ")?
            };
            ensure!(
                !value.is_empty() && value.len() <= 16384 && !value.contains('\0'),
                "Expected a nonempty value up to 16 KiB"
            );
            set_generic_password(&service, &account(scope, &key), value.as_bytes())?;
            value.clear();
            json!({"set":key,"scope":scope})
        }
        Action::Which { key } => json!({"key":key,"scope":resolve(&service,&scopes,&key)?.0}),
        Action::Forget { key } => {
            validate(&key)?;
            delete_generic_password(&service, &account(scope, &key))?;
            json!({"forgot":key,"scope":scope})
        }
        Action::Run { keys, command } => {
            let mut cmd = Command::new(&command[0]);
            cmd.args(&command[1..]);
            let mut values = vec![];
            for key in keys {
                let (_, value) = resolve(&service, &scopes, &key)?;
                cmd.env(key, &value);
                values.push(value.into_bytes());
            }
            values.sort_by_key(|v| std::cmp::Reverse(v.len()));
            let mut child = cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
            let out = child.stdout.take().unwrap();
            let err = child.stderr.take().unwrap();
            thread::scope(|s| -> Result<()> {
                let stderr = s.spawn(|| mask(err, io::stderr(), &values));
                mask(out, io::stdout(), &values)?;
                stderr.join().unwrap()?;
                Ok(())
            })?;
            std::process::exit(child.wait()?.code().unwrap_or(1))
        }
    };
    println!("{result}");
    Ok(())
}

// Hold partial prefixes across reads so split writes cannot reveal a value.
fn mask(mut input: impl Read, mut output: impl Write, values: &[Vec<u8>]) -> io::Result<()> {
    let mut pending = vec![];
    let mut buf = [0; 8192];
    let mut clean = vec![];
    loop {
        let n = input.read(&mut buf)?;
        pending.extend_from_slice(&buf[..n]);
        let mut pos = 0;
        while pos < pending.len() {
            let tail = &pending[pos..];
            if n != 0
                && values
                    .iter()
                    .any(|v| v.len() > tail.len() && v.starts_with(tail))
            {
                break;
            }
            if let Some(v) = values.iter().find(|v| tail.starts_with(v)) {
                clean.extend_from_slice(b"[REDACTED]");
                pos += v.len();
            } else {
                clean.push(tail[0]);
                pos += 1;
            }
        }
        output.write_all(&clean)?;
        output.flush()?;
        clean.clear();
        pending.drain(..pos);
        if n == 0 {
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn split_prefix() {
        let mut data = vec![b'.'; 8190];
        data.extend_from_slice(b"abcde abc ab");
        let mut out = vec![];
        mask(
            data.as_slice(),
            &mut out,
            &[b"abcde".to_vec(), b"abc".to_vec()],
        )
        .unwrap();
        assert_eq!(&out[8190..], b"[REDACTED] [REDACTED] ab");
    }
}
