use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
};
fn node_path() -> String {
    let result = Command::new("node")
        .args(["-p", "process.execPath"])
        .output()
        .unwrap();
    assert!(result.status.success());
    String::from_utf8(result.stdout).unwrap().trim().to_owned()
}
struct Case(PathBuf);
impl Case {
    fn new(name: &str) -> Self {
        let d = std::env::temp_dir().join(format!("uth-{}-{}", std::process::id(), name));
        fs::create_dir(&d).unwrap();
        Self(d)
    }
    fn cmd(&self) -> Command {
        let mut c = Command::new(env!("CARGO_BIN_EXE_uth"));
        c.current_dir(&self.0)
            .env("UTH_HOME", self.0.join(".uth"))
            .arg("--json");
        c
    }
    fn call(&self, args: &[&str]) -> Value {
        let o = self.cmd().args(args).output().unwrap();
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        serde_json::from_slice(&o.stdout).unwrap()
    }
    fn skill(&self, dir: &str, desc: &str) {
        let folder = self.0.join(dir);
        fs::create_dir_all(&folder).unwrap();
        fs::write(
            folder.join("SKILL.md"),
            format!("---\nname: web-perf\ndescription: {desc}\n---\nsecretword"),
        )
        .unwrap();
    }
}
impl Drop for Case {
    fn drop(&mut self) {
        // Windows holds the working directory until the stopped worker exits.
        #[cfg(windows)]
        for _ in 0..100 {
            match fs::remove_dir_all(&self.0) {
                Ok(()) => return,
                Err(e) if e.raw_os_error() == Some(32) => {
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
                Err(e) => panic!("Failed to remove {:?}: {e}", self.0),
            }
        }
        fs::remove_dir_all(&self.0).unwrap()
    }
}
#[test]
fn retrieval() {
    let c = Case::new("search");
    c.skill("skills/a", "Measure performance");
    c.skill("skills/b", "duplicate");
    c.skill("skills/.trash/c", "ignored");
    assert_eq!(c.call(&["index", "skills"])["skills"], 1);
    assert_eq!(c.call(&["search", "performance"])[0]["id"], "web-perf");
    assert_eq!(c.call(&["search", "secretword"]), serde_json::json!([]));
    assert_eq!(c.call(&["grep", "secretword"])[0]["line"], 5);
    assert_eq!(
        c.call(&["show", "web-perf"])
            .as_str()
            .unwrap()
            .lines()
            .last(),
        Some("secretword")
    );
    assert_eq!(c.call(&["search", "() \" *"]), serde_json::json!([]));
    assert!(
        !c.cmd()
            .args(["index", "missing"])
            .output()
            .unwrap()
            .status
            .success()
    );
    assert_eq!(c.call(&["list"]).as_array().unwrap().len(), 1);
}
#[test]
fn command() {
    let c = Case::new("command");
    c.call(&["add", "echo", &node_path(), "literal echo"]);
    c.skill("examples", "Performance");
    c.call(&["index", "examples"]);
    assert_eq!(
        c.call(&["run", "echo", "--", "-p", "process.argv[1]", "$HOME"]),
        "$HOME\n"
    );
    c.call(&["remove", "echo"]);
    assert_eq!(c.call(&["list"]).as_array().unwrap().len(), 1);
}
#[test]
fn code_mode() {
    let c = Case::new("code");
    c.skill("skills", "Performance");
    c.call(&["index", "skills"]);
    let mut proc = c
        .cmd()
        .arg("exec")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    proc.stdin
        .take()
        .unwrap()
        .write_all(b"return (await catalog.search('performance')).map(x=>x.id)")
        .unwrap();
    let o = proc.wait_with_output().unwrap();
    assert!(o.status.success());
    assert_eq!(o.stdout, b"[\"web-perf\"]\n");
}

#[test]
fn alternatives_and_grep() {
    let c = Case::new("alternatives");
    c.skill("skills/perf", "site speed");
    fs::create_dir_all(c.0.join("skills/docs")).unwrap();
    fs::write(
        c.0.join("skills/docs/SKILL.md"),
        "---\nname: pdf\ndescription: document viewer\n---\nRead pages",
    )
    .unwrap();
    c.call(&["index", "skills"]);
    let a = c.call(&["search", "speed|document|speed"]);
    assert_eq!(a.as_array().unwrap().len(), 2);
    assert_eq!(a[0]["id"], "web-perf");
    assert_eq!(a[1]["id"], "pdf");
    assert_eq!(
        c.call(&["search", "speed|pdf", "--limit", "1"])[0]["id"],
        "pdf"
    );
    let b = c.call(&["grep", "read pages|secretword"]);
    assert_eq!(b.as_array().unwrap().len(), 2);
    assert_eq!(b[0]["phrase"], "read pages");
    assert!(
        !c.cmd()
            .args(["grep", " | "])
            .output()
            .unwrap()
            .status
            .success()
    );
}
fn note(c: &Case, scope: &[&str], body: &str) -> bool {
    let mut p = c
        .cmd()
        .arg("memory")
        .args(scope)
        .args(["add", "style"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let _ = p.stdin.take().unwrap().write_all(body.as_bytes());
    p.wait().unwrap().success()
}
#[test]
fn explicit_personal_scopes() {
    let c = Case::new("notes");
    fs::create_dir_all(c.0.join("a/child")).unwrap();
    fs::create_dir(c.0.join("b")).unwrap();
    assert!(!note(&c, &[], "implicit"));
    assert!(note(&c, &["--global"], "general"));
    assert!(note(&c, &["--folder", "a"], "private"));
    assert!(!note(&c, &["--folder", "a"], "overwritten"));
    assert_eq!(
        c.call(&["memory", "--folder", "a/child", "read", "style"])["text"],
        "private"
    );
    assert_eq!(
        c.call(&["memory", "--folder", "b", "read", "style"])["text"],
        "general"
    );
    assert!(
        !c.cmd()
            .args(["memory", "--folder", "a/child", "forget", "style"])
            .output()
            .unwrap()
            .status
            .success()
    );
    assert!(
        !c.cmd()
            .args(["memory", "--global", "read", "../style"])
            .output()
            .unwrap()
            .status
            .success()
    );
    c.call(&["memory", "--folder", "a", "forget", "style"]);
    assert_eq!(
        c.call(&["memory", "--folder", "a", "read", "style"])["text"],
        "general"
    );
    assert_eq!(c.call(&["search", "general"]), serde_json::json!([]));
    assert_eq!(fs::read_dir(c.0.join("b")).unwrap().count(), 0);
}
#[test]
fn terminal() {
    let c = Case::new("ui");
    c.skill("skills/a", "site speed");
    c.call(&["index", "skills"]);
    let mut p = c
        .cmd()
        .arg("ui")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    p.stdin
        .take()
        .unwrap()
        .write_all(b"/commands\n/skills\nspeed|perf\n/info web-perf\n/quit\n")
        .unwrap();
    let o = p.wait_with_output().unwrap();
    assert!(o.status.success());
    let s = String::from_utf8(o.stdout).unwrap();
    assert!(s.contains("ID: web-perf") && s.contains("No results") && s.contains("Search"));
    let search = |query: &str| {
        let result = Command::new(env!("CARGO_BIN_EXE_uth"))
            .current_dir(&c.0)
            .env("UTH_HOME", c.0.join(".uth"))
            .args(["search", query])
            .output()
            .unwrap();
        assert!(result.status.success());
        String::from_utf8(result.stdout).unwrap()
    };
    let text = search("speed");
    assert!(text.contains("uth show ID"));
    assert!(!text.contains("secretword"));
    let row = text.trim_start().strip_prefix("ID: ").unwrap();
    let id = row.split_whitespace().next().unwrap();
    assert_eq!(c.call(&["describe", id])["id"], "web-perf");
    assert_eq!(
        c.call(&["show", id]).as_str().unwrap().lines().last(),
        Some("secretword")
    );
    c.call(&["add", "echo", &node_path(), "literal echo"]);
    assert!(!search("literal").contains("uth show"));
    assert!(search("unrelated").contains("No results"));
    assert_eq!(c.call(&["search", "unrelated"]), serde_json::json!([]));
}

impl Case {
    fn register(&self) {
        self.register_as("demo");
    }

    fn register_as(&self, name: &str) {
        let node = node_path();
        let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/stdio.cjs");
        let output = self.call(&[
            "mcp",
            "add",
            name,
            &node,
            fixture.to_str().unwrap(),
            self.0.join("duplicate").to_str().unwrap(),
        ]);
        assert_eq!(output["tools"], 2);
    }
}
#[test]
fn scoped_discovery_and_server_outcomes() {
    let c = Case::new("scoped");
    c.register();
    c.register_as("demo__two");
    c.skill("skills", "echo");
    c.call(&["index", "skills"]);
    let found = c.call(&[
        "search",
        "demo.echo|echo",
        "--server",
        "demo__two",
        "--limit",
        "1",
    ]);
    assert_eq!(found[0]["id"], "demo__two.echo");
    assert!(found[0].get("location").is_none());
    assert_eq!(
        c.call(&["list", "--server", "demo__two"])
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(
        c.call(&["search", "echo", "--kind", "skill"])[0]["id"],
        "web-perf"
    );
    assert_eq!(
        c.call(&["search", "web-perf", "--kind", "mcp"]),
        serde_json::json!([])
    );
    assert_eq!(
        c.call(&["search", "echo", "--server", "unknown"]),
        serde_json::json!([])
    );
    assert!(
        !c.cmd()
            .args(["list", "--kind", "command", "--server", "demo"])
            .output()
            .unwrap()
            .status
            .success()
    );
    c.call(&["call", "demo.echo", r#"{"text":"untracked"}"#]);
    c.call(&["review", "enable"]);
    c.call(&["call", "demo.echo", r#"{"text":"unique-private-payload"}"#]);
    c.call(&["call", "demo__two.echo", r#"{"text":"ok"}"#]);
    assert_eq!(
        c.call(&["call", "demo__two.echo", r#"{"text":"fixture-error"}"#])["isError"],
        true
    );
    c.call(&["review", "disable"]);
    c.call(&["call", "demo.echo", r#"{"text":"untracked"}"#]);
    rusqlite::Connection::open(c.0.join(".uth/reviews/weekly.db"))
        .unwrap()
        .execute("UPDATE daily SET day=date('now','-1 day')", [])
        .unwrap();
    let out = c
        .cmd()
        .env("CODEX_HOME", c.0.join("empty"))
        .env("CLAUDE_CONFIG_DIR", c.0.join("empty"))
        .args(["review", "run"])
        .output()
        .unwrap();
    let snapshot: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(
        snapshot["uth"]["mcp_servers"],
        serde_json::json!({"demo":{"calls":1,"errors":0},"demo__two":{"calls":2,"errors":1}})
    );
    let db = fs::read(c.0.join(".uth/reviews/weekly.db")).unwrap();
    assert!(!String::from_utf8_lossy(&db).contains("unique-private-payload"));
}

#[test]
fn mcp_roundtrip() {
    let c = Case::new("mcp");
    c.register();
    assert_eq!(c.call(&["mcp", "list"])[0]["tools"], 2);
    assert_eq!(
        c.call(&["describe", "demo.echo"])["tool"]["inputSchema"]["type"],
        "object"
    );
    assert!(c.call(&["search", "demo.echo"])[0].get("tool").is_none());
    c.skill("skills", "speed");
    c.call(&["index", "skills"]);
    c.call(&["mcp", "refresh", "demo"]);
    fs::write(c.0.join("duplicate"), "").unwrap();
    assert!(
        !c.cmd()
            .args(["mcp", "refresh", "demo"])
            .output()
            .unwrap()
            .status
            .success()
    );
    assert_eq!(c.call(&["mcp", "list"])[0]["tools"], 2);
    assert_eq!(
        c.call(&["call", "demo.echo", r#"{"text":"merhaba"}"#])["content"][0]["text"],
        "merhaba"
    );
    let mut p = c
        .cmd()
        .arg("exec")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    p.stdin
        .take()
        .unwrap()
        .write_all(b"return (await catalog.call('demo.echo',{text:'hello'})).content[0].text")
        .unwrap();
    let out = p.wait_with_output().unwrap();
    assert_eq!(out.stdout, b"\"hello\"\n");
    c.call(&["mcp", "remove", "demo"]);
    assert_eq!(c.call(&["list"]).as_array().unwrap().len(), 1);
    assert!(
        !c.cmd()
            .args(["describe", "demo.other"])
            .output()
            .unwrap()
            .status
            .success()
    );
}

struct Server(std::process::Child, String);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
const TOKEN: &str = "00000000000000000000000000000000";
impl Server {
    fn start(c: &Case, args: &[&str]) -> Self {
        use std::io::{BufRead, BufReader};
        let mut p = c
            .cmd()
            .args(["serve", "--port", "0"])
            .args(args)
            .env("UTH_API_TOKEN", TOKEN)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut line = String::new();
        BufReader::new(p.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        Self(p, line.trim().strip_prefix("http://").unwrap().to_owned())
    }
    fn request(&self, route: &str, headers: &str, body: &str, expected: u16) -> Value {
        use std::io::Read;
        let mut s = std::net::TcpStream::connect(&self.1).unwrap();
        s.set_read_timeout(Some(std::time::Duration::from_secs(10)))
            .unwrap();
        let method = if body.is_empty() { "GET" } else { "POST" };
        // A read-only endpoint may reply as soon as it receives the headers.
        let request = format!(
            "{method} {route} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {headers}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            self.1,
            body.len()
        );
        s.write_all(request.as_bytes()).unwrap();
        let mut raw = String::new();
        s.read_to_string(&mut raw).unwrap();
        assert!(raw.starts_with(&format!("HTTP/1.1 {expected} ")), "{raw}");
        serde_json::from_str(raw.split_once("\r\n\r\n").unwrap().1).unwrap()
    }
}
#[test]
fn mcp_gateway() {
    use serde_json::json;
    let c = Case::new("gateway");
    c.skill("skills", "private");
    c.call(&["index", "skills"]);
    c.register();
    let s = Server::start(&c, &["--mcp", "--allow", "demo.echo"]);
    s.request("/v1/capabilities", TOKEN, "", 404);
    s.request("/mcp", "incorrect", "{}", 401);
    let rpc = |server: &Server, method: &str, params: Value| {
        server.request(
            "/mcp",
            TOKEN,
            &json!({"jsonrpc":"2.0","id":1,"method":method,"params":params}).to_string(),
            200,
        )
    };
    let init = rpc(
        &s,
        "initialize",
        json!({"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}),
    );
    assert_eq!(init["result"]["protocolVersion"], "2025-11-25");
    assert_eq!(
        rpc(&s, "tools/list", json!({}))["result"]["tools"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    let call = |server: &Server, name: &str, args: Value| {
        rpc(server, "tools/call", json!({"name":name,"arguments":args}))
    };
    let summary = |server: &Server| {
        let response = call(server, "uth_search", json!({"summaryOnly":true}));
        let data = &response["result"]["structuredContent"];
        assert!(data.get("tools").is_none());
        assert_eq!(
            serde_json::from_str::<Value>(
                response["result"]["content"][0]["text"].as_str().unwrap()
            )
            .unwrap(),
            *data
        );
        data["summary"].clone()
    };
    assert_eq!(summary(&s), json!({"total":1,"servers":{"demo":1}}));
    let found = call(&s, "uth_search", json!({"query":"missing|repeat"}));
    assert_eq!(
        found["result"]["structuredContent"]["tools"],
        json!([{"id":"demo.echo","description":"Repeat a phrase"}])
    );
    for id in ["web-perf", "demo.other"] {
        for name in ["uth_call", "uth_describe"] {
            let response = call(&s, name, json!({"id":id,"input":{}}));
            assert!(response.get("error").is_some(), "{response}");
        }
    }
    let schema = call(&s, "uth_describe", json!({"id":"demo.echo"}));
    assert_eq!(
        schema["result"]["structuredContent"]["inputSchema"]["properties"]["text"]["type"],
        "string"
    );
    for text in ["merhaba", "fixture-error"] {
        let response = call(
            &s,
            "uth_call",
            json!({"id":"demo.echo","input":{"text":text}}),
        );
        if text == "fixture-error" {
            assert_eq!(response["result"]["isError"], true);
        } else {
            assert_eq!(response["result"]["content"][0]["text"], text);
        }
    }
    let all = Server::start(&c, &["--mcp", "--all-mcp"]);
    let count = || {
        call(&all, "uth_search", json!({}))["result"]["structuredContent"]["tools"]
            .as_array()
            .unwrap()
            .len()
    };
    assert_eq!(count(), 2);
    c.register_as("extra");
    assert_eq!(count(), 4);
    assert_eq!(
        summary(&all),
        json!({"total":4,"servers":{"demo":2,"extra":2}})
    );
    let filtered = call(&all, "uth_search", json!({"query":"extra.echo"}));
    assert_eq!(
        filtered["result"]["structuredContent"]["summary"],
        json!({"total":1,"servers":{"extra":1}})
    );
    c.call(&["mcp", "remove", "demo"]);
    assert_eq!(summary(&s), json!({"total":0,"servers":{}}));
    assert_eq!(count(), 2);
    assert_eq!(
        call(&s, "uth_search", json!({}))["result"]["structuredContent"]["tools"],
        json!([])
    );
}

#[test]
fn mcp_client_round_trip() {
    use rmcp::{
        ServiceExt,
        model::CallToolRequestParams,
        transport::{
            StreamableHttpClientTransport,
            streamable_http_client::StreamableHttpClientTransportConfig,
        },
    };
    let c = Case::new("mcp-client");
    c.register();
    let s = Server::start(&c, &["--mcp", "--all-mcp"]);
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(async {
            let config =
                StreamableHttpClientTransportConfig::with_uri(format!("http://{}/mcp", s.1))
                    .auth_header(TOKEN);
            let transport =
                StreamableHttpClientTransport::with_client(reqwest::Client::new(), config);
            let client = ().serve(transport).await.unwrap();
            let tools = client.list_all_tools().await.unwrap();
            assert_eq!(tools.len(), 3);
            let args = serde_json::from_value(
                serde_json::json!({"id":"demo.echo","input":{"text":"remote"}}),
            )
            .unwrap();
            let result = client
                .call_tool(CallToolRequestParams::new("uth_call").with_arguments(args))
                .await
                .unwrap();
            assert_eq!(
                serde_json::to_value(result).unwrap()["content"][0]["text"],
                "remote"
            );
            client.cancel().await.unwrap();
        });
}

#[test]
fn rest_loopback() {
    let c = Case::new("rest");
    c.skill("skills", "website performance");
    c.call(&["index", "skills"]);
    c.register();
    let body = r#"{"id":"demo.echo","input":{"text":"merhaba"}}"#;
    let s = Server::start(&c, &[]);
    s.request("/v1/capabilities", "incorrect", "", 401);
    s.request(
        "/v1/capabilities",
        &format!("{TOKEN}\r\nOrigin: https://example.org"),
        "",
        403,
    );
    assert_eq!(
        s.request("/v1/search?q=web-perf%7Cspeed", TOKEN, "", 200)[0]["id"],
        "web-perf"
    );
    s.request("/v1/search?q=a&limit=0", TOKEN, "", 400);
    s.request("/v1/search?q=echo&kind=skill&server=demo", TOKEN, "", 400);
    assert_eq!(
        s.request("/v1/search?q=echo&server=demo", TOKEN, "", 200)[0]["id"],
        "demo.echo"
    );
    assert_eq!(
        s.request("/v1/capabilities?kind=skill", TOKEN, "", 200)
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(
        s.request("/v1/skills/web-perf/content", TOKEN, "", 200)["content"]
            .as_str()
            .unwrap()
            .contains("secretword")
    );
    assert!(
        s.request("/v1/capabilities/demo.echo", TOKEN, "", 200)
            .get("location")
            .is_none()
    );
    s.request("/v1/memory", TOKEN, "", 404);
    s.request("/v1/actions/run", TOKEN, body, 403);
    let a = Server::start(&c, &["--allow", "demo.echo"]);
    a.request(
        "/v1/actions/run",
        TOKEN,
        &body.replace("demo.echo", "demo.other"),
        403,
    );
    assert_eq!(
        a.request("/v1/actions/run", TOKEN, body, 200)["content"][0]["text"],
        "merhaba"
    );
}

#[test]
fn project_knowledge() {
    let c = Case::new("docs");
    fs::create_dir_all(c.0.join("one/wiki")).unwrap();
    fs::create_dir_all(c.0.join("two")).unwrap();
    let doc = c.0.join("one/wiki/guide.md");
    fs::write(
        &doc,
        format!("# Title\n{}\nneedle result\n", "x\n".repeat(22)),
    )
    .unwrap();
    let call = |args: &[&str]| c.call(&[&["docs", "--folder", "one"][..], args].concat());
    assert_eq!(call(&["index", "one/wiki"])["files"], 1);
    let hit = c.call(&["docs", "--folder", "one/wiki", "search", "missing|needle"]);
    assert_eq!(hit[0]["line"], 25);
    assert!(
        hit[0]["excerpt"]
            .as_str()
            .unwrap()
            .contains("needle result")
    );
    assert!(
        !c.cmd()
            .args(["docs", "--folder", "two", "search", "needle"])
            .output()
            .unwrap()
            .status
            .success()
    );
    fs::write(&doc, "# next\n```\nunclosed code\n").unwrap();
    assert!(
        !c.cmd()
            .args(["docs", "--folder", "one", "search", "needle"])
            .output()
            .unwrap()
            .status
            .success()
    );
    call(&["refresh"]);
    assert_eq!(call(&["search", "needle"]), serde_json::json!([]));
    assert_eq!(call(&["search", "unclosed"])[0]["line"], 3);
    call(&["remove"]);
    assert!(doc.exists());
}

fn piped(c: &Case, args: &[&str], input: &[u8]) -> Value {
    let mut p = c
        .cmd()
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    p.stdin.take().unwrap().write_all(input).unwrap();
    let o = p.wait_with_output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    serde_json::from_slice(&o.stdout).unwrap()
}
#[test]
fn output_roundtrip() {
    let c = Case::new("outputs");
    let sample = format!("{}failure_middle{}", "a".repeat(32765), "b".repeat(67000));
    let data = piped(&c, &["output", "capture"], sample.as_bytes());
    assert_eq!(data["bytes"], sample.len());
    let id = data["output_id"].as_str().unwrap();
    assert!(!data.to_string().contains("failure_middle"));
    assert_eq!(
        c.call(&["output", "search", id, "MISSING|Failure_middle"])[0]["offset"],
        32765
    );
    assert_eq!(c.call(&["output", "read", id])["next"], 16384);
    assert_eq!(
        c.cmd()
            .args(["--full", "output", "read", id])
            .output()
            .unwrap()
            .stdout,
        sample.as_bytes()
    );
    c.call(&["output", "forget", id]);
    assert!(
        !c.cmd()
            .args(["output", "read", id])
            .output()
            .unwrap()
            .status
            .success()
    );
    let large = piped(&c, &["exec"], b"return 'z'.repeat(20000)");
    assert!(large["output_id"].is_string());
    let f = fs::OpenOptions::new()
        .write(true)
        .open(
            c.0.join(".uth/outputs")
                .join(large["output_id"].as_str().unwrap()),
        )
        .unwrap();
    f.set_modified(std::time::SystemTime::UNIX_EPOCH).unwrap();
    drop(f);
    assert!(
        !c.cmd()
            .args(["output", "read", large["output_id"].as_str().unwrap()])
            .output()
            .unwrap()
            .status
            .success()
    );
    assert_eq!(piped(&c, &["output", "capture"], b"short"), "short");
}
#[test]
fn output_failure_code() {
    let c = Case::new("exit");
    c.call(&["add", "shell", &node_path(), "test"]);
    let r = c
        .cmd()
        .args([
            "run",
            "shell",
            "--",
            "-e",
            "process.stderr.write('failed'); process.exitCode=17",
        ])
        .output()
        .unwrap();
    assert_eq!(r.status.code(), Some(17));
    assert_eq!(r.stderr, b"failed");
}

#[test]
fn weak_matches_do_not_invent_a_specialist() {
    let c = Case::new("irrelevant");
    c.skill("skills", "Query the user's browser profile.");
    c.call(&["index", "skills"]);
    assert_eq!(
        c.call(&["search", "sqlite query report aggregation"]),
        serde_json::json!([])
    );
    assert_eq!(
        c.call(&["search", "query browser profile information"])[0]["id"],
        "web-perf"
    );
    assert_eq!(c.call(&["search", "query"])[0]["id"], "web-perf");
    c.call(&[
        "add",
        "invoice-check",
        &node_path(),
        "Validate invoice totals",
    ]);
    for query in [
        "local version check code",
        "local version chekc code",
        "control code|version control|check code",
        "check check",
    ] {
        assert_eq!(c.call(&["search", query]), serde_json::json!([]));
    }
    for query in [
        "check",
        "chekc",
        "show local invoice data",
        "show local invoice check",
        "find invoice totals here",
    ] {
        assert_eq!(c.call(&["search", query])[0]["id"], "invoice-check");
    }
}

#[test]
#[ignore = "Creates temporary system credential entries"]
fn vault_scope_and_masking() {
    let c = Case::new("vault");
    fs::create_dir_all(c.0.join("sub/nested")).unwrap();
    let set = |scope: &[&str], value: &str| {
        let mut child = c
            .cmd()
            .arg("vault")
            .args(scope)
            .args(["set", "UTH_TEST_TOKEN", "--stdin"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(value.as_bytes())
            .unwrap();
        let o = child.wait_with_output().unwrap();
        assert!(o.status.success());
        assert!(!String::from_utf8_lossy(&o.stdout).contains(value));
    };
    set(&["--global"], "global-test");
    set(&[], "root-test");
    set(&["--folder", "sub"], "sub-test");
    let run = |value: &str| {
        let o = c
            .cmd()
            .current_dir(c.0.join("sub/nested"))
            .args([
                "vault",
                "run",
                "UTH_TEST_TOKEN",
                "--",
                "node",
                "-e",
                "const s=process.env.UTH_TEST_TOKEN; if(s!==process.argv[1])process.exit(7); process.stdout.write(s);process.stderr.write(s);process.exitCode=17",
                value,
            ])
            .output()
            .unwrap();
        assert_eq!(o.status.code(), Some(17));
        assert_eq!(o.stdout, b"[REDACTED]");
        assert_eq!(o.stderr, b"[REDACTED]");
    };
    run("sub-test");
    c.call(&["vault", "--folder", "sub", "forget", "UTH_TEST_TOKEN"]);
    run("root-test");
    c.call(&["vault", "forget", "UTH_TEST_TOKEN"]);
    run("global-test");
    c.call(&["vault", "--global", "forget", "UTH_TEST_TOKEN"]);
    assert!(
        !c.cmd()
            .args(["vault", "run", "UTH_TEST_TOKEN", "--", "node", "--version"])
            .output()
            .unwrap()
            .status
            .success()
    );
}

#[test]
fn doctor_detects_missing_sources() {
    let c = Case::new("doctor");
    c.skill("skills/check", "Inspect performance");
    c.call(&["index", "skills"]);
    assert_eq!(c.call(&["doctor"])["ok"], true);
    fs::remove_file(c.0.join("skills/check/SKILL.md")).unwrap();
    assert_eq!(
        c.call(&["doctor"])["missing"],
        serde_json::json!(["web-perf"])
    );
}

#[test]
fn repeated_matches_survive_a_crowded_shortlist() {
    let c = Case::new("votes");
    for (id, desc) in [
        ("primary", "first"),
        ("other", "secondary"),
        ("shared", "secondary third"),
    ] {
        let dir = c.0.join("skills").join(id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("SKILL.md"),
            format!("---\nname: {id}\ndescription: {desc}\n---"),
        )
        .unwrap();
    }
    c.call(&["index", "skills"]);
    assert_eq!(c.call(&["search", "secondary"])[0]["id"], "other");
    let result = c.call(&["search", "first|secondary|third", "--limit", "2"]);
    assert_eq!(result[0]["id"], "primary");
    assert_eq!(result[1]["id"], "shared");
}

#[test]
fn shared_session_is_local_to_the_working_directory() {
    let c = Case::new("sc");
    let node = node_path();
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/stdio.cjs");
    c.call(&[
        "mcp",
        "add",
        "--session",
        "fixture",
        &node,
        fixture.to_str().unwrap(),
        "duplicate",
    ]);
    let nested = c.0.join("nested");
    fs::create_dir(&nested).unwrap();
    let request = ["call", "fixture.echo", r#"{"text":"test-process"}"#];
    let check = |dir: &std::path::Path, args: &[&str], step: &'static str| {
        let mut cmd = c.cmd();
        cmd.current_dir(dir).args(args);
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(cmd.output());
        });
        let result = rx
            .recv_timeout(std::time::Duration::from_secs(20))
            .expect(step)
            .unwrap();
        assert!(
            result.status.success(),
            "{step}: {}",
            String::from_utf8_lossy(&result.stderr)
        );
        serde_json::from_slice::<Value>(&result.stdout).unwrap()
    };
    let first = check(&c.0, &request, "first call");
    assert_eq!(first, check(&c.0, &request, "reuse"));
    assert_ne!(first, check(&nested, &request, "different folder"));
    let stop = ["mcp", "stop", "fixture"];
    assert_eq!(check(&c.0, &stop, "stop")["stopped"], "fixture");
    assert_eq!(check(&nested, &stop, "stop nested")["stopped"], "fixture");
}

#[test]
fn remote_requires_https_and_a_local_vault_entry() {
    let c = Case::new("https");
    for url in [
        "http://example.org",
        "https://user@example.org",
        "https://example.org/?secret=value",
        "https://example.org/mcp",
    ] {
        let o = c
            .cmd()
            .args(["mcp", "add-http", "test", url, "--vault-key", "MISSING_KEY"])
            .output()
            .unwrap();
        assert!(!o.status.success());
        let msg = String::from_utf8_lossy(&o.stderr);
        assert!(!msg.contains("secret=value"));
        assert_eq!(
            msg.contains("No vault entry"),
            url == "https://example.org/mcp"
        );
    }
    assert_eq!(c.call(&["mcp", "list"]), serde_json::json!([]));
}

#[test]
fn compound_name_across_alternatives() {
    let c = Case::new("compound");
    c.skill("skills", "website speed");
    c.call(&["index", "skills"]);
    c.call(&["add", "open", env!("CARGO_BIN_EXE_uth"), "open web app"]);
    assert_eq!(
        c.call(&["search", "open web app|perf"])[0]["id"],
        "web-perf"
    );
    assert_eq!(
        c.call(&["search", "open web app|perf|open"])[0]["id"],
        "open"
    );
}

#[test]
fn failed_index_builds_preserve_the_resolved_scope() {
    let c = Case::new("index-rollback");
    fs::create_dir_all(c.0.join("app/wiki")).unwrap();
    fs::create_dir_all(c.0.join("manual")).unwrap();
    fs::write(c.0.join("manual/page.md"), "parent").unwrap();
    fs::write(c.0.join("app/wiki/page.md"), "local").unwrap();
    let bad = c.0.join("app/wiki/z.md");
    let parent = c.call(&["docs", "index", "manual"]);
    let index = ["docs", "--folder", "app", "index", "app/wiki"];
    let info = || c.call(&["docs", "--folder", "app", "info"]);
    let fails = |args: &[&str]| {
        let output = c.cmd().args(args).output().unwrap();
        assert!(!output.status.success());
        assert!(String::from_utf8_lossy(&output.stderr).contains("z.md"));
    };
    fs::write(&bad, [0xff]).unwrap();
    fails(&index);
    assert_eq!(info()["scope"], parent["scope"]);
    fs::remove_file(&bad).unwrap();
    let local = c.call(&index);
    fs::write(&bad, [0xff]).unwrap();
    fails(&["docs", "--folder", "app", "refresh"]);
    assert_eq!(info()["scope"], local["scope"]);
    let hits = c.call(&["docs", "--folder", "app", "search", "local"]);
    assert_eq!(hits[0]["excerpt"], "local");
    assert_eq!(
        c.call(&["docs", "--folder", "app", "check"])["clean"],
        false
    );
}

#[test]
fn docs_keep_ranked_excerpts_inside_their_passages() {
    let c = Case::new("passage-boundaries");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    let policy = wiki.join("policy.md");
    fs::write(
        &policy,
        format!(
            "# Quota\n{}\n   \nApproved limit 5\n# Proposal\nQuota limit 9\n",
            "x".repeat(2800)
        ),
    )
    .unwrap();
    fs::write(wiki.join("other.md"), "Quota limit\n# Other\nUnrelated").unwrap();
    c.call(&["docs", "index", "wiki"]);
    let hits = c.call(&["docs", "search", "quota", "--limit", "4"]);
    let rows = hits.as_array().unwrap();
    assert_eq!(rows.len(), 4);
    let ranked: Vec<_> = rows
        .iter()
        .map(|r| {
            let file = std::path::Path::new(r["file"].as_str().unwrap());
            (
                file.file_name().unwrap().to_str().unwrap(),
                r["line"].as_u64().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        ranked,
        [
            ("policy.md", 1),
            ("policy.md", 4),
            ("other.md", 1),
            ("policy.md", 6)
        ]
    );
    assert_eq!(rows[1]["excerpt"], "Approved limit 5");
    assert_eq!(rows[2]["excerpt"], "Quota limit");
    assert_eq!(rows[3]["excerpt"], "Quota limit 9");
    let first = c.call(&["docs", "search", "quota", "--limit", "1"]);
    assert_eq!(first[0], rows[0]);
    fs::write(&policy, "Quota changed").unwrap();
    let changed = c
        .cmd()
        .args(["docs", "search", "quota", "--limit", "4"])
        .output()
        .unwrap();
    assert!(!changed.status.success());
    assert!(String::from_utf8_lossy(&changed.stderr).contains("Source changed"));
}

#[test]
fn docs_keep_same_section_context_across_chunk_boundaries() {
    let c = Case::new("section-continuation");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    fs::write(
        wiki.join("policy.md"),
        format!(
            "{}\nApproved quota:\n22 per account.\n# Future\nProposed limit 26.",
            "x".repeat(2798)
        ),
    )
    .unwrap();
    c.call(&["docs", "index", "wiki"]);
    let hits = c.call(&["docs", "search", "quota"]);
    assert_eq!(hits[0]["line"], 2);
    assert_eq!(hits[0]["excerpt"], "Approved quota:\n22 per account.");
}

#[test]
fn docs_respect_fenced_comments_and_title_only_matches() {
    let c = Case::new("title-and-fence");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    fs::write(
        wiki.join("sample.md"),
        format!(
            "{}\n```\nneedle\n# comment\nvalue\n```\n# Outside\nOther",
            "x".repeat(2794)
        ),
    )
    .unwrap();
    fs::write(
        wiki.join("policy.md"),
        format!(
            "# Allowance\n{}\nBounded rule {}\nAllowance details",
            "x".repeat(2800),
            "y".repeat(2800)
        ),
    )
    .unwrap();
    c.call(&["docs", "index", "wiki"]);
    let sample = c.call(&["docs", "search", "needle"]);
    assert_eq!(sample[0]["excerpt"], "needle\n# comment\nvalue\n```");
    let hits = c.call(&["docs", "search", "allowance"]);
    let continuation = hits
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["line"] == 3)
        .unwrap();
    assert!(
        continuation["excerpt"]
            .as_str()
            .unwrap()
            .starts_with("Bounded rule")
    );
}

#[test]
fn docs_find_decisions_by_exact_id_before_citations_in_a_shared_index() {
    let c = Case::new("decision-by-id");
    for dir in ["atlas/.git", "delta/.git", "delta/src"] {
        fs::create_dir_all(c.0.join(dir)).unwrap();
    }
    for (name, text) in [
        ("atlas/ADR-038.md", "Status: Accepted\nAtlas policy"),
        (
            "delta/ADR-038-retention.mdx",
            "Status: Accepted\nDelta policy\n## Other\nUnrelated policy",
        ),
        ("delta/ADR-0380.md", "Unrelated"),
        (
            "delta/ADR-049.md",
            "Status: Proposed\nAmends: [rule](ADR-038-retention.mdx)",
        ),
        ("delta/ADR-052.md", "# ADR-052\nStatus: Accepted"),
    ] {
        fs::write(c.0.join(name), text).unwrap();
    }
    c.call(&["docs", "index", "atlas", "delta"]);
    let find = |query: &str, limit: &str| {
        c.call(&[
            "docs",
            "--folder",
            "delta/src",
            "search",
            query,
            "--limit",
            limit,
        ])
    };
    let rows = find("adr-038", "10");
    assert_eq!(rows.as_array().unwrap().len(), 3);
    assert!(
        rows[0]["excerpt"]
            .as_str()
            .unwrap()
            .contains("Delta policy")
    );
    assert!(
        !rows[0]["excerpt"]
            .as_str()
            .unwrap()
            .contains("Unrelated policy")
    );
    assert_eq!(rows[0]["indexed_notices"], 1);
    assert_eq!(rows[0]["decision_status"], "Accepted");
    assert!(rows[0].get("shared_scope").is_none());
    assert!(rows[1].get("shared_scope").is_some());
    assert_eq!(rows[2]["decision_status"], "Proposed");
    assert_eq!(find("ADR-038", "1")[0], rows[0]);
    assert_eq!(find("ADR-052", "3").as_array().unwrap().len(), 1);
    assert_eq!(find("ADR-049", "1")[0]["decision_status"], "Proposed");
    assert_eq!(find("ADR-038|missing", "3").as_array().unwrap().len(), 1);
    fs::write(c.0.join("delta/ADR-038-retention.mdx"), "Changed").unwrap();
    let stale = c
        .cmd()
        .args([
            "docs",
            "--folder",
            "delta/src",
            "search",
            "ADR-038",
            "--limit",
            "1",
        ])
        .output()
        .unwrap();
    assert!(!stale.status.success());
    assert!(String::from_utf8_lossy(&stale.stderr).contains("Source changed"));
}

#[test]
fn docs_mark_only_cross_checkout_hits_under_one_index() {
    let c = Case::new("checkout-scope");
    for dir in ["app/.git", "app/src", "app/wiki", "manual/.git"] {
        fs::create_dir_all(c.0.join(dir)).unwrap();
    }
    fs::write(
        c.0.join("app/wiki/local.md"),
        "quota [rule](../../manual/rule.md)",
    )
    .unwrap();
    fs::write(c.0.join("manual/rule.md"), "quota").unwrap();
    let scope = c.call(&["docs", "index", "app/wiki", "manual"])["scope"].clone();
    let overview = c.call(&["docs", "--folder", "app/src", "overview"]);
    assert!(overview[0]["file"].as_str().unwrap().ends_with("local.md"));
    assert!(overview[0].get("shared_scope").is_none());
    assert_eq!(overview[1]["shared_scope"], scope);
    let hits = c.call(&["docs", "--folder", "app/src", "search", "quota"]);
    assert_eq!(hits.as_array().unwrap().len(), 2);
    for hit in hits.as_array().unwrap() {
        if hit["file"].as_str().unwrap().ends_with("rule.md") {
            assert_eq!(hit["shared_scope"], scope);
        } else {
            assert!(hit.get("shared_scope").is_none());
        }
    }
    let related = c.call(&[
        "docs",
        "--folder",
        "app/src",
        "related",
        "app/wiki/local.md",
        "--review",
    ]);
    assert_eq!(related[0]["shared_scope"], scope);
    let local = c.call(&["docs", "--folder", "manual", "related", "app/wiki/local.md"]);
    assert_eq!(local[0]["direction"], "out");
    assert!(local[0].get("shared_scope").is_none());
}

#[test]
fn docs_follow_linked_worktrees_with_local_precedence() {
    let c = Case::new("linked");
    let meta = c.0.join("main/repo/.git/worktrees/topic");
    fs::create_dir_all(&meta).unwrap();
    for folder in ["main", "main/repo", "topic"] {
        let wiki = c.0.join(folder).join("wiki");
        fs::create_dir_all(&wiki).unwrap();
        fs::write(wiki.join("guide.md"), folder).unwrap();
    }
    let marker = c.0.join("topic/.git");
    fs::write(&marker, "gitdir: ../main/repo/.git/worktrees/topic\n").unwrap();
    fs::write(meta.join("commondir"), "../..\n").unwrap();
    let index = |dir: &str| c.call(&["docs", "--folder", dir, "index", &format!("{dir}/wiki")]);
    let info = || c.call(&["docs", "--folder", "topic/wiki", "info"]);
    let main = index("main");
    assert!(
        !c.cmd()
            .args(["docs", "--folder", "topic", "info"])
            .output()
            .unwrap()
            .status
            .success()
    );
    fs::write(meta.join("gitdir"), marker.to_str().unwrap()).unwrap();
    assert_eq!(info()["scope"], main["scope"]);
    assert_eq!(
        c.call(&["docs", "--folder", "topic", "search", "main"])[0]["shared_scope"],
        main["scope"]
    );
    // A worktree can inherit an index that also contains its own documents.
    c.call(&["docs", "--folder", "main", "remove"]);
    fs::write(c.0.join("topic/wiki/link.md"), "[guide](guide.md)").unwrap();
    let shared = c.call(&["docs", "index", "main/wiki", "topic/wiki"]);
    let search = || c.call(&["docs", "--folder", "topic", "search", "topic"]);
    let related = || c.call(&["docs", "--folder", "topic", "related", "topic/wiki/link.md"]);
    assert_eq!(search()[0]["shared_scope"], shared["scope"]);
    assert_eq!(related()[0]["shared_scope"], shared["scope"]);
    let repo = index("main/repo");
    assert_eq!(info()["scope"], repo["scope"]);
    let local = index("topic");
    assert_eq!(info()["scope"], local["scope"]);
    for hits in [search(), related()] {
        assert_eq!(hits.as_array().unwrap().len(), 1);
        assert!(hits[0].get("shared_scope").is_none());
    }
}

#[test]
fn docs_decisions_links_and_drift() {
    let c = Case::new("links");
    let root = c.0.join("wiki");
    fs::create_dir_all(root.join("decisions")).unwrap();
    fs::write(
        root.join("decisions/ADR-008-a.md"),
        "# ADR-008\n- Status: Superseded by ADR-009\nclone-job",
    )
    .unwrap();
    fs::write(
        root.join("decisions/ADR-009-b.md"),
        "# ADR-009\n- Status: Accepted\n",
    )
    .unwrap();
    fs::write(
        root.join("guide.md"),
        "[clone](decisions/ADR-008-a.md#job)\n`wiki/decisions/ADR-008-a.md`\n",
    )
    .unwrap();
    fs::write(
        root.join("ignored.md"),
        "`other/ADR-008-b.md`\n```\nADR-008\n```\n",
    )
    .unwrap();
    c.call(&["docs", "index", "wiki"]);
    let matches = c.call(&["docs", "search", "clone-job"]);
    assert_eq!(matches[0]["decision_status"], "Superseded by ADR-009");
    let edges = c.call(&["docs", "related", "wiki/decisions/ADR-008-a.md"]);
    assert_eq!(edges.as_array().unwrap().len(), 2);
    assert!(
        edges
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["direction"] == "out" && e["decision_status"] == "Accepted")
    );
    fs::write(root.join("guide.md"), "changed").unwrap();
    fs::write(root.join("extra.md"), "new").unwrap();
    fs::remove_file(root.join("ignored.md")).unwrap();
    let drift = c.call(&["docs", "check"]);
    for key in ["added", "changed", "missing"] {
        assert_eq!(drift[key].as_array().unwrap().len(), 1);
    }
    assert!(
        !c.cmd()
            .args(["docs", "related", "wiki/decisions/ADR-008-a.md"])
            .output()
            .unwrap()
            .status
            .success()
    );
    c.call(&["docs", "refresh"]);
    assert_eq!(c.call(&["docs", "check"])["clean"], true);
}

#[test]
fn decision_notices_are_scoped_cited_and_checked_for_drift() {
    let c = Case::new("decision-notices");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    for (name, body) in [
        ("ADR-001.md", "Status: Accepted\noriginal-policy\nADR-002"),
        ("ADR-002.md", "Status: Accepted\nSee ADR-001"),
        (
            "ADR-003.md",
            "See ADR-001\n- Status: Proposed\n- Supersedes: [first](ADR-001.md)",
        ),
        (
            "ADR-004.md",
            "**Status:** Accepted. Amends ADR-001 item 2. Item 3 amended by ADR-002.",
        ),
        (
            "ADR-005.md",
            "Status: Accepted\n```\nSupersedes: ADR-001\n```",
        ),
        ("notes.md", "Supersedes: ADR-001"),
    ] {
        fs::write(wiki.join(name), body).unwrap();
    }
    c.call(&["docs", "index", "wiki"]);
    let search = ["docs", "search", "original-policy"];
    let hits = c.call(&search);
    assert_eq!(hits[0]["decision_status"], "Accepted");
    assert_eq!(hits[0]["indexed_notices"], 2);
    let normal = c.call(&["docs", "related", "wiki/ADR-001.md", "--limit", "1"]);
    assert_eq!(normal[0]["direction"], "out");
    assert!(normal[0].get("relation").is_none());
    let related = ["docs", "related", "wiki/ADR-001.md", "--review"];
    let notices = c.call(&related);
    assert_eq!(notices[0]["source_line"], 3);
    assert_eq!(notices[0]["decision_status"], "Proposed");
    assert_eq!(notices[0]["relation"], "supersedes");
    assert_eq!(notices[1]["relation"], "amends");
    assert!(notices[1]["text"].as_str().unwrap().contains("item 2"));
    let first = c.call(&[
        "docs",
        "related",
        "wiki/ADR-001.md",
        "--review",
        "--limit",
        "1",
    ]);
    assert_eq!(first[0]["direction"], "in");
    assert_eq!(first[0]["source_line"], 3);
    assert!(first[0]["file"].as_str().unwrap().ends_with("ADR-003.md"));
    fs::write(wiki.join("ADR-003.md"), "Status: Withdrawn").unwrap();
    let fail = c.cmd().args(related).output().unwrap();
    assert!(!fail.status.success());
    assert!(String::from_utf8_lossy(&fail.stderr).contains("refresh"));
    c.call(&["docs", "refresh"]);
    assert_eq!(c.call(&search)[0]["indexed_notices"], 1);
}

#[test]
fn decision_notices_follow_explicit_clauses_without_spreading_to_neighbors() {
    let c = Case::new("decision-clauses");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    for id in ["001", "002", "003"] {
        fs::write(wiki.join(format!("ADR-{id}.md")), "Status: Accepted").unwrap();
    }
    let body = format!(
        "Status: Accepted\n{}This supersedes [first](ADR-001.md) and\n[second](ADR-002.md). [third](ADR-003.md) still applies.",
        "\n".repeat(22)
    );
    fs::write(wiki.join("ADR-004.md"), body).unwrap();
    fs::write(
        wiki.join("ADR-005.md"),
        "Status: Accepted\nThis supersedes ADR-001's mobile half. ADR-003 remains.",
    )
    .unwrap();
    fs::write(
        wiki.join("ADR-006.md"),
        "- **Supersedes:** [first](ADR-001.md), and the tenant half of\n  [second](ADR-002.md)",
    )
    .unwrap();
    fs::write(wiki.join("ADR-007.md"), "This refines, not supersedes, ADR-003.\n~~~md\nThis supersedes ADR-003.\n~~~\nThis supersedes ADR-001 and not ADR-003.").unwrap();
    c.call(&["docs", "index", "wiki"]);
    let review = |file: &str| {
        c.call(&["docs", "related", file, "--review", "--limit", "20"])
            .as_array()
            .unwrap()
            .iter()
            .filter(|row| row.get("relation").is_some())
            .cloned()
            .collect::<Vec<_>>()
    };
    assert_eq!(review("wiki/ADR-001.md").len(), 4);
    let second = review("wiki/ADR-002.md");
    assert_eq!(second.len(), 2);
    assert!(
        second
            .iter()
            .all(|row| row["text"].as_str().unwrap().contains("ADR-002.md"))
    );
    assert!(second.iter().any(|row| row["source_line"] == 24));
    assert!(review("wiki/ADR-003.md").is_empty());
}

#[test]
fn decision_notices_bind_only_to_direct_targets() {
    let c = Case::new("direct-targets");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    for id in ["001", "002", "003"] {
        fs::write(wiki.join(format!("ADR-{id}.md")), format!("policy{id}")).unwrap();
    }
    let mut n = 10;
    for verb in ["amends", "supersedes"] {
        for prefix in ["", "ADR-001 and "] {
            for target in [
                "[draft][1]",
                "[draft]",
                "[direct](ADR-002.md)",
                "[policy [EU]](ADR-002.md)",
                "ADR-002",
            ] {
                n += 1;
                fs::write(
                    wiki.join(format!("ADR-{n}.md")),
                    format!("This {verb} {prefix}{target}; [other](ADR-003.md) remains."),
                )
                .unwrap();
            }
        }
    }
    c.call(&["docs", "index", "wiki"]);
    for (id, expected) in [("003", 0), ("001", 10), ("002", 12)] {
        let hits = c.call(&["docs", "search", &format!("policy{id}")]);
        assert_eq!(hits.as_array().unwrap().len(), 1);
        let edges = c.call(&[
            "docs",
            "related",
            &format!("wiki/ADR-{id}.md"),
            "--review",
            "--limit",
            "20",
        ]);
        let rows = edges.as_array().unwrap();
        assert_eq!(rows.len(), if expected == 0 { 20 } else { expected });
        if expected == 0 {
            assert!(hits[0].get("indexed_notices").is_none());
        } else {
            assert_eq!(hits[0]["indexed_notices"], expected);
        }
        for row in rows {
            if expected == 0 {
                assert!(row.get("relation").is_none());
            } else {
                let verb = row["relation"].as_str().unwrap();
                assert!(matches!(verb, "amends" | "supersedes"));
                assert!(
                    row["text"]
                        .as_str()
                        .unwrap()
                        .starts_with(&format!("This {verb} "))
                );
            }
        }
    }
}

#[test]
fn decision_headers_end_on_line_twenty_but_explicit_sentences_remain_valid() {
    let c = Case::new("decision-header");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    fs::write(wiki.join("ADR-001.md"), "quota").unwrap();
    fs::write(
        wiki.join("ADR-002.md"),
        format!(
            "{}Status: Accepted. Amends ADR-001\nSupersedes: ADR-001\nThis amends ADR-001.",
            "\n".repeat(19)
        ),
    )
    .unwrap();
    fs::write(
        wiki.join("ADR-003.md"),
        format!("{}Status: Proposed. Supersedes ADR-001", "\n".repeat(20)),
    )
    .unwrap();
    c.call(&["docs", "index", "wiki"]);
    let rows = c.call(&["docs", "related", "wiki/ADR-001.md", "--review"]);
    assert_eq!(rows[0]["source_line"], 20);
    assert_eq!(rows[0]["decision_status"], "Accepted. Amends ADR-001");
    assert_eq!(rows[0]["additional_declarations"], 1);
    assert_eq!(rows[0]["next_source_line"], 22);
    assert_eq!(rows.as_array().unwrap().len(), 2);
    assert!(rows[1].get("relation").is_none());
    assert!(rows[1]["decision_status"].is_null());
}

#[test]
fn decision_notice_targets_survive_horizontal_spacing() {
    let c = Case::new("decision-spacing");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    for id in ["001", "002", "003"] {
        fs::write(wiki.join(format!("ADR-{id}.md")), format!("policy{id}")).unwrap();
    }
    for (i, gap) in [" ", "\t", "  ", " \t "].into_iter().enumerate() {
        let body = format!(
            "Amends:{gap}ADR-001{gap}and{gap}ADR-002{gap}item 2. ADR-003 remains.\n\
             This supersedes ADR-003-extra.\nThis amends ADR-003_file.md"
        );
        fs::write(wiki.join(format!("ADR-1{i}.md")), body).unwrap();
    }
    for (i, verb) in ["amends", "supersedes"].into_iter().enumerate() {
        fs::write(
            wiki.join(format!("ADR-2{i}.md")),
            format!(
                "This {verb}\tADR-001 and\tADR-002.\nThis {verb}ADR-003.\nThis {verb} ADR-003?"
            ),
        )
        .unwrap();
    }
    c.call(&["docs", "index", "wiki"]);
    for id in ["001", "002"] {
        let hits = c.call(&["docs", "search", &format!("policy{id}")]);
        assert_eq!(hits[0]["indexed_notices"], 6);
    }
    let other = c.call(&["docs", "search", "policy003"]);
    assert!(other[0].get("indexed_notices").is_none());
}

#[test]
fn decision_notices_resume_after_matching_or_longer_fences() {
    let c = Case::new("decision-fences");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    fs::write(wiki.join("ADR-001.md"), "Status: Accepted").unwrap();
    fs::write(
        wiki.join("ADR-002.md"),
        "~~~~md\n~~~\n````\nAmends: ADR-001\n~~~~~\nThis supersedes ADR-001.",
    )
    .unwrap();
    c.call(&["docs", "index", "wiki"]);
    let edges = c.call(&["docs", "related", "wiki/ADR-001.md", "--review"]);
    assert_eq!(edges[0]["relation"], "supersedes");
    assert_eq!(edges[0]["source_line"], 6);
}

#[test]
fn review_requires_an_index_that_distinguishes_source_lines() {
    let c = Case::new("decision-schema");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    fs::write(wiki.join("ADR-001.md"), "quota").unwrap();
    c.call(&["docs", "index", "wiki"]);
    let file = fs::read_dir(c.0.join(".uth/docs"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    rusqlite::Connection::open(file).unwrap().execute_batch(
        "DROP TABLE notices;
         CREATE TABLE notices(dst TEXT, src TEXT, line INTEGER, relation TEXT, PRIMARY KEY(dst,src));"
    ).unwrap();
    let search = ["docs", "search", "quota"];
    assert!(
        c.call(&search)[0]["decision_review"]
            .as_str()
            .unwrap()
            .contains("refresh")
    );
    let review = ["docs", "related", "wiki/ADR-001.md", "--review"];
    let fail = c.cmd().args(review).output().unwrap();
    assert!(!fail.status.success());
    assert!(String::from_utf8_lossy(&fail.stderr).contains("refresh"));
    c.call(&["docs", "refresh"]);
    assert!(c.call(&search)[0].get("decision_review").is_none());
    assert_eq!(c.call(&review), serde_json::json!([]));
}

#[test]
fn review_preserves_multiple_clauses_without_displacing_other_sources() {
    let c = Case::new("decision-multiple");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    fs::write(wiki.join("ADR-001.md"), "quota").unwrap();
    let source = wiki.join("ADR-002.md");
    fs::write(
        &source,
        "See ADR-001\nAmends: ADR-001 item 2\n~~~\nSupersedes: ADR-001\n~~~\nThis supersedes [rule](ADR-001.md) item 3.\nThis amends ADR-001 item 4.",
    ).unwrap();
    fs::write(wiki.join("ADR-003.md"), "Amends: ADR-001 item 5").unwrap();
    c.call(&["docs", "index", "wiki"]);
    let review = [
        "docs",
        "related",
        "wiki/ADR-001.md",
        "--review",
        "--limit",
        "2",
    ];
    let rows = c.call(&review);
    assert_eq!(rows.as_array().unwrap().len(), 2);
    assert_eq!(rows[0]["source_line"], 2);
    assert_eq!(rows[0]["relation"], "amends");
    assert_eq!(rows[0]["additional_declarations"], 2);
    assert_eq!(rows[0]["next_source_line"], 6);
    assert!(rows[1]["file"].as_str().unwrap().ends_with("ADR-003.md"));
    assert!(rows[1].get("additional_declarations").is_none());
    assert_eq!(
        c.call(&["docs", "search", "quota"])[0]["indexed_notices"],
        2
    );
    let normal = c.call(&["docs", "related", "wiki/ADR-001.md"]);
    assert!(normal[0].get("additional_declarations").is_none());
    fs::write(source, "Amends: ADR-001 item 2").unwrap();
    assert!(!c.cmd().args(review).output().unwrap().status.success());
    c.call(&["docs", "refresh"]);
    let refreshed = c.call(&review);
    assert!(refreshed[0].get("additional_declarations").is_none());
    assert!(refreshed[0].get("next_source_line").is_none());
}

#[test]
fn decision_links_cannot_amend_a_root_alias_in_place_of_a_missing_file() {
    let c = Case::new("notice-alias");
    for dir in ["a", "b"] {
        fs::create_dir_all(c.0.join(dir).join(".git")).unwrap();
    }
    fs::write(c.0.join("b/ADR-038.md"), "retention").unwrap();
    for (id, declaration) in [
        (100, "Amends: [missing](ADR-038.md)"),
        (101, "Supersedes: [explicit](../b/ADR-038.md#policy)"),
        (102, "Amends: ADR-038"),
        (103, "Supersedes: [root alias](b/ADR-038.md)"),
        (104, "Amends: [label](ADR-038)"),
        (
            105,
            "Amends: [missing](ADR-038.md) and\n[direct](../b/ADR-038.md)",
        ),
    ] {
        fs::write(c.0.join(format!("a/ADR-{id}.md")), declaration).unwrap();
    }
    for roots in [&["a", "b"][..], &["."][..]] {
        c.call(&[&["docs", "index"][..], roots].concat());
        let hits = c.call(&["docs", "search", "retention"]);
        assert_eq!(hits[0]["indexed_notices"], 3);
        let edges = c.call(&[
            "docs",
            "related",
            "b/ADR-038.md",
            "--review",
            "--limit",
            "20",
        ]);
        let rows = edges.as_array().unwrap();
        let edge = |id| {
            rows.iter()
                .find(|r| {
                    r["file"]
                        .as_str()
                        .unwrap()
                        .ends_with(&format!("ADR-{id}.md"))
                })
                .unwrap()
        };
        assert_eq!(edge(101)["relation"], "supersedes");
        assert_eq!(edge(102)["relation"], "amends");
        assert_eq!(edge(105)["relation"], "amends");
        for id in [100, 103, 104] {
            assert!(edge(id).get("relation").is_none());
        }
    }
}

#[test]
fn decision_notices_do_not_guess_ambiguous_ids_or_hide_overflow() {
    let c = Case::new("decision-scope");
    let wiki = c.0.join("wiki");
    fs::create_dir_all(wiki.join("other")).unwrap();
    fs::write(
        wiki.join("ADR-001.md"),
        "# scopeprobe\nfirst\n# scopeprobe\nsecond",
    )
    .unwrap();
    fs::write(wiki.join("other/ADR-001.md"), "elsewhereprobe").unwrap();
    fs::write(wiki.join("ADR-002.md"), "Amends ADR-001").unwrap();
    for n in 3..=6 {
        fs::write(
            wiki.join(format!("ADR-00{n}.md")),
            "Amends: [spec](ADR-001.md)",
        )
        .unwrap();
    }
    c.call(&["docs", "index", "wiki"]);
    let hits = c.call(&["docs", "search", "scopeprobe"]);
    assert_eq!(hits.as_array().unwrap().len(), 2);
    for hit in hits.as_array().unwrap() {
        assert_eq!(hit["indexed_notices"], 4);
    }
    let notices = c.call(&[
        "docs",
        "related",
        "wiki/ADR-001.md",
        "--review",
        "--limit",
        "2",
    ]);
    assert_eq!(notices.as_array().unwrap().len(), 2);
    assert!(notices[0]["file"].as_str().unwrap().ends_with("ADR-003.md"));
    assert!(notices[0]["decision_status"].is_null());
    let other = c.call(&["docs", "search", "elsewhereprobe"]);
    assert!(other[0].get("indexed_notices").is_none());
}

#[test]
fn drift_identifies_only_direct_unchanged_dependents_and_amendment_targets() {
    let c = Case::new("impact");
    let wiki = c.0.join("wiki");
    fs::create_dir(&wiki).unwrap();
    for (name, content) in [
        ("ADR-001.md", "Status: Accepted"),
        ("ADR-002.md", "Status: Proposed\nAmends: ADR-001"),
        ("guide.md", "[exception](ADR-002.md)"),
        ("other.md", "[guide](guide.md)"),
        ("gone.md", "[old](ADR-002.md)"),
    ] {
        fs::write(wiki.join(name), content).unwrap();
    }
    c.call(&["docs", "index", "wiki"]);
    fs::write(wiki.join("ADR-002.md"), "Status: Rejected").unwrap();
    fs::remove_file(wiki.join("gone.md")).unwrap();
    let check = || c.call(&["docs", "check"]);
    let drift = check();
    let edges = drift["review_candidates"].as_array().unwrap();
    assert_eq!(edges.len(), 2);
    assert!(
        edges
            .iter()
            .any(|e| e["review"].as_str().unwrap().ends_with("guide.md")
                && e["relation"] == "cites"
                && e["indexed_line"] == 1)
    );
    assert!(
        edges
            .iter()
            .any(|e| e["review"].as_str().unwrap().ends_with("ADR-001.md")
                && e["relation"] == "amends"
                && e["indexed_line"] == 2)
    );
    for edge in edges {
        assert!(edge["drift"].as_str().unwrap().ends_with("ADR-002.md"));
    }
    c.call(&["docs", "refresh"]);
    assert!(check().get("review_candidates").is_none());
    for i in 0..22 {
        fs::write(wiki.join(format!("ref{i}.md")), "[policy](ADR-002.md)").unwrap();
    }
    c.call(&["docs", "refresh"]);
    fs::remove_file(wiki.join("ADR-002.md")).unwrap();
    let missing = check();
    assert_eq!(missing["review_candidates"].as_array().unwrap().len(), 20);
    assert_eq!(missing["omitted_candidates"], 3);
}

#[test]
fn docs_overview_finds_entry_points_and_checks_only_returned_pages() {
    let c = Case::new("overview");
    fs::create_dir(c.0.join("wiki")).unwrap();
    for (file, body) in [
        (
            "README.md",
            "```md\n# Example\n```\n# Start here\nPrivate body\n[policy](ADR-001.md)",
        ),
        ("ADR-001.md", "# Policy\nStatus: Accepted"),
        ("ADR-002.md", "Status: Proposed\nAmends: ADR-001"),
        ("a.md", "Unlinked"),
    ] {
        fs::write(c.0.join("wiki").join(file), body).unwrap();
    }
    c.call(&["docs", "index", "wiki"]);
    fs::write(c.0.join("wiki/a.md"), "Changed").unwrap();
    let hits = c.call(&["docs", "overview", "--limit", "2"]);
    assert_eq!(hits.as_array().unwrap().len(), 2);
    assert_eq!(hits[0]["title"], "Start here");
    assert_eq!(hits[0]["line"], 4);
    assert!(!hits.to_string().contains("Private body"));
    assert_eq!(hits[1]["title"], "Policy");
    assert_eq!(hits[1]["indexed_notices"], 1);
    for limit in ["0", "4", "21"] {
        assert!(
            !c.cmd()
                .args(["docs", "overview", "--limit", limit])
                .output()
                .unwrap()
                .status
                .success()
        );
    }
}

#[test]
fn balanced_search_keeps_each_phrase_visible_before_backfilling() {
    let c = Case::new("balanced-docs");
    fs::write(
        c.0.join("scope.md"),
        "# Release scope\nLinux\n## Scope\nWindows",
    )
    .unwrap();
    fs::write(c.0.join("log.md"), "# Operations\nLatest evidence from verification: Windows failed, Linux passed.\n## Evidence\nMac\n## Evidence\nUpdates\n## Evidence\nTest").unwrap();
    c.call(&["docs", "index", "."]);
    let usual = ["docs", "search", "scope|evidence", "--limit", "2"];
    let hits = c.call(&usual);
    assert_eq!(hits[0]["file"], hits[1]["file"]);
    let args = [
        "docs",
        "search",
        "scope|evidence",
        "--limit",
        "2",
        "--balanced",
    ];
    let spread = c.call(&args);
    assert_eq!(spread[0], hits[0]);
    assert!(spread[1]["file"].as_str().unwrap().ends_with("log.md"));
    let reversed = c.call(&["docs", "search", "absent|evidence|scope", "--balanced"]);
    assert_eq!(reversed[0], spread[1]);
    assert_eq!(reversed[1], spread[0]);
    assert_eq!(reversed.as_array().unwrap().len(), 3);
    fs::write(c.0.join("log.md"), "Evidence updated").unwrap();
    assert!(!c.cmd().args(args).output().unwrap().status.success());
    assert_eq!(c.call(&usual), hits);
}

#[test]
fn balanced_search_skips_duplicates_and_keeps_sibling_sections() {
    let c = Case::new("balanced-siblings");
    fs::write(
        c.0.join("notes.md"),
        "# Quota policy\n## Audit\n## Quota change",
    )
    .unwrap();
    c.call(&["docs", "index", "."]);
    let hits = c.call(&["docs", "search", "quota policy|quota|audit", "--balanced"]);
    assert_eq!(hits.as_array().unwrap().len(), 3);
    assert_eq!(hits[0]["line"], 1);
    assert_eq!(hits[1]["line"], 3);
    assert_eq!(hits[2]["line"], 2);
    assert_eq!(
        c.call(&["docs", "search", "quota", "--balanced"]),
        c.call(&["docs", "search", "quota"])
    );
}

#[test]
fn balanced_excerpt_centers_on_the_phrase_that_selected_the_passage() {
    let c = Case::new("balanced-excerpt");
    fs::write(
        c.0.join("guide.md"),
        format!(
            "# Scope\nScope policy\n## Journal\nScope notes\n{}Evidence is pending",
            "Other notes\n".repeat(18)
        ),
    )
    .unwrap();
    c.call(&["docs", "index", "."]);
    let hits = c.call(&["docs", "search", "scope|evidence", "--balanced"]);
    assert!(
        hits[1]["excerpt"]
            .as_str()
            .unwrap()
            .contains("Evidence is pending")
    );
}

#[test]
fn workspace_resolves_local_actions_without_running_on_discovery() {
    let c = Case::new("workspace");
    let root = c.0.canonicalize().unwrap();
    let sub = root.join("nested");
    fs::create_dir(&sub).unwrap();
    let file = root.join("uth.workspace.json");
    fs::write(&file, r#"{"inspect":{"description":"inspect arguments","argv":["node","-e","require('fs').writeFileSync('ran', JSON.stringify(process.argv.slice(1)))","--"]}}"#).unwrap();
    let list = c
        .cmd()
        .current_dir(&sub)
        .args(["workspace", "list"])
        .output()
        .unwrap();
    assert!(list.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&list.stdout).unwrap()["root"],
        root.to_str().unwrap().trim_start_matches(r"\\?\")
    );
    assert!(!root.join("ran").exists());
    let arg = "a b; $(echo surprise)";
    assert!(
        c.cmd()
            .current_dir(&sub)
            .args(["workspace", "run", "inspect", "--", arg])
            .status()
            .unwrap()
            .success()
    );
    assert_eq!(
        fs::read_to_string(root.join("ran")).unwrap(),
        serde_json::to_string(&[arg]).unwrap()
    );
    fs::create_dir(sub.join(".git")).unwrap();
    assert!(
        !c.cmd()
            .current_dir(&sub)
            .args(["workspace", "list"])
            .output()
            .unwrap()
            .status
            .success()
    );
    fs::write(&file, r#"{"bad":{"description":"bad","argv":[]}}"#).unwrap();
    assert!(
        !c.cmd()
            .args(["workspace", "list"])
            .output()
            .unwrap()
            .status
            .success()
    );
}

#[cfg(unix)]
#[test]
fn workspace_terminals_are_checkout_local_and_exact() {
    if Command::new("tmux").arg("-V").output().is_err() {
        return;
    }
    let a = Case::new("terminal-a");
    fs::create_dir(a.0.join("worker dir")).unwrap();
    let conflict = a
        .cmd()
        .args([
            "workspace",
            "desktop",
            "--native",
            "--session",
            "watch",
            "--restore",
        ])
        .output()
        .unwrap();
    assert_eq!(conflict.status.code(), Some(2));
    let b = Case::new("terminal-b");
    fs::write(
        a.0.join("uth.workspace.json"),
        r#"{"watch":{"description":"watch","cwd":"worker dir","argv":["/bin/sh","-c","touch started && echo READY; sleep 12"]}}"#,
    )
    .unwrap();
    fs::create_dir(b.0.join(".git")).unwrap();
    assert!(
        !a.cmd()
            .args(["workspace", "open", "--shell", "panel", "--", "extra"])
            .output()
            .unwrap()
            .status
            .success()
    );
    a.call(&["workspace", "open", "--shell", "panel"]);
    let sessions = a.call(&["workspace", "status"]);
    a.call(&["workspace", "stop", "panel"]);
    assert_eq!(sessions["terminals"], serde_json::json!(["panel"]));
    a.call(&["workspace", "open", "watch"]);
    let duplicate = a
        .cmd()
        .args(["workspace", "open", "watch"])
        .output()
        .unwrap();
    let partial = a.cmd().args(["workspace", "stop", "wat"]).output().unwrap();
    let other = b.call(&["workspace", "status"]);
    let mut output = String::new();
    for _ in 0..30 {
        output = a.call(&["workspace", "read", "watch"])["screen"]
            .as_str()
            .unwrap()
            .to_owned();
        if output.contains("READY") {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    a.call(&["workspace", "stop", "watch"]);
    assert!(a.0.join("worker dir/started").exists());
    assert!(!duplicate.status.success() && !partial.status.success());
    assert_eq!(other["terminals"], serde_json::json!([]));
    assert!(output.contains("READY"));
}

#[cfg(unix)]
#[test]
fn workspace_plan_uses_one_exact_session_snapshot_only_when_requested() {
    use std::os::unix::fs::PermissionsExt;
    let c = Case::new("workspace-plan-sessions");
    let manifest = serde_json::json!({
        "api": {"description":"start API","argv":["touch","ran"]},
        "web": {"description":"start web","argv":["touch","ran"]},
        "$layouts":{"dev":[{"place":"tab","action":"api"},{"place":"right","action":"web"},
            {"place":"down","shell":"logs"},{"place":"tab","shell":"work"}]}
    });
    fs::write(c.0.join("uth.workspace.json"), manifest.to_string()).unwrap();
    let tmux = c.0.join("tmux");
    fs::write(
        &tmux,
        r#"#!/bin/sh
echo "$*" >> calls
case "$*" in
  *"list-sessions -F #{session_name}") printf 'api\nweb-extra\nlogs\nother\n' ;;
  *) exit 1 ;;
esac
"#,
    )
    .unwrap();
    fs::set_permissions(&tmux, fs::Permissions::from_mode(0o755)).unwrap();
    let preview = |args: &[&str]| {
        c.cmd()
            .env("PATH", &c.0)
            .args(["workspace", "plan"])
            .args(args)
            .output()
            .unwrap()
    };
    let calls = c.0.join("calls");
    let plain = preview(&["dev"]);
    assert!(plain.status.success());
    assert!(String::from_utf8_lossy(&plain.stdout).contains("start API"));
    let missing = preview(&["missing", "--persistent"]);
    assert!(!missing.status.success());
    assert!(!calls.exists());
    let live = preview(&["dev", "--persistent"]);
    assert!(
        live.status.success(),
        "{}",
        String::from_utf8_lossy(&live.stderr)
    );
    let plan: Value = serde_json::from_slice(&live.stdout).unwrap();
    assert_eq!(
        plan["panes"],
        serde_json::json!([
            {"place":"tab","attach":"api"},
            {"place":"right","action":"web","cwd":".","argv":["touch","ran"],"description":"start web"},
            {"place":"down","attach":"logs"},
            {"place":"tab","shell":"work","cwd":"."}
        ])
    );
    assert_eq!(fs::read_to_string(calls).unwrap().lines().count(), 1);
    assert!(!c.0.join("ran").exists());
    fs::remove_file(tmux).unwrap();
    assert!(!preview(&["dev", "--persistent"]).status.success());
    assert!(preview(&["dev"]).status.success());
}

#[test]
fn workspace_plan_checks_drafts_without_writing_or_running_them() {
    let c = Case::new("workspace-plan");
    let web = c.0.join("web app");
    fs::create_dir(&web).unwrap();
    let file = c.0.join("uth.workspace.json");
    let draft = serde_json::json!({
        "web": {"description":"web","cwd":"web app","argv":[node_path(),"-e","require('fs').writeFileSync('ran',process.argv[1])","$literal"]},
        "unused":{"description":"other","argv":["unused"]},
        "$layouts":{"dev":[{"place":"tab","action":"web"},{"place":"right","shell":"work"}]}
    });
    let preview = |bytes: &[u8]| {
        let mut child = c
            .cmd()
            .args(["workspace", "plan", "dev", "--stdin"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(bytes).unwrap();
        child.wait_with_output().unwrap()
    };
    let bytes = serde_json::to_vec(&draft).unwrap();
    let output = preview(&bytes);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let plan: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(plan["panes"][0]["argv"], draft["web"]["argv"]);
    assert_eq!(plan["panes"][0]["cwd"], "web app");
    assert_eq!(plan["panes"][1]["shell"], "work");
    assert!(plan["panes"][1].get("argv").is_none());
    assert!(!plan.to_string().contains("unused"));
    assert!(!file.exists());
    fs::write(&file, &bytes).unwrap();
    assert_eq!(c.call(&["workspace", "plan", "dev"]), plan);
    assert!(
        !c.cmd()
            .args(["workspace", "plan", "unknown"])
            .output()
            .unwrap()
            .status
            .success()
    );
    let mut bad = draft.clone();
    for cwd in [
        "",
        "..",
        "web app/../web app",
        "missing",
        "uth.workspace.json",
        c.0.to_str().unwrap(),
    ] {
        bad["unused"]["cwd"] = serde_json::json!(cwd);
        let rejected = preview(&serde_json::to_vec(&bad).unwrap());
        assert!(!rejected.status.success(), "{cwd}");
        assert!(String::from_utf8_lossy(&rejected.stderr).contains("unused"));
    }
    let mut oversized = bytes.clone();
    oversized.resize(65537, b' ');
    assert!(!preview(&oversized).status.success());
    assert_eq!(fs::read(&file).unwrap(), bytes);
    assert!(!web.join("ran").exists() && !c.0.join("ran").exists());
    let run = c
        .cmd()
        .current_dir(&web)
        .args(["workspace", "run", "web"])
        .output()
        .unwrap();
    assert!(run.status.success());
    assert_eq!(fs::read_to_string(web.join("ran")).unwrap(), "$literal");
}

#[cfg(unix)]
#[test]
fn workspace_cwd_rejects_outside_symlinks_before_launch() {
    let c = Case::new("workspace-path");
    let other = Case::new("workspace-outside");
    std::os::unix::fs::symlink(&other.0, c.0.join("link")).unwrap();
    fs::write(
        c.0.join("uth.workspace.json"),
        r#"{"test":{"description":"test","cwd":"link","argv":["touch","ran"]}}"#,
    )
    .unwrap();
    let result = c.cmd().args(["workspace", "run", "test"]).output().unwrap();
    assert!(!result.status.success());
    assert!(!other.0.join("ran").exists());
}

#[test]
fn workspace_layouts_validate_the_whole_plan_before_launch() {
    let c = Case::new("layout");
    let file = c.0.join("uth.workspace.json");
    let write = |panes: Value| {
        fs::write(&file,serde_json::json!({
         "test":{"description":"record invocation","argv":["node","-e","require('fs').writeFileSync('ran','')"]},
         "$layouts":{"dev":panes}
        }).to_string()).unwrap();
    };
    let steps = serde_json::json!([{"place":"tab","shell":"work"},{"place":"right","action":"test"},{"place":"down","shell":"logs"}]);
    write(steps.clone());
    let listing = c.call(&["workspace", "list"]);
    assert_eq!(listing["layouts"]["dev"], steps);
    assert!(listing["actions"].get("$layouts").is_none());
    let unknown = c
        .cmd()
        .args(["workspace", "desktop", "--native", "--layout", "missing"])
        .output()
        .unwrap();
    assert!(!unknown.status.success());
    assert!(String::from_utf8_lossy(&unknown.stderr).contains("Unknown workspace layout"));
    for panes in [
        serde_json::json!([]),
        serde_json::json!([{"place":"right","shell":"work"}]),
        serde_json::json!([{"place":"tab","action":"test"},{"place":"down","action":"missing"}]),
        serde_json::json!([{"place":"tab","shell":"test"}]),
        serde_json::json!([{"place":"tab","shell":"work","action":"test"}]),
        serde_json::json!([{"place":"tab","shell":"work"},{"place":"down","shell":"work"}]),
        serde_json::json!([{"place":"tab","shell":"work","argv":["node"]}]),
    ] {
        write(panes);
        assert!(
            !c.cmd()
                .args(["workspace", "list"])
                .output()
                .unwrap()
                .status
                .success()
        );
    }
    assert!(!c.0.join("ran").exists());
}

#[test]
fn workspace_snapshot_is_local_and_cannot_replay_commands() {
    let c = Case::new("snapshot");
    fs::write(c.0.join("uth.workspace.json"), "{}").unwrap();
    let plan = serde_json::json!({"panes":[{"name":"work","place":"tab"},{"name":"logs","place":"down","target":0,"ratio":65}],"focus":1,"browser":0});
    let save = |value: &Value| {
        c.cmd()
            .args(["workspace", "snapshot", "--save", &value.to_string()])
            .output()
            .unwrap()
    };
    assert!(save(&plan).status.success());
    for (key, value) in [
        ("action", serde_json::json!("publish")),
        ("target", serde_json::json!(1)),
        ("ratio", serde_json::json!(99)),
        ("name", serde_json::json!("work")),
    ] {
        let mut bad = plan.clone();
        bad["panes"][1][key] = value;
        assert!(!save(&bad).status.success());
    }
    assert_eq!(c.call(&["workspace", "snapshot"]), plan);
    let other = c.0.join("nested");
    fs::create_dir(&other).unwrap();
    fs::write(other.join("uth.workspace.json"), "{}").unwrap();
    let result = c
        .cmd()
        .current_dir(other)
        .args(["workspace", "desktop", "--restore"])
        .output()
        .unwrap();
    assert!(String::from_utf8_lossy(&result.stderr).contains("No saved layout"));
    assert!(
        !c.cmd()
            .args(["workspace", "desktop", "--restore", "--layout", "dev"])
            .output()
            .unwrap()
            .status
            .success()
    );
}

#[test]
fn workspace_panels_reference_actions_without_executing_them() {
    let c = Case::new("panels");
    let file = c.0.join("uth.workspace.json");
    let write = |panels: Value| {
        fs::write(&file,serde_json::json!({
            "$panels":panels,
            "watch":{"description":"marker","argv":["node","-e","require('fs').writeFileSync('ran','')"]},
            "test":{"description":"check","argv":["cargo","test"]}
        }).to_string()).unwrap();
    };
    let groups = serde_json::json!([{"title":"Development","actions":["watch"]}]);
    write(groups.clone());
    let list = c.call(&["workspace", "list"]);
    assert_eq!(list["panels"], groups);
    assert_eq!(list["actions"].as_object().unwrap().len(), 2);
    for invalid in [
        serde_json::json!([{"title":" ","actions":["watch"]}]),
        serde_json::json!([{"title":"Tests","actions":[]}]),
        serde_json::json!([{"title":"Tests","actions":["unknown"]}]),
        serde_json::json!([{"title":"Dev","actions":["watch"]},{"title":"Build","actions":["watch"]}]),
        serde_json::json!([{"title":"Dev","actions":["watch"],"argv":["other"]}]),
    ] {
        write(invalid);
        assert!(
            !c.cmd()
                .args(["workspace", "list"])
                .output()
                .unwrap()
                .status
                .success()
        );
    }
    assert!(!c.0.join("ran").exists());
}

#[test]
fn workspace_init_previews_then_creates_a_local_plan_without_running_scripts() {
    let c = Case::new("workspace-init");
    let file = c.0.join("uth.workspace.json");
    fs::write(c.0.join("package.json"), r#"{"packageManager":"pnpm@10.0.0","scripts":{"dev":"touch ran","test":"touch ran","publish":"touch ran"}} "#).unwrap();
    fs::write(c.0.join("Cargo.toml"), "[workspace]").unwrap();
    let plan = c.call(&["workspace", "init"]);
    assert!(!file.exists());
    assert_eq!(
        plan["dev"]["argv"],
        serde_json::json!(["pnpm", "run", "dev"])
    );
    assert_eq!(
        plan["cargo-test"]["argv"],
        serde_json::json!(["cargo", "test"])
    );
    assert!(plan.get("publish").is_none());
    assert!(!plan.to_string().contains("touch ran"));
    assert_eq!(c.call(&["workspace", "init", "--write"]), plan);
    let list = c.call(&["workspace", "list"]);
    assert_eq!(list["layouts"]["dev"][0]["action"], "dev");
    assert_eq!(list["panels"], plan["$panels"]);
    assert!(!c.0.join("ran").exists());
    fs::write(&file, "custom").unwrap();
    assert!(
        !c.cmd()
            .args(["workspace", "init", "--write"])
            .output()
            .unwrap()
            .status
            .success()
    );
    assert_eq!(fs::read_to_string(file).unwrap(), "custom");
}

#[test]
fn workspace_init_does_not_guess_between_package_managers() {
    let c = Case::new("workspace-locks");
    let plan = c.call(&["workspace", "init"]);
    assert_eq!(plan["$layouts"]["dev"][0]["shell"], "work");
    fs::write(
        c.0.join("package.json"),
        r#"{"scripts":{"test":"echo ok"}}"#,
    )
    .unwrap();
    fs::write(c.0.join("yarn.lock"), "").unwrap();
    assert_eq!(c.call(&["workspace", "init"])["test"]["argv"][0], "yarn");
    fs::write(c.0.join("pnpm-lock.yaml"), "").unwrap();
    assert!(
        !c.cmd()
            .args(["workspace", "init", "--write"])
            .output()
            .unwrap()
            .status
            .success()
    );
    assert!(!c.0.join("uth.workspace.json").exists());
}

#[test]
fn workspace_verify_checks_the_service_without_starting_it() {
    use std::io::Read;
    use std::net::TcpListener;
    let c = Case::new("workspace-ready");
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/ready", listener.local_addr().unwrap());
    let write = |url: &str| {
        fs::write(c.0.join("uth.workspace.json"),serde_json::json!({
            "dev":{"description":"marker","argv":["node","-e","require('fs').writeFileSync('ran','')"],
                "ready":{"url":url,"contains":"project-ok"}}
        }).to_string()).unwrap();
    };
    for invalid in [
        "https://example.org",
        "http://example.org/",
        "http://user@127.0.0.1/",
        "http://127.0.0.1/?token=x",
    ] {
        write(invalid);
        assert!(
            !c.cmd()
                .args(["workspace", "list"])
                .output()
                .unwrap()
                .status
                .success()
        );
    }
    write(&url);
    assert_eq!(
        c.call(&["workspace", "list"])["actions"]["dev"]["ready"]["url"],
        url
    );
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    listener.set_nonblocking(false).unwrap();
    let server = std::thread::spawn(move || {
        let oversized = format!("project-ok{}", "x".repeat(65536));
        for (status, body) in [
            ("200 OK", "private-response"),
            ("200 OK", oversized.as_str()),
            ("302 Found", "project-ok"),
            ("503 Busy", "project-ok"),
            ("200 OK", "project-ok"),
        ] {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0; 2048];
            let n = stream.read(&mut buf).unwrap();
            assert!(buf[..n].starts_with(b"GET /ready "));
            write!(stream,"HTTP/1.1 {status}\r\nLocation: /other\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
        }
    });
    for (code, reason) in [
        (200, "marker_missing"),
        (200, "body_too_large"),
        (302, "http_status"),
    ] {
        let result = c
            .cmd()
            .args(["workspace", "verify", "dev"])
            .output()
            .unwrap();
        assert!(!result.status.success());
        let data: Value = serde_json::from_slice(&result.stdout).unwrap();
        assert_eq!(data["status"], code);
        assert_eq!(data["reason"], reason);
        assert_eq!(data["ready"], false);
        assert_eq!(data["attempts"], 1);
        assert!(!data.to_string().contains("private-response"));
    }
    let data = c.call(&["workspace", "verify", "dev", "--wait", "4"]);
    assert_eq!(data["ready"], true);
    assert_eq!(data["attempts"], 2);
    server.join().unwrap();
    let unavailable = c
        .cmd()
        .args(["workspace", "verify", "dev"])
        .output()
        .unwrap();
    assert!(!unavailable.status.success());
    let failed: Value = serde_json::from_slice(&unavailable.stdout).unwrap();
    // Windows tries a closed port again for about as long as the check waits.
    let reason = failed["reason"].as_str().unwrap();
    assert!(reason == "unavailable" || cfg!(windows) && reason == "timeout");
    assert!(!c.0.join("ran").exists());
}

#[test]
fn workspace_verify_layout_requires_a_single_healthy_round() {
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;
    let c = Case::new("workspace-round");
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    let service = |route: &str| {
        serde_json::json!({
            "description":"fixture", "argv":["not-a-command"],
            "ready":{"url":format!("{endpoint}/{route}"),"contains":"ready"}
        })
    };
    let plan = serde_json::json!({
        "web":service("web"),"api":service("api"),"other":service("other"),
        "$layouts":{"dev":[{"place":"tab","action":"web"},{"place":"right","shell":"work"},{"place":"down","action":"api"}]}
    });
    fs::write(c.0.join("uth.workspace.json"), plan.to_string()).unwrap();
    let server = std::thread::spawn(move || {
        // Neither request can finish until both have arrived.
        for unavailable in ["api", "web", ""] {
            let mut requests = Vec::new();
            for _ in 0..2 {
                let (stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream);
                let mut request = String::new();
                reader.read_line(&mut request).unwrap();
                let route = request.split_whitespace().nth(1).unwrap().to_string();
                assert!(matches!(route.as_str(), "/web" | "/api"));
                requests.push((route, reader.into_inner()));
            }
            assert_ne!(requests[0].0, requests[1].0);
            for (route, mut stream) in requests {
                let code = if route[1..] == *unavailable {
                    "503 Busy"
                } else {
                    "200 OK"
                };
                write!(
                    stream,
                    "HTTP/1.1 {code}\r\nConnection: close\r\nContent-Length: 5\r\n\r\nready"
                )
                .unwrap();
            }
        }
    });
    let result = c.call(&["workspace", "verify", "--layout", "dev", "--wait", "5"]);
    assert_eq!(result["ready"], true);
    assert_eq!(result["checks"][0]["action"], "web");
    assert_eq!(result["checks"][1]["action"], "api");
    assert_eq!(result["checks"].as_array().unwrap().len(), 2);
    for check in result["checks"].as_array().unwrap() {
        assert_eq!(check["attempts"], 3);
    }
    server.join().unwrap();
}

#[test]
fn workspace_verify_layout_never_passes_unchecked_actions_or_just_shells() {
    let c = Case::new("workspace-no-checks");
    fs::write(c.0.join("uth.workspace.json"),serde_json::json!({
        "task":{"description":"not a service","argv":["not-a-command"]},
        "$layouts":{"empty":[{"place":"tab","shell":"work"}],"partial":[{"place":"tab","action":"task"}]}
    }).to_string()).unwrap();
    for layout in ["empty", "partial"] {
        let result = c
            .cmd()
            .args(["workspace", "verify", "--layout", layout])
            .output()
            .unwrap();
        assert!(!result.status.success());
        let data: Value = serde_json::from_slice(&result.stdout).unwrap();
        assert_eq!(data["ready"], false);
        assert_eq!(data["checks"], serde_json::json!([]));
        if layout == "partial" {
            assert_eq!(data["unchecked"], serde_json::json!(["task"]));
        }
    }
    for args in [
        vec!["workspace", "verify"],
        vec!["workspace", "verify", "task", "--layout", "partial"],
        vec!["workspace", "verify", "--layout", "unknown"],
    ] {
        assert!(!c.cmd().args(args).output().unwrap().status.success());
    }
}

#[test]
fn workspace_view_refresh_and_needs() {
    let c = Case::new("view-refresh");
    let node = node_path();
    let manifest = c.0.join("uth.workspace.json");
    let configure = |seconds: Value| {
        let view = serde_json::json!({
            "title":"Builds", "refreshSeconds":seconds,
            "argv":[node,"-e","process.stdout.write(require('fs').readFileSync('rows.json'))"]
        });
        fs::write(
            &manifest,
            serde_json::json!({"$views":{"builds":view}}).to_string(),
        )
        .unwrap();
    };
    let list = ["workspace", "list"];
    for seconds in [
        Value::Null,
        29.into(),
        "30".into(),
        30.5.into(),
        (-1).into(),
    ] {
        configure(seconds);
        assert!(!c.cmd().args(list).output().unwrap().status.success());
    }
    configure(30.into());
    assert_eq!(c.call(&list)["views"]["builds"]["refreshSeconds"], 30);
    let write = |needs: Value| {
        let data = serde_json::json!({"rows":[{"id":"a","title":"Build","needs":needs}]});
        fs::write(c.0.join("rows.json"), data.to_string()).unwrap();
    };
    let view = ["workspace", "view", "builds"];
    for needs in [
        Value::Null,
        true.into(),
        " ".into(),
        "a\nb".into(),
        "x".repeat(257).into(),
    ] {
        write(needs);
        assert!(!c.cmd().args(view).output().unwrap().status.success());
    }
    write("x".repeat(256).into());
    assert_eq!(c.call(&view)["rows"][0]["needs"], "x".repeat(256));

    let tag = serde_json::json!({"title":"Status","text":"İ".repeat(128)});
    let mut row = serde_json::json!({
        "id":"a", "title":"Build", "group":"x".repeat(256),
        "status":{"text":"İ".repeat(128),"tone":"active"},
        "parent":"p".repeat(128), "tags":vec![tag.clone(); 8]
    });
    let save = |row: &Value| {
        let data = serde_json::json!({"rows":[row]});
        fs::write(c.0.join("rows.json"), data.to_string()).unwrap();
    };
    save(&row);
    let result = c.call(&view);
    for key in ["group", "parent", "tags", "status"] {
        assert_eq!(result["rows"][0][key], row[key]);
    }
    for (key, bad) in [
        ("status", Value::Null),
        ("status", serde_json::json!(["text", "ready"])),
        ("status", serde_json::json!({"text":2,"tone":"ready"})),
        ("status", serde_json::json!({"text":"a","tone":{"ready":null}})),
        ("status", serde_json::json!({"text":"a","tone":"done","other":"b"})),
        ("status", serde_json::json!({"text":"Ready"})),
        ("status", serde_json::json!({"text":" ","tone":"ready"})),
        ("status", serde_json::json!({"text":"a\n","tone":"ready"})),
        ("status", serde_json::json!({"text":"İ".repeat(129),"tone":"done"})),
        ("status", serde_json::json!({"text":"Ready","tone":"blue"})),
        ("group", Value::Null),
        ("group", " ".into()),
        ("group", "x".repeat(257).into()),
        ("parent", 2.into()),
        ("parent", "p\n".into()),
        ("parent", "p".repeat(129).into()),
        ("tags", Value::Null),
        ("tags", serde_json::json!(vec![tag; 9])),
        ("tags", serde_json::json!([{"title":" ","text":"a"}])),
        ("tags", serde_json::json!([{"title":"a","text":"b\t"}])),
        (
            "tags",
            serde_json::json!([{"title":"a","text":"İ".repeat(129)}]),
        ),
        ("tags", serde_json::json!([{"title":"a","text":1}])),
    ] {
        row[key] = bad;
        save(&row);
        assert!(!c.cmd().args(view).output().unwrap().status.success());
        row[key] = result["rows"][0][key].clone();
    }
}

#[test]
fn workspace_view_checks_parts_and_notes() {
    let c = Case::new("view-parts");
    let argv = [
        node_path(),
        "-e".into(),
        "process.stdout.write(require('fs').readFileSync('rows.json'))".into(),
    ];
    let manifest = serde_json::json!({"$views":{"items":{"title":"Items","argv":argv}},
        "agent":{"description":"Agent","argv":["node"],"many":true},
        "once":{"description":"Once","argv":["node"]}});
    fs::write(c.0.join("uth.workspace.json"), manifest.to_string()).unwrap();
    let actions = &c.call(&["workspace", "list"])["actions"];
    assert_eq!(actions["agent"]["many"], true);
    assert_eq!(actions["once"]["many"], Value::Null);

    let view = ["workspace", "view", "items"];
    let good = serde_json::json!({"id":"a","title":"A",
        "actions":[{"title":"Go on","run":"agent","text":"Improve the search","at":1798706244000u64}],
        "parts":{"title":"Repositories","text":"1 of 1","steps":["Pushed","Merged"],"items":[
            {"title":"api","text":"Merged","tone":"done","step":2,"note":"1 file","url":"https://example.com/1"}]},
        "notes":{"title":"Review","intro":"Check\nthese","items":[
            {"id":"1","title":"Bug","text":"Two\nlines","status":{"text":"Major","tone":"waiting"},
             "place":"src/a.rs:1","from":"api","url":"https://example.com/2","send":"First",
             "done":true,"action":{"title":"Reopen","run":"once"}}]}});
    let save = |row: &Value| {
        let data = serde_json::json!({ "rows": [row] });
        fs::write(c.0.join("rows.json"), data.to_string()).unwrap();
    };
    save(&good);
    let read = c.call(&view)["rows"][0].clone();
    assert_eq!(read["parts"], good["parts"]);
    assert_eq!(read["notes"], good["notes"]);
    assert_eq!(read["actions"][0]["text"], "Improve the search");
    assert_eq!(read["actions"][0]["at"], 1798706244000u64);
    let note = &good["notes"]["items"][0];
    for (at, bad) in [
        ("/actions/0/text", "a\nb".into()),
        ("/actions/0/at", (-1).into()),
        ("/parts", Value::Null),
        ("/parts/items", serde_json::json!([])),
        ("/parts/steps", serde_json::json!(vec!["x"; 9])),
        ("/parts/items/0/step", 3.into()),
        ("/parts/items/0/tone", "blue".into()),
        ("/parts/items/0/title", "a\n".into()),
        ("/parts/items/0/url", "http://example.com".into()),
        ("/notes", Value::Null),
        ("/notes/items", serde_json::json!([note, note])),
        ("/notes/items/0/id", " ".into()),
        ("/notes/items/0/status", serde_json::json!({"text":"Major"})),
        ("/notes/items/0/url", "javascript:alert(1)".into()),
        ("/notes/items/0/place", "a\nb".into()),
        ("/notes/items/0/action/run", "missing".into()),
        ("/notes/items/0/action/title", " ".into()),
    ] {
        let mut row = good.clone();
        *row.pointer_mut(at).unwrap() = bad;
        save(&row);
        assert!(
            !c.cmd().args(view).output().unwrap().status.success(),
            "{at}"
        );
    }
}

#[test]
fn workspace_view_checks_rows_and_rereads_before_launch() {
    let c = Case::new("view");
    let node = node_path();
    fs::create_dir(c.0.join("item one")).unwrap();
    let file = c.0.join("rows.json");
    let manifest = serde_json::json!({
      "$views":{"items":{"title":"Items","argv":[node,"-e","const fs=require('fs');fs.writeFileSync('loaded','');process.stdout.write(fs.readFileSync('rows.json'))"],"refresh":30}},
      "agent":{"description":"record","argv":[node,"-e","require('fs').writeFileSync('ran','yes')"]},
      "other":{"description":"not allowed","argv":[node,"-e","process.exit(0)"]}
    });
    fs::write(c.0.join("uth.workspace.json"), manifest.to_string()).unwrap();
    let list = c.call(&["workspace", "list"]);
    assert_eq!(list["views"]["items"]["refresh"], 30);
    assert!(!c.0.join("loaded").exists());
    let row = serde_json::json!({"title":"<b>item</b>","id":"TV-1","cwd":"item one","state":"working","actions":[{"title":"Open","run":"agent"}]});
    let mut another = row.clone();
    another["id"] = "TV-2".into();
    let page = serde_json::json!({"title":"Choose","page":"http://localhost:8000/?key=test"});
    another["actions"].as_array_mut().unwrap().push(page.clone());
    fs::write(&file, serde_json::json!({"rows":[row,another]}).to_string()).unwrap();
    let output = c.call(&["workspace", "view", "items"]);
    assert_ne!(
        output["rows"][0]["actions"][0]["session"],
        output["rows"][1]["actions"][0]["session"]
    );
    assert_eq!(output["rows"][1]["actions"][1], page);
    assert_eq!(output, c.call(&["workspace", "view", "items"]));
    let run = |name: &str| {
        c.cmd()
            .args(["workspace", "run", name, "--view", "items", "--row", "TV-1"])
            .output()
            .unwrap()
    };
    assert!(!run("other").status.success());
    fs::write(&file, r#"{"rows":[]}"#).unwrap();
    assert!(!run("agent").status.success());
    for bad in [
        serde_json::json!({"rows":[row,row]}),
        serde_json::json!({"rows":[{"id":"x","title":"x","actions":[{"title":"Go"}]}]}),
        serde_json::json!({"rows":[{"id":"x","title":"x","actions":[{"title":"Go","page":null,"run":"agent"}]}]}),
        serde_json::json!({"rows":[{"id":"x","title":"x","actions":[{"title":"Go","page":"http://localhost","run":"agent"}]}]}),
        serde_json::json!({"rows":[{"id":"x","title":"x","actions":[{"title":"Go","page":"http://example.com"}]}]}),
        serde_json::json!({"rows":[{"id":"x","title":"x","cwd":".."}]}),
        serde_json::json!({"rows":[{"id":"x","title":"x","actions":[{"run":"missing","title":"Run"}]}]}),
        serde_json::json!({"rows":[{"id":"x","title":"x","argv":["touch","ran"]}]}),
    ] {
        fs::write(&file, bad.to_string()).unwrap();
        assert!(
            !c.cmd()
                .args(["workspace", "view", "items"])
                .output()
                .unwrap()
                .status
                .success()
        );
    }
    assert!(!c.0.join("item one/ran").exists());
    fs::write(&file, serde_json::json!({"rows":[row]}).to_string()).unwrap();
    assert!(run("agent").status.success());
    assert!(c.0.join("item one/ran").exists());
    assert!(!c.0.join("ran").exists());
}

#[test]
fn workspace_confirm_uses_the_row_and_checks_the_reply_without_running() {
    use serde_json::json;
    let c = Case::new("confirm");
    let node = node_path();
    let file = c.0.join("uth.workspace.json");
    let folder = c.0.join("item one");
    fs::create_dir(&folder).unwrap();
    let row = json!({"id":"A & B","title":"Item","cwd":"item one","actions":[{"title":"Apply","run":"apply"}]});
    let mut manifest = json!({
        "$views":{"items":{"title":"Items","argv":[node,"-e","console.log(process.argv[1])",json!({"rows":[row]}).to_string()]}},
        "apply":{"description":"Apply","row":true,
            "argv":[node,"-e","require('fs').writeFileSync('ran',process.argv[1])","{row}"],
            "confirm":[node,"-e","const fs=require('fs');if(process.argv[1]!=='id=A & B')process.exit(1);process.stdout.write(fs.readFileSync('reply'));if(fs.existsSync('fail')){console.error('private');process.exitCode=1}","id={row}"]}
    });
    fs::write(&file, manifest.to_string()).unwrap();
    let mut args = ["workspace", "confirm", "apply", "--view", "items", "--row", "A & B"];
    assert!(!c.cmd().args(&args[..3]).output().unwrap().status.success());
    for reply in [
        json!({"ok":true,"items":[{"title":"Item","text":"A & B"}],"reasons":[]}),
        json!({"ok":true,"items":[{"title":"Item","text":"New","chosen":false}],"reasons":[]}),
        json!({"ok":false,"text":"Blocked","items":[],"reasons":["Wait"]}),
    ] {
        fs::write(folder.join("reply"), reply.to_string()).unwrap();
        assert_eq!(c.call(&args), reply);
    }
    let rejected = || {
        let out = c.cmd().args(args).output().unwrap();
        assert!(!out.status.success() && out.stdout.is_empty());
        assert!(!String::from_utf8_lossy(&out.stderr).contains("private"));
    };
    for reply in [
        "private".to_owned(),
        json!({"ok":"private","items":[],"reasons":[]}).to_string(),
        json!({"ok":true,"text":null,"items":[],"reasons":[]}).to_string(),
        json!({"ok":true,"items":[{"title":"x","text":1}],"reasons":[]}).to_string(),
        json!({"ok":true,"items":[],"reasons":[false]}).to_string(),
        json!({"ok":true,"items":[{"title":"x","text":"y","chosen":1}],"reasons":[]}).to_string(),
        json!({"ok":true,"items":[{"title":"x","text":"y","other":1}],"reasons":[]}).to_string(),
        json!({"ok":true,"items":vec![json!({"title":"x","text":"y"});33],"reasons":[]}).to_string(),
        json!({"ok":true,"items":[],"reasons":vec!["x";33]}).to_string(),
        json!({"ok":true,"items":[],"reasons":[],"text":"x".repeat(262144)}).to_string(),
    ] {
        fs::write(folder.join("reply"), reply).unwrap();
        rejected();
    }
    fs::write(folder.join("reply"), r#"{"ok":true,"text":"private","items":[],"reasons":[]}"#).unwrap();
    fs::write(folder.join("fail"), "").unwrap();
    rejected();
    assert!(!folder.join("ran").exists());
    args[1] = "run";
    assert!(c.cmd().args(args).output().unwrap().status.success());
    assert_eq!(fs::read_to_string(folder.join("ran")).unwrap(), "A & B");
    for invalid in [json!([]), json!(null), json!(["{row}"]), json!(["-x"])] {
        manifest["apply"]["confirm"] = invalid;
        fs::write(&file, manifest.to_string()).unwrap();
        assert!(!c.cmd().args(["workspace", "list"]).output().unwrap().status.success());
    }
    manifest["apply"]["confirm"] = json!([node]);
    manifest["apply"]["row"] = false.into();
    manifest["$layouts"] = json!({"dev":[{"place":"tab","action":"apply"}]});
    fs::write(&file, manifest.to_string()).unwrap();
    assert!(!c.cmd().args(["workspace", "list"]).output().unwrap().status.success());
}

#[test]
fn workspace_note_runs_only_what_the_note_offers() {
    use serde_json::json;
    let c = Case::new("note");
    let node = node_path();
    let script = "require('fs').writeFileSync('ran',JSON.stringify(process.argv.slice(1)));console.log(JSON.stringify({ok:false,items:[],reasons:['Wait']}))";
    let rows = json!({"rows":[{"id":"{note}","title":"A","notes":{"title":"Review","items":[
        {"id":"7","title":"Bug","text":"x","action":{"title":"Resolve","run":"resolve"}},
        {"id":"8","title":"Bug","text":"x"}]}}]});
    let manifest = json!({
        "$views":{"items":{"title":"Items","argv":[node,"-e","console.log(process.argv[1])",rows.to_string()]}},
        "resolve":{"description":"Resolve","row":true,"argv":[node,"-e",script,"{row}/{note}"]},
        "other":{"description":"Other","argv":[node,"-e",script]}
    });
    fs::write(c.0.join("uth.workspace.json"), manifest.to_string()).unwrap();
    let args = |name, note| ["workspace", "note", name, "--view", "items", "--row", "{note}", "--note", note];
    for (name, note) in [("resolve", "8"), ("resolve", "9"), ("other", "7")] {
        assert!(!c.cmd().args(args(name, note)).output().unwrap().status.success());
    }
    assert!(!c.0.join("ran").exists());
    assert_eq!(c.call(&args("resolve", "7"))["reasons"], json!(["Wait"]));
    assert_eq!(fs::read_to_string(c.0.join("ran")).unwrap(), r#"["{note}/7"]"#);
}

#[test]
fn workspace_branding_is_optional_and_confined_to_the_checkout() {
    let c = Case::new("brand");
    let file = c.0.join("uth.workspace.json");
    let list = ["workspace", "list"];
    fs::write(&file, "{}").unwrap();
    assert!(c.call(&list).get("app").is_none());
    let write = |app: Value| fs::write(&file, serde_json::json!({"$app":app}).to_string()).unwrap();
    let title = serde_json::json!({"title":"Örnek <app>"});
    write(title.clone());
    assert_eq!(c.call(&list)["app"], title);
    fs::write(c.0.join("logo.png"), b"fixture").unwrap();
    let app = serde_json::json!({"title":"Studio","icon":"logo.png"});
    write(app.clone());
    assert_eq!(c.call(&list)["app"], app);
    let invalid = || assert!(!c.cmd().args(list).output().unwrap().status.success());
    for value in [
        serde_json::json!({"title":" "}),
        serde_json::json!({"title":"x","script":"run"}),
    ] {
        write(value);
        invalid();
    }
    for icon in [
        "../logo.png",
        "uth.workspace.json",
        "missing.png",
        c.0.join("logo.png").to_str().unwrap(),
    ] {
        write(serde_json::json!({"title":"Studio","icon":icon}));
        invalid();
    }
    #[cfg(unix)]
    {
        let other = Case::new("external-brand");
        fs::write(other.0.join("logo.png"), b"outside").unwrap();
        std::os::unix::fs::symlink(other.0.join("logo.png"), c.0.join("linked.png")).unwrap();
        write(serde_json::json!({"title":"Studio","icon":"linked.png"}));
        invalid();
    }
}

#[test]
fn workspace_action_takes_only_the_inputs_it_declares() {
    let c = Case::new("inputs");
    let file = c.0.join("uth.workspace.json");
    let action = |inputs: &str| {
        format!(
            r#"{{"add":{{"description":"Add","argv":["node","-e","console.log(JSON.stringify(process.argv.slice(1)))","--","{{key}}","--parts={{parts}}"],"inputs":{inputs}}}}}"#
        )
    };
    fs::write(
        &file,
        action(r#"[{"name":"key","title":"Key"},{"name":"parts","title":"Parts","options":["a","b"],"many":true}]"#),
    )
    .unwrap();
    let run = |given: &[&str]| {
        c.cmd()
            .args(["workspace", "run", "add"])
            .args(given)
            .output()
            .unwrap()
    };
    let out = run(&["--input=key={parts} & $(x)", "--input=parts=a,b"]);
    assert!(out.status.success());
    assert_eq!(
        serde_json::from_slice::<Value>(&out.stdout).unwrap(),
        serde_json::json!(["{parts} & $(x)", "--parts=a,b"])
    );
    for given in [
        &["--input=key=K"][..],
        &["--input=key=", "--input=parts=a"],
        &["--input=key=--force", "--input=parts=a"],
        &["--input=key=K", "--input=parts=c"],
        &["--input=key=K", "--input=parts=a", "--input=other=x"],
        &["--input=key=K", "--input=key=L", "--input=parts=a"],
    ] {
        let out = run(given);
        assert!(!out.status.success() && out.stdout.is_empty(), "{given:?}");
    }
    let mut manifest: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    manifest["$layouts"] = serde_json::json!({"start":[{"action":"add","place":"tab"}]});
    fs::write(&file, manifest.to_string()).unwrap();
    let out = c.cmd().args(["workspace", "list"]).output().unwrap();
    assert!(
        !out.status.success() && String::from_utf8_lossy(&out.stderr).contains("cannot prompt")
    );
    for wrong in [
        r#"[{"name":"key","title":"Key"},{"name":"absent","title":"Absent"}]"#,
        r#"[{"name":"key","title":"Key","many":true}]"#,
    ] {
        fs::write(&file, action(wrong)).unwrap();
        assert!(!run(&[]).status.success());
    }
}
