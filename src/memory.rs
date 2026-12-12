// Personal notes are opt-in. Catalog discovery never reads this directory.
use anyhow::{Context, Result, ensure};
use clap::{Args, Subcommand};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

#[derive(Args)]
pub struct Memory {
    /// Limit to the global scope, including when reading from a nested folder.
    #[arg(long, global = true, conflicts_with = "folder")]
    global: bool,
    /// Resolve this folder and its parents. Writes target this exact directory.
    #[arg(long, global = true)]
    folder: Option<PathBuf>,
    #[command(subcommand)]
    action: Action,
}
#[derive(Subcommand)]
enum Action {
    /// Create a personal note from stdin. Requires --global or --folder.
    Add { key: String },
    /// Show matching keys without loading note contents.
    List,
    /// Read the nearest matching note.
    Read { key: String },
    /// Delete a note in this exact scope only.
    Forget { key: String },
}
fn validate(key: &str) -> Result<()> {
    ensure!(
        !key.is_empty()
            && key.len() <= 96
            && key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b)),
        "Use a short ASCII note key with letters, digits, - or _"
    );
    Ok(())
}
fn private_dir(dir: &Path) -> Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)?;
    Ok(())
}
fn scopes(root: &Path, args: &Memory) -> Result<Vec<(String, PathBuf)>> {
    let mut out = vec![];
    if !args.global {
        let target = args
            .folder
            .as_deref()
            .unwrap_or(Path::new("."))
            .canonicalize()?;
        ensure!(target.is_dir(), "Expected an existing directory");
        for dir in target.ancestors() {
            let digest = Sha256::digest(dir.as_os_str().as_encoded_bytes());
            out.push((dir.display().to_string(), root.join(format!("{digest:x}"))));
        }
    }
    out.push(("global".into(), root.join("global")));
    Ok(out)
}
pub fn handle(root: &Path, args: Memory) -> Result<Value> {
    let scopes = scopes(&root.join("personal"), &args)?;
    let (scope, dir) = &scopes[0];
    let explicit = args.global || args.folder.is_some();
    match args.action {
        Action::Add { key } => {
            ensure!(explicit, "Choose --global or --folder DIR");
            validate(&key)?;
            let mut s = String::new();
            io::stdin().take(16385).read_to_string(&mut s)?;
            ensure!(
                !s.trim().is_empty() && s.len() <= 16384,
                "Provide a nonempty note up to 16 KiB on stdin"
            );
            private_dir(dir)?;
            let mut opts = fs::OpenOptions::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            let mut file = opts
                .write(true)
                .create_new(true)
                .open(dir.join(format!("{key}.md")))
                .context("Could not create note. Existing notes are never overwritten")?;
            file.write_all(s.as_bytes())?;
            Ok(json!({"added":key,"scope":scope}))
        }
        Action::Forget { key } => {
            ensure!(explicit, "Choose --global or --folder DIR");
            validate(&key)?;
            fs::remove_file(dir.join(format!("{key}.md")))?;
            Ok(json!({"forgot":key,"scope":scope}))
        }
        Action::Read { key } => {
            validate(&key)?;
            for (label, folder) in scopes {
                let p = folder.join(format!("{key}.md"));
                if p.try_exists()? {
                    ensure!(
                        !p.is_symlink() && p.is_file(),
                        "Expected a regular note file"
                    );
                    return Ok(json!({"scope":label,"key":key,"text":fs::read_to_string(p)?}));
                }
            }
            anyhow::bail!("No visible note with this key")
        }
        Action::List => {
            let mut rows = vec![];
            for (label, folder) in scopes {
                if !folder.try_exists()? {
                    continue;
                }
                let mut files = fs::read_dir(folder)?.collect::<io::Result<Vec<_>>>()?;
                files.sort_by_key(|e| e.file_name());
                for f in files {
                    let p = f.path();
                    if f.file_type()?.is_file() && p.extension().is_some_and(|e| e == "md") {
                        rows.push(
                            json!({"key":p.file_stem().unwrap().to_string_lossy(),"scope":label}),
                        );
                    }
                }
            }
            Ok(Value::Array(rows))
        }
    }
}
