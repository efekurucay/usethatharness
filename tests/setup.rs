use serde_json::Value;
use std::{fs, path::PathBuf, process::Command};

struct Home(PathBuf);

impl Home {
    fn new(name: &str) -> Self {
        let root = std::env::temp_dir().join(format!("uth setup {} {name}", std::process::id()));
        fs::create_dir(&root).unwrap();
        Self(root)
    }

    fn cmd(&self) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_uth"));
        cmd.current_dir(&self.0)
            .env("HOME", &self.0)
            .env("USERPROFILE", &self.0)
            .env("UTH_HOME", self.0.join("catalog"));
        cmd
    }

    fn run(&self, args: &[&str]) -> Value {
        let out = self.cmd().arg("--json").args(args).output().unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        serde_json::from_slice(&out.stdout).unwrap()
    }

    fn skill(&self, dir: &str, id: &str) {
        let dir = self.0.join(dir).join(id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("SKILL.md"),
            format!("---\nname: {id}\ndescription: Discover {id}\n---\n"),
        )
        .unwrap();
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn empty_setup_gives_next_steps_without_modifying_agents() {
    let home = Home::new("empty");
    let out = home.cmd().arg("setup").output().unwrap();
    assert!(out.status.success());
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("uth setup --skills"));
    assert!(!text.contains('{'));
    assert_eq!(home.run(&["setup"])["doctor"]["ok"], true);
    assert!(!home.0.join(".codex").exists());
    assert!(!home.0.join(".claude").exists());
}

#[test]
fn discovers_skills_and_keeps_existing_ids_and_project_docs() {
    let home = Home::new("skills");
    home.skill("custom", "shared");
    home.run(&["index", "custom"]);
    home.skill(".agents/skills", "shared");
    home.skill(".codex/skills", "codex");
    home.skill(".claude/skills", "claude");
    home.skill("team skills", "team");
    fs::create_dir(home.0.join("wiki")).unwrap();
    fs::write(
        home.0.join("wiki/start.md"),
        "# Onboarding\nInstall the tools.",
    )
    .unwrap();
    let report = home.run(&["setup", "--skills", "team skills", "--docs", "wiki"]);
    assert_eq!(report["docs"]["files"], 1);
    assert_eq!(report["skills"], 4);
    assert_eq!(home.run(&["setup"])["skills"], 4);
    assert_eq!(home.run(&["docs", "info"])["passages"], 1);
    assert!(
        home.run(&["describe", "shared"])["location"]
            .as_str()
            .unwrap()
            .contains("custom")
    );
    assert!(
        !home
            .cmd()
            .args(["setup", "--skills", "missing"])
            .output()
            .unwrap()
            .status
            .success()
    );
    assert_eq!(home.run(&["doctor"])["counts"]["skill"], 4);
}

#[test]
fn portable_skills_are_discoverable_from_a_clean_home() {
    let home = Home::new("portable");
    home.skill(".agents/skills", "ui-prompt-vocabulary");
    home.skill(".agents/skills", "code-prompt-vocabulary");
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("skills");
    home.run(&["setup", "--skills", root.to_str().unwrap()]);
    for (query, id) in [
        ("weekly coding review", "weekly-review"),
        ("wiki drift", "wiki-check"),
        ("wiki creation", "wiki-check"),
        ("decision amendments", "wiki-check"),
        ("ADR review", "wiki-check"),
        ("documented behavior", "wiki-check"),
        ("harness audit", "harness-audit"),
        ("prompt audit", "harness-audit"),
        ("instruction audit", "harness-audit"),
        ("verification gaps", "harness-audit"),
        ("vertical slice", "development-workflow"),
        ("risk-based verification", "development-workflow"),
        ("authorization changes", "development-workflow"),
        ("performance engineering", "performance-engineering"),
        ("query fanout", "performance-engineering"),
        ("typing delay", "performance-engineering"),
    ] {
        let results = home.run(&["search", query]);
        assert_eq!(results[0]["id"], id, "{query}: {results}");
        let source = fs::read_to_string(root.join(id).join("SKILL.md")).unwrap();
        assert_eq!(home.run(&["show", id]), source);
    }
}

#[test]
fn agent_setup_is_explicit_and_repeatable() {
    let home = Home::new("agents");
    let codex = home.0.join(".codex/AGENTS.md");
    let claude = home.0.join(".claude/CLAUDE.md");
    fs::create_dir(codex.parent().unwrap()).unwrap();
    fs::write(&codex, "My own instructions").unwrap();
    home.run(&["setup", "--codex"]);
    assert!(!claude.exists());
    let before = fs::read_to_string(&codex).unwrap();
    assert_eq!(before.matches("uth show wiki-check").count(), 1);
    assert_eq!(before.matches("wiki/README.md").count(), 1);
    assert!(before.starts_with("My own instructions\n\n## Local discovery (uth)"));
    home.run(&["setup", "--codex", "--claude"]);
    assert_eq!(fs::read_to_string(codex).unwrap(), before);
    assert_eq!(
        fs::read_to_string(claude).unwrap(),
        include_str!("../AGENT-INSTRUCTIONS.md")
    );
}

#[cfg(unix)]
#[test]
fn refuses_to_append_to_linked_agent_files() {
    let home = Home::new("symlink");
    let target = home.0.join("other.md");
    fs::write(&target, "Untouched").unwrap();
    fs::create_dir(home.0.join(".codex")).unwrap();
    std::os::unix::fs::symlink(&target, home.0.join(".codex/AGENTS.md")).unwrap();
    let output = home.cmd().args(["setup", "--codex"]).output().unwrap();
    assert!(!output.status.success());
    assert_eq!(fs::read_to_string(target).unwrap(), "Untouched");
}

#[test]
fn project_instructions_lead_to_searchable_decisions_in_a_fresh_home() {
    let home = Home::new("dogfood");
    let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let wiki = "wiki/README.md";
    let evidence = "experiments/stabilization.md";
    let instructions = fs::read_to_string(repo.join("AGENTS.md")).unwrap();
    assert!(instructions.contains(&format!("]({wiki})")));
    assert!(
        fs::read_to_string(repo.join("CLAUDE.md"))
            .unwrap()
            .lines()
            .any(|line| line.trim() == "@AGENTS.md")
    );
    for file in ["AGENTS.md", "README.md", wiki, evidence] {
        let copy = home.0.join(file);
        fs::create_dir_all(copy.parent().unwrap()).unwrap();
        fs::copy(repo.join(file), copy).unwrap();
    }
    home.run(&["docs", "index", "."]);
    let hits = home.run(&["docs", "search", "product vision"]);
    assert!(PathBuf::from(hits[0]["file"].as_str().unwrap()).ends_with(wiki));
    let links = home.run(&["docs", "related", wiki]);
    for (direction, file) in [("in", "AGENTS.md"), ("out", evidence)] {
        assert!(links.as_array().unwrap().iter().any(|link| {
            link["direction"] == direction
                && PathBuf::from(link["file"].as_str().unwrap()).ends_with(file)
        }));
    }
}

#[test]
fn shortcut_is_explicit_and_never_indexes_itself() {
    let home = Home::new("shortcut");
    home.skill("catalog/skills", "ui-spray");
    let source = home.0.join("catalog/skills/ui-spray/SKILL.md");
    let args = ["setup", "--shortcut", "ui-spray"];
    home.run(&args);
    home.run(&args);
    let codex = home.0.join(".agents/skills/ui-spray");
    let claude = home.0.join(".claude/skills/ui-spray");
    assert!(
        fs::read_to_string(codex.join("agents/openai.yaml"))
            .unwrap()
            .contains("allow_implicit_invocation: false")
    );
    for dir in [&codex, &claude] {
        let text = fs::read_to_string(dir.join("SKILL.md")).unwrap();
        assert!(text.contains("uth show ui-spray"));
        assert_eq!(
            text.contains("disable-model-invocation: true"),
            dir == &claude
        );
        assert!(!text.contains("Discover ui-spray"));
    }
    home.run(&[
        "index",
        ".agents/skills",
        ".claude/skills",
        "catalog/skills",
    ]);
    assert_eq!(
        home.run(&["describe", "ui-spray"])["location"],
        source.canonicalize().unwrap().to_str().unwrap()
    );
    fs::write(&source, "Central update").unwrap();
    let output = home.cmd().args(["show", "ui-spray"]).output().unwrap();
    assert_eq!(output.stdout, b"Central update");
}

#[test]
fn shortcuts_preserve_existing_skills_and_reject_invalid_names() {
    let home = Home::new("shortcut-conflict");
    home.skill("catalog/skills", "sample");
    home.skill(".claude/skills", "sample");
    let original = home.0.join(".claude/skills/sample/SKILL.md");
    let contents = fs::read(&original).unwrap();
    for id in ["sample", "../escape", "missing", "test;echo", "--bad"] {
        assert!(
            !home
                .cmd()
                .args(["setup", "--shortcut", id])
                .output()
                .unwrap()
                .status
                .success()
        );
    }
    assert_eq!(fs::read(original).unwrap(), contents);
    assert!(!home.0.join(".agents").exists());
}
