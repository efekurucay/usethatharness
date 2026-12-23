use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

struct Home(PathBuf);

impl Home {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("uth-review-{}", getrandom::u64().unwrap()));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }

    fn run(&self, args: &[&str]) -> std::process::Output {
        let result = Command::new(env!("CARGO_BIN_EXE_uth"))
            .current_dir(&self.0)
            .env("HOME", &self.0)
            .env("USERPROFILE", &self.0)
            .env("UTH_HOME", self.0.join(".uth"))
            .env_remove("CODEX_HOME")
            .env_remove("CLAUDE_CONFIG_DIR")
            .arg("--json")
            .args(args)
            .output()
            .unwrap();
        for stream in [&result.stdout, &result.stderr] {
            assert!(!String::from_utf8_lossy(stream).contains("PRIVATE"));
        }
        result
    }

    fn call(&self, args: &[&str]) -> Value {
        let result = self.run(args);
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        serde_json::from_slice(&result.stdout).unwrap()
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

fn check_privacy(dir: &Path) {
    for entry in fs::read_dir(dir).unwrap() {
        let file = entry.unwrap().path();
        assert!(
            !file
                .file_name()
                .unwrap()
                .to_string_lossy()
                .contains("PRIVATE")
        );
        if file.is_dir() {
            check_privacy(&file);
        } else {
            assert!(!String::from_utf8_lossy(&fs::read(file).unwrap()).contains("PRIVATE"));
        }
    }
}

const CODEX: &str = r#"{"timestamp":"2024-12-08T23:59:59.999Z","type":"event_msg","payload":{"type":"user_message","message":"excluded"}}
{"timestamp":"2024-12-09T00:00:00.000Z","type":"event_msg","payload":{"type":"user_message","message":"PRIVATE prompt"}}
{"timestamp":"2024-12-09T00:00:00.001Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"PRIVATE prompt"}]}}
{"timestamp":"2024-12-09T00:00:01Z","type":"response_item","payload":{"type":"function_call","name":"exec_command","arguments":"{\"cmd\":\"uth --json search PRIVATE\"}","call_id":"search1"}}
{"timestamp":"2024-12-09T00:00:02Z","type":"response_item","payload":{"type":"function_call_output","call_id":"search1","output":"Process exited with code 0\nOutput:\n[]\n"}}
{"timestamp":"2024-12-09T00:00:03Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":100,"cached_input_tokens":60,"output_tokens":7},"total_token_usage":{"input_tokens":100,"cached_input_tokens":60,"output_tokens":7}}}}
{"timestamp":"2024-12-16T00:00:00Z","type":"event_msg","payload":{"type":"user_message","message":"excluded"}}
"#;

const CLAUDE: &str = r#"{"timestamp":"2024-12-15T23:59:56Z","type":"user","message":{"role":"user","content":"PRIVATE request"}}
{"timestamp":"2024-12-15T23:59:57Z","type":"assistant","message":{"id":"msg1","role":"assistant","content":[{"type":"tool_use","name":"Bash","id":"call1","input":{"command":"uth show performance-engineering"}}],"usage":{"input_tokens":11,"cache_read_input_tokens":30,"output_tokens":5}}}
{"timestamp":"2024-12-15T23:59:58Z","type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"call1","is_error":true,"content":"PRIVATE error"}]}}
{"timestamp":"2024-12-15T23:59:59.999Z","type":"user","message":{"role":"user","content":[{"type":"text","text":"PRIVATE last"}]}}
{"timestamp":"2024-12-16T00:00:00Z","type":"user","message":{"role":"user","content":"excluded"}}
"#;

#[test]
fn review_uses_event_times_and_stores_only_aggregates() {
    let home = Home::new();
    let sources = [
        (
            home.0
                .join(".codex/sessions/2024/12/08/rollout-PRIVATE.jsonl"),
            CODEX,
        ),
        (
            home.0.join(".claude/projects/PRIVATE/session.jsonl"),
            CLAUDE,
        ),
    ];
    for (file, content) in &sources {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, content).unwrap();
    }
    let report = home.call(&["review", "run", "--end", "2024-12-16"]);
    assert_eq!(report["start"], "2024-12-09");
    assert_eq!(report["end"], "2024-12-16");
    for (agent, turns, errors, input, cached, output) in
        [("codex", 1, 0, 100, 60, 7), ("claude", 2, 1, 41, 30, 5)]
    {
        let counts = &report[agent];
        assert_eq!(counts["sessions"], 1);
        assert_eq!(counts["user_turns"], turns);
        assert_eq!(counts["tool_calls"], 1);
        assert_eq!(counts["tool_errors"], errors);
        assert_eq!(counts["input_tokens"], input);
        assert_eq!(counts["cached_tokens"], cached);
        assert_eq!(counts["output_tokens"], output);
    }
    assert_eq!(report["uth"]["searches"], 0);
    assert_eq!(report["uth"]["skill_reads"], 0);
    for state in ["watch", "accepted", "accepted"] {
        home.call(&[
            "review",
            "decide",
            "--end",
            "2024-12-16",
            "claude-errors",
            state,
        ]);
    }
    home.call(&["review", "run", "--end", "2024-12-16"]);
    home.call(&["review", "run", "--end", "2024-12-09"]);
    let history = home.call(&["review", "history"]);
    assert_eq!(history.as_array().unwrap().len(), 2);
    assert_eq!(history[0]["end"], "2024-12-16");
    assert_eq!(
        history[0]["decisions"]["claude-errors"]["state"],
        "accepted"
    );
    assert!(history[1]["decisions"]["claude-errors"].is_null());
    assert_eq!(history[1]["end"], "2024-12-09");
    assert_eq!(history[1]["codex"]["user_turns"], 1);
    assert_eq!(history[1]["claude"]["sessions"], 0);
    assert_eq!(history[0]["codex"], report["codex"]);
    assert_eq!(history[0]["claude"], report["claude"]);
    for (file, content) in sources {
        assert_eq!(fs::read_to_string(file).unwrap(), content);
    }
    check_privacy(&home.0.join(".uth"));
}

#[test]
fn review_counts_only_opted_in_uth_activity() {
    let home = Home::new();
    let skill = home.0.join("skills/example");
    fs::create_dir_all(&skill).unwrap();
    fs::write(
        skill.join("SKILL.md"),
        "---\nname: example\ndescription: monitoring\n---\nRead me",
    )
    .unwrap();
    home.call(&["index", "skills"]);
    home.call(&["search", "example"]);
    home.call(&["show", "example"]);
    home.call(&["review", "enable"]);
    assert_eq!(home.call(&["search", "PRIVATE"]), json!([]));
    assert_eq!(home.call(&["search", "example"])[0]["id"], "example");
    home.call(&["show", "example"]);
    assert_eq!(home.call(&["review", "disable"])["enabled"], false);
    home.call(&["search", "PRIVATE"]);
    home.call(&["show", "example"]);
    rusqlite::Connection::open(home.0.join(".uth/reviews/weekly.db"))
        .unwrap()
        .execute("UPDATE daily SET day=date('now','-1 day')", [])
        .unwrap();
    let report = home.call(&["review", "run"]);
    assert_eq!(report["uth"]["searches"], 2);
    assert_eq!(report["uth"]["empty_searches"], 1);
    assert_eq!(report["uth"]["skill_reads"], 1);
    check_privacy(&home.0.join(".uth"));
}

#[test]
fn review_rejects_incomplete_utc_weeks_without_recording_them() {
    let home = Home::new();
    let today = chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now()).date_naive();
    let tomorrow = today.succ_opt().unwrap().to_string();
    let report = home.call(&["review", "run", "--end", &today.to_string()]);
    assert_eq!(report["end"], today.to_string());
    let result = home.run(&["review", "run", "--end", &tomorrow]);
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("today in UTC"));
    assert_eq!(home.call(&["review", "history"]), json!([report]));
}

#[test]
fn feedback_is_optional_single_use_and_bound_to_the_read_revision() {
    let home = Home::new();
    let skill = home.0.join("skills/wiki-check");
    fs::create_dir_all(&skill).unwrap();
    let file = skill.join("SKILL.md");
    let body = "---\nname: wiki-check\ndescription: check docs\n---\nfirst";
    fs::write(&file, body).unwrap();
    home.call(&["index", "skills"]);
    let show = || {
        let out = Command::new(env!("CARGO_BIN_EXE_uth"))
            .env("UTH_HOME", home.0.join(".uth"))
            .args(["show", "wiki-check"])
            .output()
            .unwrap();
        assert!(out.status.success());
        assert_eq!(out.stdout, fs::read(&file).unwrap());
        String::from_utf8(out.stderr).unwrap()
    };
    assert!(show().is_empty());
    home.call(&["review", "enable"]);
    assert!(show().is_empty());
    home.call(&["review", "feedback", "on"]);
    assert!(home.run(&["show", "wiki-check"]).stderr.is_empty());
    let ticket = || {
        show()
            .split("uth review outcome ")
            .nth(1)
            .unwrap()
            .split_whitespace()
            .next()
            .unwrap()
            .to_string()
    };
    let expired = ticket();
    let db = rusqlite::Connection::open(home.0.join(".uth/reviews/weekly.db")).unwrap();
    db.execute("UPDATE pending_feedback SET day=date('now','-7 days')", [])
        .unwrap();
    assert!(
        !home
            .run(&["review", "outcome", &expired, "helpful", "test"])
            .status
            .success()
    );
    let a = ticket();
    let b = ticket();
    assert_ne!(a, b);
    fs::write(&file, body.replace("first", "PRIVATE")).unwrap();
    let c = ticket();
    let args = ["review", "outcome", &a, "helpful", "test"];
    home.call(&args);
    assert!(!home.run(&args).status.success());
    assert!(
        !home
            .run(&["review", "outcome", &b, "invalid", "test"])
            .status
            .success()
    );
    home.call(&["review", "outcome", &b, "unknown", "judgment"]);
    home.call(&["review", "outcome", &c, "unhelpful", "test"]);
    let pending = ticket();
    home.call(&["review", "disable"]);
    assert!(show().is_empty());
    home.call(&["review", "enable"]);
    assert!(show().is_empty());
    home.call(&["review", "feedback", "on"]);
    assert!(
        !home
            .run(&["review", "outcome", &pending, "helpful", "test"])
            .status
            .success()
    );
    assert_eq!(home.call(&["review", "run"])["uth"]["outcomes"], json!([]));
    db.execute("UPDATE outcomes SET day=date('now','-1 day')", [])
        .unwrap();
    let report = home.call(&["review", "run"]);
    let rows = report["uth"]["outcomes"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    let find = |name| {
        rows.iter()
            .find(|r| r["result"].as_str() == Some(name))
            .unwrap()
    };
    assert_eq!(find("helpful")["revision"], find("unknown")["revision"]);
    assert_ne!(find("helpful")["revision"], find("unhelpful")["revision"]);
    assert_eq!(find("helpful")["count"], 1);
    assert_eq!(find("unknown")["basis"], "judgment");
    assert!(!report.to_string().contains(&a));
    assert!(!report.to_string().contains("SKILL.md"));
    assert!(!show().contains("Recheck applicability"));
    home.call(&["review", "outcome", &ticket(), "unhelpful", "judgment"]);
    assert!(show().contains("Recheck applicability"));
    fs::write(&file, body).unwrap();
    assert!(!show().contains("Recheck applicability"));
    fs::write(&file, body.replace("first", "PRIVATE")).unwrap();
    db.execute(
        "UPDATE outcomes SET day=date('now','-14 days') WHERE basis='test'",
        [],
    )
    .unwrap();
    assert!(!show().contains("Recheck applicability"));
    home.call(&["review", "feedback", "off"]);
    assert!(show().is_empty());
    check_privacy(&home.0.join(".uth/reviews"));
}

#[test]
fn initiative_never_turns_a_preference_into_permission() {
    let home = Home::new();
    let decide = |state: &str, flags: &[&str]| {
        let mut args = vec!["review", "initiative", "coding", state];
        args.extend_from_slice(flags);
        let r = home.call(&args);
        assert_eq!(r["advisory_only"], true);
        r["response"].clone()
    };
    assert_eq!(decide("unknown", &["--blocking"]), "ask");
    assert_eq!(decide("unknown", &["--authorized-local"]), "silent");
    assert_eq!(decide("required", &[]), "suggest");
    assert_eq!(decide("required", &["--authorized-local"]), "act");
    assert_eq!(
        decide("required", &["--authorized-local", "--no-time"]),
        "ask"
    );
    for state in ["covered", "excluded", "proposal"] {
        assert_eq!(decide(state, &["--authorized-local"]), "silent");
    }
    assert_eq!(decide("optional", &["--mid-task"]), "silent");
    let vote = ["review", "preference", "coding", "more"];
    assert!(!home.run(&vote).status.success());
    home.call(&["review", "enable"]);
    home.call(&vote);
    home.call(&vote);
    assert_eq!(decide("optional", &["--mid-task"]), "silent");
    let db = rusqlite::Connection::open(home.0.join(".uth/reviews/weekly.db")).unwrap();
    db.execute("UPDATE preferences SET day=date('now','-1 day')", [])
        .unwrap();
    home.call(&vote);
    assert_eq!(decide("optional", &["--mid-task"]), "suggest");
    assert_eq!(decide("optional", &["--authorized-local"]), "suggest");
    assert_eq!(decide("optional", &["--no-time"]), "silent");
    assert_eq!(decide("required", &[]), "suggest");
    assert_eq!(
        home.call(&["review", "initiative", "study", "optional", "--mid-task"])["response"],
        "silent"
    );
    let snapshot = home.call(&["review", "run"]);
    assert_eq!(snapshot["uth"]["preference_days"], 1);
    home.call(&["review", "preference", "coding", "reset"]);
    assert_eq!(decide("optional", &["--mid-task"]), "silent");
    let less = ["review", "preference", "coding", "less"];
    home.call(&less);
    db.execute("UPDATE preferences SET day=date('now','-27 days')", [])
        .unwrap();
    home.call(&less);
    assert_eq!(decide("optional", &[]), "silent");
    assert_eq!(decide("required", &[]), "suggest");
    db.execute(
        "UPDATE preferences SET day=date('now','-28 days') WHERE day<date('now')",
        [],
    )
    .unwrap();
    assert_eq!(decide("optional", &[]), "suggest");
    home.call(&["review", "disable"]);
    assert_eq!(
        db.query_row("SELECT count(*) FROM preferences", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        0
    );
}

#[test]
fn trace_replays_original_inputs_and_excludes_disabled_periods() {
    let home = Home::new();
    let trace = |mode: &str| home.call(&["review", "trace", mode]);
    let optional = ["review", "initiative", "coding", "optional", "--mid-task"];
    assert!(!home.run(&["review", "trace", "on"]).status.success());
    home.call(&["review", "enable"]);
    home.call(&optional);
    assert_eq!(trace("list")["events"], json!([]));
    trace("on");
    home.call(&optional);
    home.call(&[
        "review",
        "initiative",
        "coding",
        "required",
        "--authorized-local",
        "--no-time",
    ]);
    let db = rusqlite::Connection::open(home.0.join(".uth/reviews/weekly.db")).unwrap();
    db.execute_batch(
        "INSERT INTO preferences VALUES('coding',date('now'),1),('coding',date('now','-1 day'),1);",
    )
    .unwrap();
    assert_eq!(home.call(&optional)["response"], "suggest");
    let events = trace("replay")["events"].clone();
    assert_eq!(events[0]["current"]["response"], "suggest");
    assert_eq!(events[1]["current"]["response"], "ask");
    assert_eq!(events[2]["current"]["response"], "silent");
    assert_eq!(events[2]["changed"], false);
    db.execute("UPDATE decision_events SET response='ask' WHERE id=1", [])
        .unwrap();
    assert_eq!(trace("replay")["events"][2]["changed"], true);
    db.execute("UPDATE decision_events SET day=date('now','-1 day')", [])
        .unwrap();
    let snap = home.call(&["review", "run"]);
    assert_eq!(
        snap["uth"]["transitions"]["initiative"]["required_step_does_not_fit"],
        1
    );
    home.call(&["review", "disable"]);
    home.call(&["review", "enable"]);
    home.call(&optional);
    assert_eq!(trace("list")["events"].as_array().unwrap().len(), 3);
    assert_eq!(trace("list")["enabled"], false);
}
