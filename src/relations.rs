use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

/// Keep source line numbers intact, including fence markers and their contents.
pub fn markdown_lines(text: &str) -> impl Iterator<Item = (&str, bool)> + Clone {
    let mut fence: Option<&str> = None;
    text.lines().map(move |line| {
        let trimmed = line.trim_start();
        if let Some(marker) = fence {
            if trimmed.starts_with(marker)
                && trimmed
                    .trim_end()
                    .bytes()
                    .all(|b| b == marker.as_bytes()[0])
            {
                fence = None;
            }
            return (line, true);
        }
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            let len = trimmed
                .bytes()
                .take_while(|&b| b == trimmed.as_bytes()[0])
                .count();
            fence = Some(&trimmed[..len]);
            return (line, true);
        }
        (line, false)
    })
}

pub struct Links {
    names: HashMap<PathBuf, Option<PathBuf>>,
}

pub(crate) fn adr(s: &str) -> Option<&str> {
    let digits = s.strip_prefix("ADR-")?.split('-').next()?;
    (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
        .then_some(&s[..4 + digits.len()])
}

pub(crate) fn decision_id(file: &Path) -> Option<&str> {
    file.file_stem().and_then(|s| s.to_str()).and_then(adr)
}

fn is_decision(file: &Path) -> bool {
    decision_id(file).is_some()
}

#[derive(Clone, Copy)]
struct Target<'a> {
    raw: &'a str,
    markdown: bool,
}

fn reference(text: &str) -> Option<(Target<'_>, &str)> {
    if let Some(label) = text.strip_prefix('[') {
        let mut chars = label.chars();
        let mut depth = 0;
        while let Some(ch) = chars.next() {
            match ch {
                '\\' => {
                    chars.next()?;
                }
                '[' => depth += 1,
                ']' if depth == 0 => {
                    let (raw, tail) = chars.as_str().strip_prefix('(')?.split_once(')')?;
                    return Some((
                        Target {
                            raw,
                            markdown: true,
                        },
                        tail,
                    ));
                }
                ']' => depth -= 1,
                _ => {}
            }
        }
        return None;
    }
    let id = text
        .split([' ', '\t', '.', ',', ';', ':', '`', ')', '\'', '’'])
        .next()?;
    (adr(id) == Some(id)).then(|| {
        (
            Target {
                raw: id,
                markdown: false,
            },
            &text[id.len()..],
        )
    })
}

// Keep the scope phrase in the citation. Only an explicit conjunction can add a target.
fn conjunction(tail: &str) -> Option<&str> {
    let rest = tail
        .trim_start_matches([',', ' ', '\t'])
        .strip_prefix("and")?;
    if rest.is_empty() {
        return Some("");
    }
    let rest = rest.strip_prefix([' ', '\t'])?.trim_start();
    if let Some(scope) = rest.strip_prefix("the ") {
        let (words, target) = scope.split_once(" half of")?;
        if words.is_empty()
            || !words
                .chars()
                .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-'))
        {
            return None;
        }
        return if target.is_empty() {
            Some("")
        } else {
            target.strip_prefix([' ', '\t']).map(str::trim_start)
        };
    }
    Some(rest)
}

struct Declaration<'a> {
    relation: &'static str,
    targets: [Option<Target<'a>>; 2],
    wrapped: bool,
}

fn declaration<'a>(line: &'a str, next: Option<&'a str>, header: bool) -> Option<Declaration<'a>> {
    let body = line.trim_start_matches([' ', '-', '*']);
    let (relation, rest) = if let Some(rest) = body
        .strip_prefix("This supersedes")
        .and_then(|tail| tail.strip_prefix([' ', '\t']))
    {
        ("supersedes", rest)
    } else if let Some(rest) = body
        .strip_prefix("This amends")
        .and_then(|tail| tail.strip_prefix([' ', '\t']))
    {
        ("amends", rest)
    } else if header {
        let body = body.strip_prefix("Status:").map_or(body, |status| {
            let status = status.trim_start_matches([' ', '*']);
            status.split_once(". ").map_or(status, |(_, rest)| rest)
        });
        let (verb, rest) = body.split_once([':', ' ', '\t'])?;
        match verb {
            "Supersedes" => ("supersedes", rest),
            "Amends" => ("amends", rest),
            _ => return None,
        }
    } else {
        return None;
    };
    let (first, tail) = reference(rest.trim_start_matches([':', ' ', '\t', '*', '`']))?;
    let continuation = conjunction(tail.trim_end());
    let wrapped = continuation == Some("");
    let second = if wrapped {
        next.map(str::trim_start)
    } else {
        continuation
    }
    .and_then(reference)
    .map(|(target, _)| target);
    Some(Declaration {
        relation,
        targets: [Some(first), second],
        wrapped: wrapped && second.is_some(),
    })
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
            if let Some(id) = decision_id(file) {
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
        let mut insert = db.prepare_cached("INSERT OR IGNORE INTO links VALUES(?,?,?)")?;
        let mut insert_notice =
            db.prepare_cached("INSERT OR IGNORE INTO notices VALUES(?,?,?,?)")?;
        let mut lines = markdown_lines(text).enumerate().peekable();
        let decision_file = is_decision(file);
        while let Some((i, (line, fenced))) = lines.next() {
            if fenced {
                continue;
            }
            let header = i < 20 && decision_file;
            let notice = decision_file
                .then(|| declaration(line, lines.peek().map(|(_, (s, _))| *s), header))
                .flatten();
            if header && decision.is_none() {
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
            let targets = notice.as_ref().map_or([None; 2], |n| n.targets);
            let references = links
                .chain(literals)
                .chain(decisions)
                .filter(|raw| !targets.iter().flatten().any(|t| t.raw == *raw))
                .map(|raw| (raw, None));
            let declarations = targets.into_iter().flatten().map(|t| (t.raw, Some(t)));
            for (raw, declaration) in references.chain(declarations) {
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
                    // Root aliases aid navigation, but a Markdown declaration must
                    // resolve relative to its source before it can affect another decision.
                    if let (Some(n), Some(declared)) = (&notice, declaration)
                        && (!declared.markdown || target == &local)
                        && is_decision(target)
                    {
                        insert_notice.execute(params![
                            target.to_str(),
                            file.to_str(),
                            i + 1,
                            n.relation
                        ])?;
                    }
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

pub fn check(db: &Connection, files: Vec<PathBuf>, notices: bool) -> Result<Value> {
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
    let mut report = json!({"clean":current.is_empty() && changed.is_empty() && missing.is_empty(),"added":current,"changed":changed,"missing":missing});
    if changed.is_empty() && missing.is_empty() {
        return Ok(report);
    }

    // A changed amendment can affect its target even when the target has no backlink.
    let drift = changed
        .iter()
        .chain(&missing)
        .map(|p| p.as_path())
        .collect::<std::collections::HashSet<_>>();
    let mut candidates = vec![];
    let mut omitted = 0;
    let mut collect = |sql: &str| -> Result<()> {
        let mut stmt = db.prepare(sql)?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let source: &str = row.get_ref(0)?.as_str()?;
            let review: &str = row.get_ref(1)?.as_str()?;
            if !drift.contains(Path::new(source)) || drift.contains(Path::new(review)) {
                continue;
            }
            if candidates.len() == 20 {
                omitted += 1;
                continue;
            }
            candidates.push(json!({"drift":source,"review":review,
                "indexed_line":row.get::<_,i64>(2)?, "relation":row.get::<_,String>(3)?}));
        }
        Ok(())
    };
    if notices {
        collect("SELECT src,dst,line,relation FROM notices ORDER BY dst,src,line")?;
    }
    collect("SELECT dst,src,line,'cites' FROM links ORDER BY src,dst")?;
    if !candidates.is_empty() {
        report["review_candidates"] = json!(candidates);
        report["omitted_candidates"] = json!(omitted);
    }
    Ok(report)
}

pub fn attach_decisions(db: &Connection, hits: &mut [Value], indexed: bool) -> Result<()> {
    let files: Vec<_> = hits
        .iter()
        .map(|h| h["file"].as_str().unwrap().to_owned())
        .collect();
    if !files.iter().any(|f| is_decision(Path::new(f))) {
        return Ok(());
    }
    let paths = serde_json::to_string(&files)?;
    let count = if indexed {
        "(SELECT count(DISTINCT src) FROM notices WHERE dst=d.file)"
    } else {
        "NULL"
    };
    let mut stmt = db.prepare(&format!(
        "SELECT j.key,d.decision,{count} FROM json_each(?) j
         JOIN documents d ON d.file=j.value"
    ))?;
    let mut rows = stmt.query([paths])?;
    while let Some(row) = rows.next()? {
        let index: usize = row.get(0)?;
        let hit = &mut hits[index];
        if let Some(status) = row.get::<_, Option<String>>(1)? {
            hit["decision_status"] = json!(status);
        }
        match row.get::<_, Option<usize>>(2)? {
            Some(n) if n > 0 => hit["indexed_notices"] = json!(n),
            None if is_decision(Path::new(&files[index])) => {
                hit["decision_review"] = json!("Run uth docs refresh to index decision notices")
            }
            _ => {}
        }
    }
    Ok(())
}

pub fn related(db: &Connection, file: &Path, limit: usize, review: bool) -> Result<Value> {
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
    let (join, columns, priority) = if review {
        (
            "LEFT JOIN (
                SELECT src,line,relation,row_number() OVER w AS ordinal,
                       lead(line) OVER w AS next_line,
                       count(*) OVER (PARTITION BY src) AS total
                FROM notices WHERE dst=?1 WINDOW w AS (PARTITION BY src ORDER BY line)
             ) n ON n.src=l.src AND l.dst=?1 AND n.ordinal=1",
            "coalesce(n.line,l.line),n.relation,n.next_line,n.total",
            "n.src IS NOT NULL DESC,",
        )
    } else {
        ("", "l.line,NULL", "")
    };
    let mut stmt = db.prepare(&format!(
        "SELECT d.file,d.digest,d.decision,l.src,{columns} FROM links l
         JOIN documents d ON d.file=CASE WHEN l.src=?1 THEN l.dst ELSE l.src END
         {join} WHERE l.src=?1 OR l.dst=?1
         ORDER BY {priority} l.src=?1 DESC,d.decision IS NOT NULL DESC,l.line,d.file LIMIT ?2"
    ))?;
    let mut rows = stmt.query(params![name, limit])?;
    let mut out = vec![];
    while let Some(row) = rows.next()? {
        let other = PathBuf::from(row.get::<_, String>(0)?);
        let digest: Vec<u8> = row.get(1)?;
        let text = other
            .canonicalize()
            .ok()
            .filter(|p| p == &other)
            .and_then(|p| fs::read_to_string(p).ok())
            .filter(|s| Sha256::digest(s.as_bytes())[..] == digest)
            .context("Related source changed. Run uth docs refresh")?;
        let src: String = row.get(3)?;
        let line: usize = row.get(4)?;
        let mut edge = json!({"file":other,"direction":if src==name{"out"}else{"in"},
            "source_line":line,"decision_status":row.get::<_,Option<String>>(2)?});
        if let Some(relation) = row.get::<_, Option<String>>(5)? {
            let mut lines = text.lines().skip(line - 1);
            let start = lines.next().unwrap_or_default();
            let next = lines.next();
            let wrapped = declaration(start, next, line <= 20).is_some_and(|n| n.wrapped);
            let excerpt: String = std::iter::once(start)
                .chain(next.filter(|_| wrapped).map(str::trim_start))
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(240)
                .collect();
            if let Some(next_line) = row.get::<_, Option<usize>>(6)? {
                edge["additional_declarations"] = json!(row.get::<_, usize>(7)? - 1);
                edge["next_source_line"] = json!(next_line);
            }
            edge["relation"] = json!(relation);
            edge["text"] = json!(excerpt);
        }
        out.push(edge);
    }
    Ok(Value::Array(out))
}
