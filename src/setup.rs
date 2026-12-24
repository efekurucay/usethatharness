use crate::{catalog, knowledge};
use anyhow::{Context, Result, ensure};
use rusqlite::Connection;
use serde_json::json;
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
};

#[derive(clap::Args)]
pub struct Args {
    /// Also scan a trusted skill directory. Repeat for additional directories.
    #[arg(long, value_name = "DIR")]
    skills: Vec<PathBuf>,
    /// Add manual Codex and Claude shortcuts for a central UTH skill.
    #[arg(long, value_name = "ID")]
    shortcut: Option<String>,
    /// Replace this project's document index with the selected directories.
    #[arg(long, value_name = "DIR")]
    docs: Vec<PathBuf>,
    /// Append UTH guidance to ~/.codex/AGENTS.md if absent.
    #[arg(long)]
    codex: bool,
    /// Append UTH guidance to ~/.claude/CLAUDE.md if absent.
    #[arg(long)]
    claude: bool,
}

fn configure(file: &Path) -> Result<&'static str> {
    let parent = file.parent().unwrap();
    ensure!(
        !parent.is_symlink() && !file.is_symlink(),
        "Refusing to write through a symlink"
    );
    let current = match fs::read_to_string(file) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e.into()),
    };
    let guide = include_str!("../AGENT-INSTRUCTIONS.md");
    let heading = guide.lines().next().unwrap();
    if current
        .trim_start_matches('\u{feff}')
        .lines()
        .any(|line| line.trim() == heading)
    {
        return Ok("already configured");
    }
    fs::create_dir_all(parent)?;
    let mut out = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)?;
    let separator = if current.is_empty() {
        ""
    } else if current.ends_with('\n') {
        "\n"
    } else {
        "\n\n"
    };
    out.write_all(format!("{separator}{guide}").as_bytes())?;
    Ok("added")
}

fn shortcut(home: &Path, base: &Path, db: &Connection, id: &str) -> Result<()> {
    ensure!(
        id.len() <= 64
            && id.split('-').all(|part| !part.is_empty()
                && part
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())),
        "Use a lowercase hyphenated skill name"
    );
    let source = base.join("skills").join(id).join("SKILL.md");
    let entry = catalog::get(db, id)?;
    ensure!(
        entry["kind"] == "skill"
            && source.is_file()
            && entry["location"] == source.canonicalize()?.display().to_string(),
        "Expected the indexed source at {}",
        source.display()
    );
    let codex = home.join(".agents/skills").join(id);
    let claude = home.join(".claude/skills").join(id);
    let launcher = |policy: &str| {
        format!(
            "---\nname: {id}\ndescription: Load {id} through UTH\n{policy}---\n\n{}\nRead and apply `uth show {id}` within the user's request. Resolve relative references from `uth describe {id}`. Report lookup failures.\n",
            catalog::SHORTCUT_MARKER
        )
    };
    let files = [
        (codex.join("SKILL.md"), launcher("")),
        (
            codex.join("agents/openai.yaml"),
            "policy:\n  allow_implicit_invocation: false\n".to_string(),
        ),
        (
            claude.join("SKILL.md"),
            launcher("disable-model-invocation: true\n"),
        ),
    ];
    // Check both destinations before creating either. Never replace a user's skill.
    for (file, expected) in &files {
        for part in file.ancestors().take_while(|p| *p != home) {
            ensure!(
                !part.is_symlink(),
                "Refusing linked shortcut path {}",
                part.display()
            );
        }
        if file.try_exists()? {
            ensure!(
                fs::read_to_string(file)? == *expected,
                "Shortcut conflict at {}",
                file.display()
            );
        } else if file.ends_with("SKILL.md") {
            ensure!(
                !file.parent().unwrap().exists(),
                "Skill folder already exists at {}",
                file.parent().unwrap().display()
            );
        }
    }
    for (file, text) in files {
        if !file.try_exists()? {
            fs::create_dir_all(file.parent().unwrap())?;
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(file)?
                .write_all(text.as_bytes())?;
        }
    }
    Ok(())
}

pub fn run(base: &Path, db: &mut Connection, args: Args, json_output: bool) -> Result<()> {
    let home = env::home_dir().context("Cannot locate your user directory")?;
    let mut roots: Vec<_> = [".agents/skills", ".claude/skills", ".codex/skills"]
        .map(|dir| home.join(dir))
        .into_iter()
        .filter(|dir| dir.is_dir() && !dir.is_symlink())
        .collect();
    roots.extend(args.skills);
    let managed = base.join("skills");
    if managed.is_dir() && !managed.is_symlink() && !roots.contains(&managed) {
        roots.push(managed);
    }
    let skills = catalog::index(db, &roots, false)?;
    if let Some(id) = &args.shortcut {
        shortcut(&home, base, db, id)?;
    }
    let docs = if args.docs.is_empty() {
        None
    } else {
        Some(knowledge::index_here(base, args.docs)?)
    };
    let mut agents = std::collections::BTreeMap::new();
    for (enabled, name) in [
        (args.codex, ".codex/AGENTS.md"),
        (args.claude, ".claude/CLAUDE.md"),
    ] {
        if enabled {
            let file = home.join(name);
            agents.insert(
                name,
                configure(&file).with_context(|| file.display().to_string())?,
            );
        }
    }
    let check = catalog::doctor(db)?;
    if json_output {
        println!(
            "{}",
            json!({
                "roots":roots, "skills":skills["skills"], "docs":docs, "agents":agents, "doctor":check
            })
        );
    } else {
        println!("{} skills in the catalog.", skills["skills"]);
        if let Some(id) = args.shortcut {
            println!("Codex ${id} and Claude /{id} load uth show {id}.");
        }
        if skills["skills"] == 0 {
            println!("No skills found. Run uth setup --skills DIR with a trusted skill directory.");
        }
        if let Some(info) = &docs {
            println!("Indexed {} documents for this project.", info["files"]);
        }
        for (file, result) in agents {
            println!("~/{file}  {result}");
        }
        if check["ok"] == true {
            println!("Catalog checks passed. Run uth ui to browse.");
        } else {
            println!("Catalog needs attention. Run uth doctor for details.");
        }
        if !args.codex && !args.claude {
            println!("Run uth setup --codex or uth setup --claude to add agent instructions.");
        }
    }
    Ok(())
}
