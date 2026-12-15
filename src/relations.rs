use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

pub struct Links {
    names: HashMap<PathBuf, Option<PathBuf>>,
}

fn adr(s: &str) -> Option<&str> {
    let digits = s.strip_prefix("ADR-")?.split('-').next()?;
    (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
        .then_some(&s[..4 + digits.len()])
}

impl Links {
    pub fn new(files: &[PathBuf], roots: &[PathBuf], scope: &Path) -> Self {
        let mut names = HashMap::new();
        for file in files {
            let mut aliases = vec![file.clone(), file.strip_prefix(scope).unwrap().to_owned()];
            for root in roots {
                if let Ok(rel) = file.strip_prefix(root) {
                    aliases.push(rel.to_owned());
                    if let Some(name) = root.file_name() {
                        aliases.push(Path::new(name).join(rel));
                    }
                }
            }
            if let Some(id) = file.file_stem().and_then(|s| s.to_str()).and_then(adr) {
                aliases.push(id.into());
            }
            for key in aliases {
                let entry = names.entry(key).or_insert_with(|| Some(file.clone()));
                if entry.as_ref() != Some(file) {
                    *entry = None;
                }
            }
        }
        Self { names }
    }

    pub fn record(&self, db: &Connection, file: &Path, text: &str, digest: &[u8]) -> Result<()> {
        let mut decision = None;
        let mut fenced = false;
        let mut insert = db.prepare_cached("INSERT OR IGNORE INTO links VALUES(?,?,?)")?;
        for (i, line) in text.lines().enumerate() {
            if line.trim_start().starts_with("```") {
                fenced = !fenced;
                continue;
            }
            if fenced {
                continue;
            }
            if i < 20
                && decision.is_none()
                && file
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .and_then(adr)
                    .is_some()
            {
                decision = line
                    .trim_start_matches([' ', '-', '*'])
                    .strip_prefix("Status:")
                    .map(|s| {
                        s.trim_matches([' ', '*'])
                            .chars()
                            .take(160)
                            .collect::<String>()
                    });
            }
            let links = line
                .split("](")
                .skip(1)
                .filter_map(|s| s.split_once(')').map(|p| p.0));
            let literals = line.split('`').skip(1).step_by(2);
            let decisions = line
                .split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '/' | '_' | '\\'))
                .filter(|s| adr(s) == Some(*s));
            for raw in links.chain(literals).chain(decisions) {
                let name = raw.split('#').next().unwrap().trim();
                if !(name.ends_with(".md") || name.ends_with(".mdx") || adr(name).is_some())
                    || Path::new(name).is_absolute()
                {
                    continue;
                }
                let mut local = file.parent().unwrap().to_owned();
                for part in Path::new(name).components() {
                    match part {
                        std::path::Component::ParentDir => {
                            local.pop();
                        }
                        std::path::Component::Normal(n) => local.push(n),
                        _ => {}
                    }
                }
                if let Some(Some(target)) = self
                    .names
                    .get(&local)
                    .or_else(|| self.names.get(Path::new(name)))
                    && target != file
                {
                    insert.execute(params![file.to_str(), target.to_str(), i + 1])?;
                }
            }
        }
        db.execute(
            "INSERT INTO documents VALUES(?,?,?)",
            params![file.to_str(), digest, decision],
        )?;
        Ok(())
    }
}

fn unchanged(file: &Path, digest: &[u8]) -> bool {
    file.canonicalize().as_deref().ok() == Some(file)
        && fs::read(file).is_ok_and(|s| Sha256::digest(s)[..] == *digest)
}

pub fn check(db: &Connection, files: Vec<PathBuf>) -> Result<Value> {
    let mut current = files.into_iter().collect::<std::collections::BTreeSet<_>>();
    let mut changed = vec![];
    let mut missing = vec![];
    let mut stmt = db.prepare("SELECT file,digest FROM documents ORDER BY file")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let file = PathBuf::from(row.get::<_, String>(0)?);
        if !current.remove(&file) {
            missing.push(file);
        } else if !unchanged(&file, &row.get::<_, Vec<u8>>(1)?) {
            changed.push(file);
        }
    }
    Ok(
        json!({"clean":current.is_empty() && changed.is_empty() && missing.is_empty(),"added":current,"changed":changed,"missing":missing}),
    )
}

pub fn related(db: &Connection, file: &Path, limit: usize) -> Result<Value> {
    let name = file.to_str().context("Invalid document path")?;
    let digest: Vec<u8> = db
        .query_row("SELECT digest FROM documents WHERE file=?", [name], |r| {
            r.get(0)
        })
        .context("Choose an indexed document")?;
    ensure!(
        unchanged(file, &digest),
        "Source changed. Run uth docs refresh"
    );
    let mut stmt=db.prepare("SELECT d.file,d.digest,d.decision,l.src,l.line FROM links l JOIN documents d ON d.file=CASE WHEN l.src=?1 THEN l.dst ELSE l.src END WHERE l.src=?1 OR l.dst=?1 ORDER BY l.src=?1 DESC,d.decision IS NOT NULL DESC,l.line,d.file LIMIT ?2")?;
    let mut rows = stmt.query(params![name, limit])?;
    let mut out = vec![];
    while let Some(row) = rows.next()? {
        let other = PathBuf::from(row.get::<_, String>(0)?);
        ensure!(
            unchanged(&other, &row.get::<_, Vec<u8>>(1)?),
            "Related source changed. Run uth docs refresh"
        );
        let src: String = row.get(3)?;
        out.push(json!({"file":other,"direction":if src==name{"out"}else{"in"},"source_line":row.get::<_,usize>(4)?,"decision_status":row.get::<_,Option<String>>(2)?}));
    }
    Ok(Value::Array(out))
}
