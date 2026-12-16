use anyhow::Result;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{BufRead, BufReader},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Default)]
struct Stats {
    source_available: bool,
    compactions: u64,
    repeated_tool_errors: u64,
    pending: HashMap<String, String>,
    last_error: Option<String>,
    sessions: HashSet<String>,
    calls: HashSet<String>,
    results: HashSet<String>,
    messages: HashSet<String>,
    turns: HashSet<String>,
    user_turns: u64,
    tool_calls: u64,
    tool_results: u64,
    tool_errors: u64,
    input_tokens: u64,
    cached_tokens: u64,
    output_tokens: u64,
    token_samples: u64,
    files_read: u64,
    malformed_lines: u64,
}

fn fresh(ids: &mut HashSet<String>, id: &Value) -> bool {
    id.as_str().is_none_or(|id| ids.insert(id.to_owned()))
}

fn number(v: &Value) -> u64 {
    v.as_u64().unwrap_or_default()
}

fn failed(output: &Value) -> bool {
    if let Some(items) = output.as_array() {
        return items.iter().any(|item| failed(&item["text"]));
    }
    if let Some(text) = output.as_str() {
        let first = text
            .lines()
            .find(|line| !line.starts_with("Chunk ID: ") && !line.starts_with("Wall time: "))
            .unwrap_or_default();
        return ["Process exited with code ", "Exit code: "]
            .iter()
            .any(|prefix| {
                first
                    .strip_prefix(prefix)
                    .and_then(|s| s.trim().parse::<i64>().ok())
                    .is_some_and(|code| code != 0)
            })
            || (text.starts_with('{')
                && text.contains("\"exit_code\"")
                && serde_json::from_str::<Value>(text).is_ok_and(|v| failed(&v)));
    }
    output["is_error"] == true
        || output["isError"] == true
        || [&output["exit_code"], &output["metadata"]["exit_code"]]
            .iter()
            .any(|code| code.as_i64().is_some_and(|n| n != 0))
}

impl Stats {
    fn summary(&self) -> Value {
        json!({
            "source_available": self.source_available,
            "compactions": self.compactions,
            "repeated_tool_errors": self.repeated_tool_errors,
            "sessions": self.sessions.len(), "user_turns": self.user_turns,
            "tool_calls": self.tool_calls, "tool_results": self.tool_results,
            "tool_errors": self.tool_errors, "input_tokens": self.input_tokens,
            "cached_tokens": self.cached_tokens, "output_tokens": self.output_tokens,
            "token_samples": self.token_samples, "files_read": self.files_read,
            "malformed_lines": self.malformed_lines
        })
    }

    fn usage(&mut self, usage: &Value, id: &Value) {
        if !usage["input_tokens"].is_number() || !fresh(&mut self.messages, id) {
            return;
        }
        self.token_samples += 1;
        let read = number(&usage["cache_read_input_tokens"]);
        self.input_tokens = self
            .input_tokens
            .saturating_add(number(&usage["input_tokens"]))
            .saturating_add(read)
            .saturating_add(number(&usage["cache_creation_input_tokens"]));
        self.cached_tokens = self
            .cached_tokens
            .saturating_add(number(&usage["cached_input_tokens"]))
            .saturating_add(read);
        self.output_tokens = self
            .output_tokens
            .saturating_add(number(&usage["output_tokens"]));
    }

    fn tool_call(&mut self, id: &Value, name: &Value) {
        if fresh(&mut self.calls, id) {
            self.tool_calls += 1;
            if let (Some(id), Some(name)) = (id.as_str(), name.as_str()) {
                self.pending.insert(id.into(), name.into());
            }
        }
    }

    fn tool_result(&mut self, id: &Value, error: bool) {
        if !fresh(&mut self.results, id) {
            return;
        }
        self.tool_results += 1;
        self.tool_errors += u64::from(error);
        let name = id.as_str().and_then(|key| self.pending.remove(key));
        if error && name.is_some() && name == self.last_error {
            self.repeated_tool_errors += 1;
        }
        self.last_error = name.filter(|_| error);
    }

    fn claude(&mut self, row: &Value) {
        let message = &row["message"];
        let content = &message["content"];
        let mut user = content.is_string();
        for block in content.as_array().into_iter().flatten() {
            match block["type"].as_str() {
                Some("tool_use") => self.tool_call(&block["id"], &block["name"]),
                Some("tool_result") => {
                    self.tool_result(&block["tool_use_id"], block["is_error"] == true)
                }
                Some("text" | "image") => user = true,
                _ => {}
            }
        }
        if row["type"] == "assistant" {
            self.usage(&message["usage"], &message["id"]);
        } else if user
            && row["isMeta"] != true
            && row["isCompactSummary"] != true
            && fresh(&mut self.turns, &row["uuid"])
        {
            self.user_turns += 1;
        }
    }

    fn file(&mut self, file: &Path, codex: bool, start: i64, end: i64) -> Result<()> {
        let mut stream = BufReader::new(fs::File::open(file)?);
        self.pending.clear();
        self.last_error = None;
        self.files_read += 1;
        let mut session = format!("file-{}", self.files_read);
        let mut line = Vec::new();
        let mut records = false;
        let mut events = 0;
        let mut inputs = 0;
        let mut fallback = Stats::default();
        let mut last_total = Value::Null;
        loop {
            line.clear();
            if stream.read_until(b'\n', &mut line)? == 0 {
                break;
            }
            let Ok(row) = serde_json::from_slice::<Value>(&line) else {
                self.malformed_lines += 1;
                continue;
            };
            let kind = row["type"].as_str().unwrap_or_default();
            let p = &row["payload"];
            if codex && kind == "session_meta" {
                if let Some(id) = p["id"].as_str() {
                    session = id.to_owned();
                }
                continue;
            }
            let Some(time) = row["timestamp"].as_str().and_then(super::timestamp) else {
                continue;
            };
            if !(start..end).contains(&time) {
                continue;
            }
            if !codex {
                if kind == "system" && row["subtype"] == "compact_boundary" {
                    self.compactions += 1;
                } else if matches!(kind, "user" | "assistant") {
                    self.sessions
                        .insert(row["sessionId"].as_str().unwrap_or(&session).to_owned());
                    self.claude(&row);
                }
                continue;
            }
            match (kind, p["type"].as_str().unwrap_or_default()) {
                ("compacted", _) => self.compactions += 1,
                ("token_usage_record", _) => {
                    records = true;
                    self.usage(&p["usage"], &p["response_id"]);
                }
                ("event_msg", "token_count") => {
                    let info = &p["info"];
                    let total = &info["total_token_usage"];
                    if total.is_null() || *total != last_total {
                        fallback.usage(&info["last_token_usage"], &Value::Null);
                        last_total = total.clone();
                    }
                }
                ("event_msg", "user_message") => events += 1,
                ("response_item", "message")
                    if p["role"] == "user"
                        && !row["metadata"]["user_input_order"].is_null()
                        && row["metadata"]["inherited_user_message"] != true =>
                {
                    inputs += 1
                }
                ("response_item", "function_call" | "custom_tool_call") => {
                    self.tool_call(&p["call_id"], &p["name"]);
                }
                ("response_item", "function_call_output" | "custom_tool_call_output") => {
                    self.tool_result(&p["call_id"], p["is_error"] == true || failed(&p["output"]));
                }
                _ => continue,
            }
            self.sessions.insert(session.clone());
        }
        self.user_turns += events.max(inputs);
        // Codex emits token_count snapshots alongside per-response usage records.
        if !records {
            self.input_tokens = self.input_tokens.saturating_add(fallback.input_tokens);
            self.cached_tokens = self.cached_tokens.saturating_add(fallback.cached_tokens);
            self.output_tokens = self.output_tokens.saturating_add(fallback.output_tokens);
            self.token_samples = self.token_samples.saturating_add(fallback.token_samples);
        }
        Ok(())
    }

    fn scan(&mut self, dir: &Path, depth: usize, codex: bool, start: i64, end: i64) -> Result<()> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() as i64;
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let ty = entry.file_type()?;
            let file = entry.path();
            if depth > 0 && ty.is_dir() {
                self.scan(&file, depth - 1, codex, start, end)?;
            } else if depth == 0 && ty.is_file() && file.extension().is_some_and(|e| e == "jsonl") {
                if start <= now
                    && entry
                        .metadata()?
                        .modified()?
                        .duration_since(UNIX_EPOCH)
                        .is_ok_and(|t| (t.as_secs() as i64) < start)
                {
                    continue;
                }
                self.file(&file, codex, start, end)?;
            }
        }
        Ok(())
    }
}

pub fn collect(codex: &Path, claude: &Path, start: i64, end: i64) -> Result<Value> {
    let mut report = json!({});
    for (name, root, depth) in [("codex", codex, 3), ("claude", claude, 1)] {
        let mut stats = Stats::default();
        if root.try_exists()? && root.symlink_metadata()?.is_dir() {
            stats.source_available = true;
            stats.scan(root, depth, name == "codex", start, end)?;
        }
        report[name] = stats.summary();
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_counts_one_usage_per_message_and_separate_tool_blocks() {
        let mut stats = Stats::default();
        for id in ["first", "second", "second"] {
            stats.claude(&json!({
                "type":"assistant", "message":{"id":"private",
                    "content":[{"type":"tool_use","id":id}],
                    "usage":{"input_tokens":3,"cache_creation_input_tokens":5,
                             "cache_read_input_tokens":8,"output_tokens":2}}
            }));
        }
        assert_eq!(
            (stats.input_tokens, stats.cached_tokens, stats.output_tokens),
            (16, 8, 2)
        );
        assert_eq!((stats.tool_calls, stats.token_samples), (2, 1));
        assert!(
            stats
                .summary()
                .as_object()
                .unwrap()
                .values()
                .all(|v| v.is_u64() || v.is_boolean())
        );
    }

    #[test]
    fn codex_counts_original_inputs_and_unique_responses_in_window() {
        let root = std::env::temp_dir().join(format!("review-{}", getrandom::u64().unwrap()));
        let dir = root.join("2026/12/09");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("session.jsonl");
        fs::write(&file, r#"{"timestamp":"2026-12-09T00:00:00Z","type":"response_item","payload":{"type":"message","role":"user"},"metadata":{"user_input_order":0}}
{"timestamp":"2026-12-09T00:00:00Z","type":"response_item","payload":{"type":"message","role":"user"},"metadata":{"user_input_order":0,"inherited_user_message":true}}
{"timestamp":"2026-12-09T00:00:00Z","type":"token_usage_record","payload":{"response_id":"a","usage":{"input_tokens":10,"cached_input_tokens":4}}}
{"timestamp":"2026-12-09T00:00:00Z","type":"token_usage_record","payload":{"response_id":"a","usage":{"input_tokens":10,"cached_input_tokens":4}}}
{"timestamp":"2026-12-09T00:00:00Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":10}}}}
{"timestamp":"2026-12-09T00:00:01Z","type":"token_usage_record","payload":{"response_id":"b","usage":{"input_tokens":20}}}
{"truncated"
"#).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&file, dir.join("link.jsonl")).unwrap();
        let start = super::super::timestamp("2026-12-09T00:00:00Z").unwrap();
        let report = collect(&root, &root.join("missing"), start, start + 1).unwrap();
        fs::remove_dir_all(root).unwrap();
        let counts = &report["codex"];
        assert_eq!(counts["user_turns"], 1);
        assert_eq!(counts["input_tokens"], 10);
        assert_eq!(counts["files_read"], 1);
        assert_eq!(counts["malformed_lines"], 1);
        assert_eq!(report["claude"]["sessions"], 0);
    }

    #[test]
    fn codex_errors_require_an_explicit_failure_signal() {
        assert!(failed(
            &json!([{"text":"Process exited with code 1\nOutput:"}])
        ));
        assert!(failed(&json!(
            "Chunk ID: abc\nWall time: 0.4 seconds\nProcess exited with code 1\nOutput:"
        )));
        assert!(failed(&json!(r#"{"metadata":{"exit_code":2}}"#)));
        assert!(!failed(&json!("Exit code: 0\nOutput:\nExit code: 1")));
    }

    #[test]
    fn consecutive_failures_must_match_the_same_tool() {
        let mut stats = Stats::default();
        for (id, name, error) in [
            ("a", "one", true),
            ("b", "one", true),
            ("c", "two", true),
            ("d", "two", false),
            ("e", "two", true),
        ] {
            stats.tool_call(&json!(id), &json!(name));
            stats.tool_result(&json!(id), error);
        }
        assert_eq!(stats.repeated_tool_errors, 1);
        assert_eq!(stats.tool_errors, 4);
    }

    #[test]
    fn oversized_usage_saturates() {
        let mut stats = Stats::default();
        stats.usage(
            &json!({"input_tokens": u64::MAX, "cache_read_input_tokens": 1}),
            &Value::Null,
        );
        assert_eq!(stats.input_tokens, u64::MAX);
    }
}
