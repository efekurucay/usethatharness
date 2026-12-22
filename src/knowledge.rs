use crate::{catalog::alternatives, relations::markdown_lines};
use anyhow::{Context, Result, ensure};
use clap::{Args, Subcommand};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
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
        /// Give each phrase a turn in query order, skipping repeated passages.
        #[arg(long)]
        balanced: bool,
        #[arg(long, default_value_t = 3)]
        limit: usize,
    },
    /// Rebuild the nearest index from its registered roots.
    Refresh,
    Info,
    /// Find starting pages when you don't know a search term.
    Overview {
        #[arg(long, default_value_t = 6)]
        limit: usize,
    },
    /// Compare indexed document hashes and paths with the current files.
    Check,
    /// Show direct Markdown references, ADRs and backlinks.
    Related {
        file: PathBuf,
        /// Prioritize incoming ADR amendments and show their source statements.
        #[arg(long)]
        review: bool,
        #[arg(long, default_value_t = 6)]
        limit: usize,
    },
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
fn worktree_main(root: &Path) -> Option<PathBuf> {
    let file = root.join(".git");
    if !file.is_file() || file.is_symlink() {
        return None;
    }
    let raw = fs::read_to_string(&file).ok()?;
    let meta = root
        .join(raw.trim().strip_prefix("gitdir: ")?)
        .canonicalize()
        .ok()?;
    let common = meta
        .join(fs::read_to_string(meta.join("commondir")).ok()?.trim())
        .canonicalize()
        .ok()?;
    let back = meta
        .join(fs::read_to_string(meta.join("gitdir")).ok()?.trim())
        .canonicalize()
        .ok()?;
    if back != file || !common.ends_with(".git") || meta.parent()? != common.join("worktrees") {
        return None;
    }
    Some(common.parent()?.to_owned())
}

// An index above both checkouts can still be selected via the worktree backlink.
fn resolve(base: &Path, dir: &Path) -> Option<(PathBuf, bool)> {
    // SQLite can leave a zero-byte file after the first transaction rolls back.
    let indexed = |folder: &Path| {
        db_path(base, folder)
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() > 0)
    };
    let mut inside_repo = false;
    for p in dir.ancestors() {
        if indexed(p) {
            return Some((p.to_owned(), false));
        }
        if !inside_repo && p.join(".git").exists() {
            if let Some(main) = worktree_main(p) {
                return main
                    .ancestors()
                    .find(|a| indexed(a))
                    .map(|a| (a.to_owned(), true));
            }
            inside_repo = true;
        }
    }
    None
}

// One index may cover sibling checkouts. Anything at or above its root is shared
// by both paths, so only closer Git markers can distinguish them.
fn checkout_below<'a>(dir: &'a Path, scope: &Path) -> Option<&'a Path> {
    dir.ancestors()
        .take_while(|p| *p != scope)
        .find(|p| p.join(".git").exists())
}

fn inventory(roots: &[PathBuf], scope: &Path) -> Result<Vec<PathBuf>> {
    let mut files = vec![];
    for root in roots {
        ensure!(
            root.starts_with(scope) && root.canonicalize()? == *root,
            "Document root moved"
        );
        scan(root, &mut files).with_context(|| root.display().to_string())?;
    }
    files.sort();
    files.dedup();
    Ok(files)
}

fn is_heading(line: &str) -> bool {
    line.starts_with('#') && line.trim_start_matches('#').starts_with(' ')
}

fn excerpt_start<'a>(
    lines: impl Iterator<Item = (&'a str, bool)>,
    phrases: &[String],
) -> (usize, usize) {
    let mut first_text = None;
    for (offset, (line, _)) in lines.enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        first_text.get_or_insert(offset);
        let lower = line.to_lowercase();
        if let Some(pos) = phrases.iter().filter_map(|q| lower.find(q)).min() {
            return (offset, lower[..pos].chars().count().saturating_sub(90));
        }
    }
    // Full-text search also matches inherited headings and normalized tokens.
    (first_text.unwrap_or(0), 0)
}

fn build(db: &mut Connection, roots: Vec<PathBuf>, scope: &Path) -> Result<Value> {
    let files = inventory(&roots, scope)?;
    let links = crate::relations::Links::new(&files, &roots, scope);
    let tx = db.transaction()?;
    tx.execute_batch(
        "DROP TABLE IF EXISTS passages; DROP TABLE IF EXISTS sources;
    DROP TABLE IF EXISTS notices; DROP TABLE IF EXISTS documents; DROP TABLE IF EXISTS links;
    CREATE TABLE documents(file TEXT PRIMARY KEY,digest BLOB,decision TEXT);
    CREATE TABLE links(src TEXT,dst TEXT,line INTEGER,PRIMARY KEY(src,dst));
    CREATE INDEX backlinks ON links(dst);
    CREATE TABLE notices(dst TEXT,src TEXT,line INTEGER,relation TEXT,PRIMARY KEY(dst,src,line));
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
            links.record(&tx, file, &text, &digest)?;
            let mut title = String::new();
            let mut body = String::new();
            let mut first = 1;
            for (i, entry) in markdown_lines(&text).map(Some).chain([None]).enumerate() {
                let last = entry.is_none();
                let (line, fenced) = entry.unwrap_or_default();
                let heading = !fenced && is_heading(line);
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
    let (resolved, inherited) = resolve(base, &dir).context(
        "No local index here. Run uth docs index <wiki-directory> from the project root",
    )?;
    let scope = resolved.as_path();
    let mut db = Connection::open(db_path(base, scope))?;
    let raw: String = db.query_row("SELECT roots FROM config", [], |r| r.get(0))?;
    let roots: Vec<PathBuf> = serde_json::from_str(&raw)?;
    let (graph, notices): (bool, bool) = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='documents'),
                EXISTS(SELECT 1 FROM pragma_table_info('notices') WHERE name='line' AND pk>0)",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut result = match args.action {
        Action::Overview { limit } => {
            ensure!(graph, "Run uth docs refresh to index document links");
            ensure!((1..=20).contains(&limit), "Use a limit of 1 to 20");
            let active = checkout_below(&dir, scope);
            let mut stmt = db.prepare(
                "SELECT d.file,d.digest,count(l.src) FROM documents d
                 LEFT JOIN links l ON l.dst=d.file AND l.src<>d.file GROUP BY d.file ORDER BY d.file",
            )?;
            let mut pages = stmt
                .query_map([], |row| {
                    Ok((
                        PathBuf::from(row.get::<_, String>(0)?),
                        row.get::<_, Vec<u8>>(1)?,
                        row.get::<_, usize>(2)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            let mut folders = BTreeMap::new();
            pages.sort_by_cached_key(|(file, _, refs)| {
                let parent = file.parent().unwrap();
                let shared = *folders
                    .entry(parent.to_owned())
                    .or_insert_with(|| checkout_below(parent, scope) != active);
                let entry = file.file_stem().is_some_and(|name| {
                    name.eq_ignore_ascii_case("readme") || name.eq_ignore_ascii_case("index")
                });
                (
                    shared,
                    !entry,
                    std::cmp::Reverse(*refs),
                    file.components().count(),
                )
            });
            let mut hits = vec![];
            for (file, digest, refs) in pages.into_iter().take(limit) {
                ensure!(
                    file.canonicalize().ok().as_ref() == Some(&file),
                    "Source moved. Run uth docs refresh"
                );
                let text = fs::read_to_string(&file)?;
                ensure!(
                    Sha256::digest(text.as_bytes())[..] == digest,
                    "Source changed. Run uth docs refresh"
                );
                let mut hit = json!({"file":file,"indexed_backlinks":refs});
                if let Some((i, (line, _))) = markdown_lines(&text)
                    .enumerate()
                    .find(|(_, (line, fenced))| !fenced && is_heading(line))
                {
                    hit["title"] = json!(
                        line.trim_start_matches('#')
                            .trim()
                            .chars()
                            .take(120)
                            .collect::<String>()
                    );
                    hit["line"] = json!(i + 1);
                }
                hits.push(hit);
            }
            crate::relations::attach_decisions(&db, &mut hits, notices)?;
            Ok(Value::Array(hits))
        }
        Action::Check => {
            ensure!(graph, "Run uth docs refresh to index document links");
            crate::relations::check(&db, inventory(&roots, scope)?, notices)
        }
        Action::Related {
            file,
            limit,
            review,
        } => {
            ensure!(graph, "Run uth docs refresh to index document links");
            ensure!((1..=20).contains(&limit), "Use a limit of 1 to 20");
            ensure!(
                !review || notices,
                "Run uth docs refresh to index decision notices"
            );
            crate::relations::related(&db, &file.canonicalize()?, limit, review)
        }
        Action::Info => Ok(
            json!({"scope":scope,"roots":roots,"passages":db.query_row("SELECT count(*) FROM sources",[],|r|r.get::<_,usize>(0))?}),
        ),
        Action::Refresh => build(&mut db, roots, scope),
        Action::Search {
            query,
            limit,
            balanced,
        } => {
            ensure!((1..=20).contains(&limit), "Use a limit of 1 to 20");
            let phrases = alternatives(&query)?;
            let expressions = phrases
                .iter()
                .map(|s| format!("\"{}\"", s.replace('"', "\"\"")))
                .collect::<Vec<_>>();
            // Consecutive source IDs follow the file's passage boundaries, including headings.
            let passage = |row: &rusqlite::Row<'_>| {
                Ok((
                    PathBuf::from(row.get::<_, String>(0)?),
                    row.get::<_, usize>(1)?,
                    row.get::<_, Vec<u8>>(2)?,
                    row.get::<_, Option<usize>>(3)?,
                ))
            };
            let mut ranked = Vec::new();
            let mut focus = Vec::new();
            let id = query.trim().to_ascii_uppercase();
            if crate::relations::adr(&id) == Some(id.as_str()) {
                // A decision ID may occur only in the filename. Keep other checkouts
                // visible, but prefer the active one before applying the result limit.
                let active = checkout_below(&dir, scope);
                let mut by_name = db.prepare(
                    "SELECT s.file,s.line,s.digest,n.line FROM sources s
                     LEFT JOIN sources n ON n.id=s.id+1 AND n.file=s.file
                     WHERE s.id IN (SELECT min(id) FROM sources WHERE instr(file,?1)>0 GROUP BY file)
                     ORDER BY s.id",
                )?;
                for row in by_name.query_map([&id], passage)? {
                    let candidate = row?;
                    if crate::relations::decision_id(&candidate.0) == Some(id.as_str()) {
                        ranked.push(candidate);
                    }
                }
                ranked.sort_by_cached_key(|(file, ..)| {
                    checkout_below(file.parent().unwrap(), scope) != active
                });
                ranked.truncate(limit);
            }
            let named = ranked.len();
            if named < limit {
                let mut stmt = db.prepare(
                    "SELECT s.file,s.line,s.digest,n.line FROM passages
                     JOIN sources s ON s.id=passages.rowid
                     LEFT JOIN sources n ON n.id=s.id+1 AND n.file=s.file
                     WHERE passages MATCH ? ORDER BY bm25(passages,5,1),s.id LIMIT ?",
                )?;
                if balanced && expressions.len() > 1 {
                    // One bounded list per phrase, with at most 16 phrases and 20 rows each.
                    let mut lists = Vec::new();
                    for expr in &expressions {
                        lists.push(
                            stmt.query_map(params![expr, limit], passage)?
                                .collect::<rusqlite::Result<Vec<_>>>()?
                                .into_iter(),
                        );
                    }
                    loop {
                        let before = ranked.len();
                        for (phrase, list) in phrases.iter().zip(&mut lists) {
                            if let Some(hit) =
                                list.find(|c| !ranked.iter().any(|r| r.0 == c.0 && r.1 == c.1))
                            {
                                focus.push(phrase);
                                ranked.push(hit);
                                if ranked.len() == limit {
                                    break;
                                }
                            }
                        }
                        if ranked.len() == limit || ranked.len() == before {
                            break;
                        }
                    }
                } else {
                    for row in stmt.query_map(params![expressions.join(" OR "), limit], passage)? {
                        let candidate = row?;
                        if ranked[..named]
                            .iter()
                            .any(|r| r.0 == candidate.0 && r.1 == candidate.1)
                        {
                            continue;
                        }
                        ranked.push(candidate);
                        if ranked.len() == limit {
                            break;
                        }
                    }
                }
            }
            let mut groups = BTreeMap::new();
            let mut hits = vec![];
            for (file, line, digest, next) in ranked {
                ensure!(
                    line > 0 && next.is_none_or(|end| end > line),
                    "Invalid passage boundaries. Run uth docs refresh"
                );
                groups
                    .entry(file)
                    .or_insert_with(Vec::new)
                    .push((hits.len(), line, digest, next));
                hits.push(Value::Null);
            }
            // Keep only one document in memory and return its excerpts at their original ranks.
            for (file, mut passages) in groups {
                ensure!(
                    file.canonicalize().ok().as_ref() == Some(&file),
                    "Source moved. Run uth docs refresh"
                );
                let text = fs::read_to_string(&file)?;
                let digest = Sha256::digest(text.as_bytes());
                passages.sort_unstable_by_key(|p| p.1);
                let mut source = markdown_lines(&text);
                let mut position = 1;
                for (rank, first, expected, next) in passages {
                    ensure!(
                        digest[..] == expected,
                        "Source changed. Run uth docs refresh"
                    );
                    source.by_ref().take(first - position).for_each(drop);
                    position = first;
                    let length = next.unwrap_or(usize::MAX) - first;
                    // Another query term can occur earlier in the same passage.
                    let terms = focus
                        .get(rank)
                        .map_or(phrases.as_slice(), |p| std::slice::from_ref(*p));
                    let (offset, start) = excerpt_start(source.clone().take(length), terms);
                    // A size split can separate a label from its value.
                    let excerpt = source
                        .clone()
                        .enumerate()
                        .skip(offset)
                        .take(12)
                        .take_while(|(i, (line, fenced))| {
                            *i < length || *fenced || !is_heading(line)
                        })
                        .map(|(_, (line, _))| line)
                        .collect::<Vec<_>>()
                        .join("\n");
                    hits[rank] = json!({"file":file,"line":first+offset,"excerpt":excerpt.chars().skip(start).take(640).collect::<String>()});
                }
            }
            if graph {
                crate::relations::attach_decisions(&db, &mut hits, notices)?;
            }
            Ok(Value::Array(hits))
        }
        _ => unreachable!(),
    }?;
    if let Value::Array(hits) = &mut result {
        let active = checkout_below(&dir, scope);
        for hit in hits {
            let folder = Path::new(hit["file"].as_str().context("Invalid document path")?)
                .parent()
                .context("Missing document folder")?;
            if inherited || checkout_below(folder, scope) != active {
                hit["shared_scope"] = json!(scope);
            }
        }
    }
    Ok(result)
}
