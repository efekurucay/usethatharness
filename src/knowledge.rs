use crate::catalog::alternatives;
use anyhow::{Context, Result, ensure};
use clap::{Args, Subcommand};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Args)]
pub struct Docs {
    /// Resolve documentation relative to this directory.
    #[arg(long, default_value = ".", global = true)]
    folder: PathBuf,
    #[command(subcommand)]
    action: Action,
}
#[derive(Subcommand)]
enum Action {
    /// Replace this folder's document index with Markdown from these roots.
    Index {
        #[arg(required = true)]
        roots: Vec<PathBuf>,
    },
    /// Find passages from the nearest indexed ancestor.
    Search {
        query: String,
        #[arg(long, default_value_t = 3)]
        limit: usize,
    },
    /// Rebuild the nearest index from its registered roots.
    Refresh,
    Info,
    /// Remove only the index belonging to this exact folder.
    Remove,
}

fn db_path(base: &Path, scope: &Path) -> PathBuf {
    let digest = Sha256::digest(scope.as_os_str().as_encoded_bytes());
    base.join("docs").join(format!("{digest:x}.db"))
}
fn scan(root: &Path, files: &mut Vec<PathBuf>) -> Result<()> {
    for entry in fs::read_dir(root)? {
        let e = entry?;
        let name = e.file_name();
        let s = name.to_string_lossy();
        if s.starts_with('.') || matches!(s.as_ref(), "target" | "node_modules" | "vendor" | "dist")
        {
            continue;
        }
        let ty = e.file_type()?;
        if ty.is_dir() {
            scan(&e.path(), files)?
        } else if ty.is_file() && (s.ends_with(".md") || s.ends_with(".mdx")) {
            files.push(e.path())
        }
    }
    Ok(())
}
fn build(db: &mut Connection, roots: Vec<PathBuf>, scope: &Path) -> Result<Value> {
    let mut files = vec![];
    for root in &roots {
        scan(root, &mut files).with_context(|| root.display().to_string())?
    }
    files.sort();
    files.dedup();
    let tx = db.transaction()?;
    tx.execute_batch(
        "DROP TABLE IF EXISTS passages; DROP TABLE IF EXISTS sources;
    CREATE VIRTUAL TABLE passages USING fts5(title,body,content='');
    CREATE TABLE sources(id INTEGER PRIMARY KEY,file TEXT,line INTEGER,digest BLOB);
    CREATE TABLE IF NOT EXISTS config(roots TEXT); DELETE FROM config;",
    )?;
    tx.execute(
        "INSERT INTO config VALUES(?)",
        [serde_json::to_string(&roots)?],
    )?;
    let mut count = 0;
    {
        let mut ins = tx.prepare("INSERT INTO passages(rowid,title,body) VALUES(?,?,?)")?;
        let mut source = tx.prepare("INSERT INTO sources VALUES(?,?,?,?)")?;
        for file in &files {
            let text = fs::read_to_string(file).with_context(|| file.display().to_string())?;
            let digest = Sha256::digest(text.as_bytes());
            let mut title = String::new();
            let mut body = String::new();
            let mut first = 1;
            let mut fenced = false;
            for (i, line) in text.lines().map(Some).chain([None]).enumerate() {
                let last = line.is_none();
                let line = line.unwrap_or_default();
                if line.trim_start().starts_with("```") {
                    fenced = !fenced
                }
                let heading = !fenced
                    && line.starts_with('#')
                    && line.trim_start_matches('#').starts_with(' ');
                if last || heading || body.len() >= 2800 {
                    if !body.trim().is_empty() {
                        count += 1;
                        ins.execute(params![count, title, body])?;
                        source.execute(params![count, file.to_str(), first, &digest[..]])?;
                    }
                    first = i + 1;
                    body.clear();
                    if heading {
                        title = line.trim_start_matches('#').trim().to_string()
                    }
                }
                body.push_str(line);
                body.push('\n');
            }
        }
    }
    tx.commit()?;
    Ok(json!({"scope":scope,"files":files.len(),"passages":count}))
}

pub fn index_here(base: &Path, roots: Vec<PathBuf>) -> Result<Value> {
    handle(
        base,
        Docs {
            folder: ".".into(),
            action: Action::Index { roots },
        },
    )
}

pub fn handle(base: &Path, args: Docs) -> Result<Value> {
    let dir = args.folder.canonicalize()?;
    ensure!(dir.is_dir(), "Expected a directory");
    if let Action::Index { roots } = args.action {
        let roots = roots
            .iter()
            .map(fs::canonicalize)
            .collect::<std::io::Result<Vec<_>>>()?;
        ensure!(
            roots.iter().all(|p| p.starts_with(&dir)),
            "Roots must be inside the selected scope"
        );
        fs::create_dir_all(base.join("docs"))?;
        return build(&mut Connection::open(db_path(base, &dir))?, roots, &dir);
    }
    if matches!(args.action, Action::Remove) {
        fs::remove_file(db_path(base, &dir))?;
        return Ok(json!({"removed":dir}));
    }
    let scope = dir
        .ancestors()
        .find(|p| db_path(base, p).is_file())
        .context(
            "No local index here. Run uth docs index <wiki-directory> from the project root",
        )?;
    let mut db = Connection::open(db_path(base, scope))?;
    let raw: String = db.query_row("SELECT roots FROM config", [], |r| r.get(0))?;
    let roots: Vec<PathBuf> = serde_json::from_str(&raw)?;
    match args.action {
        Action::Info => Ok(
            json!({"scope":scope,"roots":roots,"passages":db.query_row("SELECT count(*) FROM sources",[],|r|r.get::<_,usize>(0))?}),
        ),
        Action::Refresh => {
            for r in &roots {
                ensure!(r.canonicalize()? == *r, "Document root moved")
            }
            build(&mut db, roots, scope)
        }
        Action::Search { query, limit } => {
            ensure!((1..=20).contains(&limit), "Use a limit of 1 to 20");
            let phrases = alternatives(&query)?;
            let expr = phrases
                .iter()
                .map(|s| format!("\"{}\"", s.replace('"', "\"\"")))
                .collect::<Vec<_>>()
                .join(" OR ");
            let mut stmt=db.prepare("SELECT file,line,digest FROM passages JOIN sources ON sources.id=passages.rowid WHERE passages MATCH ? ORDER BY bm25(passages,5,1),sources.id LIMIT ?")?;
            let mut rows = stmt.query(params![expr, limit])?;
            let mut hits = vec![];
            while let Some(row) = rows.next()? {
                let file = PathBuf::from(row.get::<_, String>(0)?);
                ensure!(
                    file.canonicalize().ok().as_ref() == Some(&file),
                    "Source moved. Run uth docs refresh"
                );
                let line: usize = row.get(1)?;
                let text = fs::read_to_string(&file)?;
                ensure!(
                    Sha256::digest(text.as_bytes())[..] == row.get::<_, Vec<u8>>(2)?,
                    "Source changed. Run uth docs refresh"
                );
                let mut bytes = 0;
                let offset = text
                    .lines()
                    .skip(line - 1)
                    .take_while(|line| {
                        let include = bytes < 2800;
                        bytes += line.len() + 1;
                        include
                    })
                    .position(|line| {
                        let lower = line.to_lowercase();
                        phrases.iter().any(|q| lower.contains(q))
                    })
                    .unwrap_or(0);
                let line = line + offset;
                let excerpt = text
                    .lines()
                    .skip(line - 1)
                    .take(12)
                    .collect::<Vec<_>>()
                    .join("\n");
                let lower = excerpt.to_lowercase();
                let start = phrases
                    .iter()
                    .filter_map(|q| lower.find(q))
                    .min()
                    .map(|pos| lower[..pos].chars().count().saturating_sub(90))
                    .unwrap_or(0);
                hits.push(json!({"file":file,"line":line,"excerpt":excerpt.chars().skip(start).take(640).collect::<String>()}));
            }
            Ok(Value::Array(hits))
        }
        _ => unreachable!(),
    }
}
