use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::{fs, path::Path};

pub fn open(root: &Path) -> Result<Connection> {
    fs::create_dir_all(root)?;
    let db = Connection::open(root.join("catalog.db"))?;
    db.execute_batch("PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS mcp_servers(name TEXT PRIMARY KEY,argv TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS mcp_sessions(server TEXT PRIMARY KEY REFERENCES mcp_servers(name) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS mcp_tools(id TEXT PRIMARY KEY,server TEXT NOT NULL REFERENCES mcp_servers(name) ON DELETE CASCADE,spec TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS items USING fts5(id,description,kind UNINDEXED,location UNINDEXED);")?;
    Ok(db)
}

pub const SHORTCUT_MARKER: &str = "<!-- uth:shortcut -->";

fn scan(dir: &Path, rows: &mut Vec<(String, String, String)>) -> Result<()> {
    let mut paths = fs::read_dir(dir)?
        .map(|p| p.map(|e| e.path()))
        .collect::<std::io::Result<Vec<_>>>()?;
    paths.sort();
    for p in paths {
        if p.is_symlink() {
            continue;
        }
        if p.is_dir() {
            if !matches!(
                p.file_name().and_then(|s| s.to_str()),
                Some(".trash" | ".git" | "node_modules" | "target")
            ) {
                scan(&p, rows)?;
            }
        } else if p.ends_with("SKILL.md") {
            let text = fs::read_to_string(&p)?;
            if text.lines().any(|line| line == SHORTCUT_MARKER) {
                continue;
            }
            let mut lines = text.lines();
            if lines.next() != Some("---") {
                continue;
            }
            let header: Vec<_> = lines.take_while(|l| l.trim() != "---").collect();
            let Some(i) = header.iter().position(|s| s.starts_with("description:")) else {
                continue;
            };
            let mut desc = header[i]["description:".len()..]
                .trim()
                .trim_matches(['|', '>', '"', '\''])
                .to_owned();
            for s in header[i + 1..]
                .iter()
                .take_while(|s| s.starts_with([' ', '\t']))
            {
                desc.push(' ');
                desc.push_str(s.trim());
            }
            let id = header
                .iter()
                .find_map(|s| s.strip_prefix("name:"))
                .map(|s| s.trim().trim_matches(['"', '\'']))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    p.parent()
                        .unwrap()
                        .file_name()
                        .unwrap()
                        .to_str()
                        .unwrap_or("")
                });
            ensure!(!id.is_empty(), "Missing skill ID in {}", p.display());
            rows.push((
                id.into(),
                desc.trim().into(),
                p.canonicalize()?.display().to_string(),
            ));
        }
    }
    Ok(())
}

pub fn index(db: &mut Connection, roots: &[std::path::PathBuf], replace: bool) -> Result<Value> {
    let mut rows = vec![];
    for root in roots {
        scan(root, &mut rows).with_context(|| root.display().to_string())?;
    }
    ensure!(
        !replace || !rows.is_empty(),
        "No skill descriptions found, index unchanged"
    );
    let tx = db.transaction()?;
    if replace {
        tx.execute("DELETE FROM items WHERE kind='skill'", [])?;
    }
    let mut duplicates = vec![];
    for (id, desc, location) in rows {
        if !insert(&tx, &id, &desc, "skill", &location)? {
            duplicates.push(id);
        }
    }
    tx.commit()?;
    let count: usize = db.query_row("SELECT count(*) FROM items WHERE kind='skill'", [], |r| {
        r.get(0)
    })?;
    Ok(json!({"skills":count,"skipped_duplicates":duplicates}))
}

pub fn insert(
    db: &Connection,
    id: &str,
    description: &str,
    kind: &str,
    location: &str,
) -> Result<bool> {
    Ok(db.execute(
        "INSERT INTO items(id,description,kind,location)
         SELECT ?1,?2,?3,?4 WHERE NOT EXISTS(SELECT 1 FROM items WHERE id=?1)",
        params![id, description, kind, location],
    )? == 1)
}

fn entry(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(
        json!({"id":r.get::<_,String>(0)?,"description":r.get::<_,String>(1)?,"kind":r.get::<_,String>(2)?,"location":r.get::<_,String>(3)?}),
    )
}
pub fn get(db: &Connection, id: &str) -> Result<Value> {
    db.query_row("SELECT * FROM items WHERE id=?", [id], entry)
        .with_context(|| format!("Unknown capability {id}"))
}
pub fn list(db: &Connection) -> Result<Vec<Value>> {
    Scope::default().list(db)
}

#[derive(Clone, Copy, Default)]
pub struct Scope<'a> {
    kind: Option<&'a str>,
    server: Option<&'a str>,
}

impl<'a> Scope<'a> {
    pub fn new(kind: Option<&'a str>, server: Option<&'a str>) -> Result<Self> {
        ensure!(
            matches!(kind, None | Some("skill" | "command" | "mcp")),
            "Expected skill, command or mcp"
        );
        if let Some(name) = server {
            ensure!(
                !name.is_empty() && kind.is_none_or(|k| k == "mcp"),
                "A server filter requires a name and MCP tools"
            );
            return Ok(Self {
                kind: Some("mcp"),
                server,
            });
        }
        Ok(Self { kind, server })
    }

    pub fn list(self, db: &Connection) -> Result<Vec<Value>> {
        let mut s = db.prepare(
            "SELECT * FROM items WHERE (?1 IS NULL OR kind=?1)
            AND (?2 IS NULL OR location=?2) ORDER BY id",
        )?;
        Ok(s.query_map(params![self.kind, self.server], entry)?
            .collect::<rusqlite::Result<_>>()?)
    }
}
// A single fragment of a compound ID can be incidental in a multi-word query.
fn relevant(terms: &[String], id: &str, desc: &str) -> bool {
    let separator = |c: char| !c.is_alphanumeric();
    let mut first = None;
    for term in terms {
        let named = id.split(separator).any(|w| w.starts_with(term));
        if term == id || (terms.len() < 4 && desc.split(separator).any(|w| w.starts_with(term))) {
            return true;
        }
        let described = desc.split(separator).any(|w| w == term);
        if named && described && id.split(separator).any(|w| w == term) {
            return true;
        }
        if named || described {
            if first.is_some_and(|word| word != term) {
                return true;
            }
            first = Some(term);
        }
    }
    false
}

fn ranked(db: &Connection, q: &str, n: usize, scope: Scope<'_>) -> Result<Vec<Value>> {
    let terms: Vec<_> = q
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase)
        .collect();
    if terms.is_empty() {
        return Ok(vec![]);
    }
    let expr = terms
        .iter()
        .map(|s| format!("\"{s}\"*"))
        .collect::<Vec<_>>()
        .join(" OR ");
    let mut stmt = db.prepare(
        "SELECT * FROM items WHERE items MATCH ?1 AND (?4 IS NULL OR kind=?4) AND (?5 IS NULL OR location=?5)
         ORDER BY (id=?2 COLLATE NOCASE) DESC,bm25(items,8,1),id LIMIT ?3",
    )?;
    let mut found = Vec::new();
    for row in stmt.query_map(
        params![
            expr,
            q,
            if terms.len() >= 2 {
                n.saturating_mul(8)
            } else {
                n
            },
            scope.kind,
            scope.server
        ],
        entry,
    )? {
        let item = row?;
        if terms.len() >= 2 {
            let id = item["id"].as_str().unwrap().to_lowercase();
            let desc = item["description"].as_str().unwrap().to_lowercase();
            if !relevant(&terms, &id, &desc) {
                continue;
            }
        }
        found.push(item);
        if found.len() >= n {
            break;
        }
    }
    if found.len() < n {
        let mut suggestions = vec![];
        for e in scope.list(db)? {
            if found.iter().any(|x| x["id"] == e["id"]) {
                continue;
            }
            let id = e["id"].as_str().unwrap();
            if terms.len() >= 2 && id.contains(['-', '_']) {
                continue;
            }
            let distance = terms
                .iter()
                .filter(|s| (5..=64).contains(&s.len()))
                .flat_map(|s| {
                    id.split(['-', '_'])
                        .map(move |word| strsim::damerau_levenshtein(s, word))
                })
                .min();
            if let Some(d @ 0..=1) = distance {
                suggestions.push((d, e));
            }
        }
        suggestions.sort_by_key(|p| p.0);
        found.extend(suggestions.into_iter().take(n - found.len()).map(|p| p.1));
    }
    Ok(found)
}

pub fn alternatives(q: &str) -> Result<Vec<String>> {
    let mut parts = vec![];
    for phrase in q.split('|').map(str::trim).filter(|s| !s.is_empty()) {
        let s = phrase.to_lowercase();
        if !parts.contains(&s) {
            parts.push(s)
        }
    }
    ensure!(
        !parts.is_empty() && parts.len() <= 16,
        "Supply 1 to 16 phrases separated by |"
    );
    Ok(parts)
}

// Give each distinct phrase a turn before considering the next rank.
pub fn search(db: &Connection, q: &str, n: usize, scope: Scope<'_>) -> Result<Vec<Value>> {
    let parts = alternatives(q)?;
    if parts.len() == 1 {
        return ranked(db, &parts[0], n, scope);
    }
    let mut out = Vec::new();
    let mut lists = Vec::new();
    for part in &parts {
        let mut rows = std::collections::VecDeque::from(ranked(db, part, n, scope)?);
        if rows
            .front()
            .is_some_and(|r| r["id"].as_str().unwrap().eq_ignore_ascii_case(part))
        {
            out.push(rows.pop_front().unwrap());
            if out.len() == n {
                return Ok(out);
            }
        }
        lists.push(rows);
    }
    // Several phrases can supply different words of a compound capability ID.
    let words: std::collections::HashSet<_> = parts
        .iter()
        .flat_map(|p| p.split(|c: char| !c.is_alphanumeric()))
        .filter(|word| !word.is_empty())
        .collect();
    for rows in &mut lists {
        if let Some(pos) = rows.iter().position(|row| {
            let id = row["id"].as_str().unwrap();
            id.contains(['-', '_', '.'])
                && id.split(['-', '_', '.']).all(|word| words.contains(word))
        }) {
            let hit = rows.remove(pos).unwrap();
            if out.iter().all(|r| r["id"] != hit["id"]) {
                out.push(hit);
                if out.len() == n {
                    return Ok(out);
                }
            }
        }
    }
    // When there are more phrases than slots, keep the primary intent and
    // prefer alternatives supported by several independent result lists.
    if lists.len() > n && n > 1 {
        let mut votes = std::collections::HashMap::new();
        for rows in &lists {
            for row in rows {
                *votes
                    .entry(row["id"].as_str().unwrap().to_owned())
                    .or_insert(0usize) += 1;
            }
        }
        lists[1..].sort_by_cached_key(|rows| {
            std::cmp::Reverse(
                rows.front()
                    .map_or(0, |row| votes[row["id"].as_str().unwrap()]),
            )
        });
    }
    loop {
        let mut progressed = false;
        for rows in &mut lists {
            if let Some(item) = rows.pop_front() {
                progressed = true;
                if out.iter().all(|v| v["id"] != item["id"]) {
                    out.push(item);
                    if out.len() == n {
                        return Ok(out);
                    }
                }
            }
        }
        if !progressed {
            return Ok(out);
        }
    }
}

pub fn preview(db: &Connection, query: &str, limit: usize, scope: Scope<'_>) -> Result<Value> {
    let mut entries = search(db, query, limit, scope)?;
    for entry in &mut entries {
        entry.as_object_mut().unwrap().remove("location");
        entry["description"] = json!(
            entry["description"]
                .as_str()
                .unwrap()
                .chars()
                .take(160)
                .collect::<String>()
        );
    }
    Ok(Value::Array(entries))
}

pub fn doctor(db: &Connection) -> Result<Value> {
    let rows = list(db)?;
    let mut missing = vec![];
    let mut counts = std::collections::BTreeMap::new();
    for row in &rows {
        let kind = row["kind"].as_str().unwrap();
        *counts.entry(kind).or_insert(0) += 1;
        if kind != "mcp" && !Path::new(row["location"].as_str().unwrap()).is_file() {
            missing.push(row["id"].clone());
        }
    }
    let mut stmt = db.prepare("SELECT name,json_extract(argv,'$[0]') FROM mcp_servers")?;
    let mut servers = stmt.query([])?;
    while let Some(server) = servers.next()? {
        let executable = server.get::<_, String>(1)?;
        if !executable.starts_with("https://") && !Path::new(&executable).is_file() {
            missing.push(json!(server.get::<_, String>(0)?));
        }
    }
    let check: String = db.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    Ok(
        json!({"ok":check=="ok" && missing.is_empty(),"catalog":check,"counts":counts,"missing":missing}),
    )
}
