use crate::catalog::alternatives;
use anyhow::{Context, Result, ensure};
use clap::Subcommand;
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
    time::Duration,
};

const INLINE: usize = 16384;
const LIFETIME: Duration = Duration::from_secs(3600);

#[derive(Subcommand)]
pub enum Action {
    /// Capture piped text, returning a reference for large results.
    Capture,
    /// Read a byte window, or recover the exact bytes with --full.
    Read {
        id: String,
        #[arg(long, default_value_t = 0)]
        offset: u64,
    },
    /// Search a saved result, including very long lines.
    Search { id: String, query: String },
    /// Delete one result immediately.
    Forget { id: String },
}

fn valid(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}
pub fn expire(root: &Path) -> Result<()> {
    let dir = root.join("outputs");
    if !dir.try_exists()? {
        return Ok(());
    }
    for file in fs::read_dir(dir)? {
        let file = file?;
        if valid(&file.file_name().to_string_lossy())
            && file.file_type()?.is_file()
            && file.metadata()?.modified()?.elapsed().unwrap_or_default() >= LIFETIME
        {
            let _ = fs::remove_file(file.path());
        }
    }
    Ok(())
}

pub enum Data {
    Inline(Vec<u8>),
    Reference(Value),
}
impl Data {
    pub fn print(self, json_mode: bool, mut stream: impl Write) -> Result<()> {
        match self {
            Self::Inline(bytes) if !json_mode => stream.write_all(&bytes)?,
            Self::Inline(bytes) => writeln!(stream, "{}", json!(String::from_utf8_lossy(&bytes)))?,
            Self::Reference(v) => writeln!(stream, "{v}")?,
        }
        Ok(())
    }
}

pub fn capture(root: &Path, mut input: impl Read) -> Result<Data> {
    let mut prefix = Vec::new();
    input
        .by_ref()
        .take(INLINE as u64 + 1)
        .read_to_end(&mut prefix)?;
    if prefix.len() <= INLINE {
        return Ok(Data::Inline(prefix));
    }
    let dir = root.join("outputs");
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(&dir)?;
    let mut nonce = [0; 16];
    getrandom::fill(&mut nonce).map_err(|e| anyhow::anyhow!("{e}"))?;
    let id = format!("{:032x}", u128::from_le_bytes(nonce));
    let mut opts = OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts
        .create_new(true)
        .read(true)
        .write(true)
        .open(dir.join(&id))?;
    f.write_all(&prefix)?;
    let bytes = prefix.len() as u64 + io::copy(&mut input, &mut f)?;
    f.seek(SeekFrom::End(-1024))?;
    let mut tail = vec![];
    f.read_to_end(&mut tail)?;
    Ok(Data::Reference(
        json!({"output_id":id,"bytes":bytes,"truncated":true,"ttl_seconds":LIFETIME.as_secs(),
        "head":String::from_utf8_lossy(&prefix[..1024]),"tail":String::from_utf8_lossy(&tail),
        "search":format!("uth output search {id} 'error|failed'")}),
    ))
}

pub fn handle(root: &Path, action: Action, json_mode: bool, full: bool) -> Result<()> {
    let id = match &action {
        Action::Capture => {
            return capture(root, io::stdin().lock())?.print(json_mode, io::stdout());
        }
        Action::Read { id, .. } | Action::Search { id, .. } | Action::Forget { id } => id,
    };
    ensure!(valid(id), "Invalid output id");
    let p = root.join("outputs").join(id);
    ensure!(!p.is_symlink() && p.is_file(), "Output missing or expired");
    let value = match action {
        Action::Forget { .. } => {
            fs::remove_file(p)?;
            json!({"forgot":id})
        }
        Action::Read { offset, .. } => {
            let mut file = File::open(p)?;
            let len = file.metadata()?.len();
            ensure!(offset <= len, "Offset outside output");
            file.seek(SeekFrom::Start(offset))?;
            if full {
                io::copy(&mut file, &mut io::stdout())?;
                return Ok(());
            }
            let mut page = vec![];
            file.take(INLINE as u64).read_to_end(&mut page)?;
            let end = offset + page.len() as u64;
            json!({"text":String::from_utf8_lossy(&page),"offset":offset,"next":(end<len).then_some(end)})
        }
        Action::Search { query, .. } => {
            let terms = alternatives(&query)?;
            ensure!(query.len() <= 512, "Search terms too long");
            let mut file = File::open(p)?;
            let mut hits = vec![];
            let mut buf = vec![0; 32768];
            let mut base = 0;
            loop {
                let n = file.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                let text = String::from_utf8_lossy(&buf[..n]);
                let lower = text.to_lowercase();
                let mut positions = terms
                    .iter()
                    .flat_map(|term| lower.match_indices(term).take(10).map(|(i, _)| i))
                    .collect::<Vec<_>>();
                positions.sort_unstable();
                positions.dedup();
                for pos in positions {
                    let chars = lower[..pos].chars().count();
                    let i = text.char_indices().nth(chars).map_or(n, |v| v.0);
                    if n == buf.len() && i >= n - 2048 {
                        break;
                    }
                    let excerpt = text
                        .chars()
                        .skip(chars.saturating_sub(100))
                        .take(300)
                        .collect::<String>();
                    hits.push(json!({"offset":base+i,"excerpt":excerpt}));
                    if hits.len() == 10 {
                        break;
                    }
                }
                if hits.len() == 10 || n < buf.len() {
                    break;
                }
                base += n - 2048;
                file.seek(SeekFrom::Start(base as u64))
                    .context("Output seek failed")?;
            }
            Value::Array(hits)
        }
        Action::Capture => unreachable!(),
    };
    println!("{value}");
    Ok(())
}

pub fn child(root: &Path, mut child: std::process::Child, json_mode: bool) -> Result<()> {
    let err = child.stderr.take().unwrap();
    let out = child.stdout.take().unwrap();
    let (stdout, stderr) = std::thread::scope(|scope| {
        let errors = scope.spawn(|| capture(root, err));
        (capture(root, out), errors.join().unwrap())
    });
    let code = child.wait()?.code().unwrap_or(1);
    stderr?.print(false, io::stderr())?;
    stdout?.print(json_mode, io::stdout())?;
    if code != 0 {
        std::process::exit(code)
    }
    Ok(())
}
