mod collector;
mod feedback;
mod initiative;
mod trace;

use anyhow::{Context, Result, ensure};
use chrono::{DateTime, Days, NaiveDate, Utc};
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde_json::{Value, json};
use std::{
    env, fs,
    path::Path,
    time::{Duration, SystemTime},
};

#[derive(clap::Subcommand)]
pub enum Action {
    /// Start counting successful searches and skill reads locally.
    Enable,
    /// Stop counting. Existing local data is retained.
    Disable,
    /// Opt into or stop local feedback tickets on supported skill reads.
    Feedback {
        #[arg(value_parser=["on","off"])]
        mode: String,
    },
    /// Report one skill outcome. The evidence basis is self-reported.
    Outcome {
        ticket: String,
        #[arg(value_parser=["helpful","unhelpful","unknown"])]
        result: String,
        #[arg(value_parser=["test","judgment"])]
        basis: String,
    },
    /// Recommend a response to a verified situation. Never grants permission or executes.
    Initiative(initiative::Request),
    /// Inspect local decisions or replay initiative rules without executing actions.
    Trace {
        #[arg(default_value="list",value_parser=["on","off","list","replay"])]
        mode: String,
        #[arg(long, default_value_t=20, value_parser=clap::value_parser!(u32).range(1..=500))]
        limit: u32,
    },
    /// Record an explicit local preference about optional suggestions.
    Preference {
        domain: initiative::Domain,
        #[arg(value_parser=["more","less","reset"])]
        signal: String,
    },
    /// Refresh seven UTC days ending before the given date (default today).
    Run {
        #[arg(long)]
        end: Option<NaiveDate>,
    },
    /// Read the local weekly report prepared by the scheduler.
    Latest,
    /// List weekly snapshots and decisions, newest first.
    History,
    /// Record a human decision for a review metric. Never applies a change.
    Decide {
        #[arg(long)]
        end: NaiveDate,
        #[arg(value_parser=["codex-errors","claude-errors","empty-searches","codex-input","claude-input"])]
        metric: String,
        #[arg(value_parser=["watch","accepted","applied","dismissed"])]
        decision: String,
    },
}

fn timestamp(s: &str) -> Option<i64> {
    DateTime::parse_from_rfc3339(s).ok().map(|d| d.timestamp())
}

fn today() -> NaiveDate {
    DateTime::<Utc>::from(SystemTime::now()).date_naive()
}

pub enum Event<'a> {
    Mcp { server: &'a str, failed: bool },
    Search(bool),
    Read(&'a str, Option<&'a str>),
}

// Optional counters must never block discovery on a busy or unavailable review store.
pub fn record(root: &Path, event: Event<'_>) {
    let file = root.join("reviews/weekly.db");
    if !file.is_file() || file.is_symlink() || root.join("reviews").is_symlink() {
        return;
    }
    let Ok(db) = Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_WRITE) else {
        return;
    };
    if db.busy_timeout(Duration::from_millis(10)).is_err() {
        return;
    }
    if let Event::Read(skill, Some(body)) = event {
        let _ = feedback::offer(&db, skill, body);
    }
    let mcp_key;
    let key = match event {
        Event::Mcp { server, failed } => {
            let outcome = if failed { "failed" } else { "ok" };
            mcp_key = format!("mcp:{outcome}:{server}");
            &mcp_key
        }
        Event::Search(true) => "empty",
        Event::Search(false) => "hit",
        Event::Read("harness-audit", _) => "audit",
        Event::Read("performance-engineering", _) => "performance",
        Event::Read("development-workflow", _) => "workflow",
        Event::Read(_, _) => "other",
    };
    let _ = db.execute("INSERT INTO daily(day,kind,n) SELECT date('now'),?1,1 WHERE EXISTS(SELECT 1 FROM tracking WHERE enabled=1)
       ON CONFLICT(day,kind) DO UPDATE SET n=n+1",[key]);
}

fn open(root: &Path) -> Result<Connection> {
    let dir = root.join("reviews");
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(&dir)?;
    ensure!(
        !dir.is_symlink() && !dir.join("weekly.db").is_symlink(),
        "Invalid review storage"
    );
    let db = Connection::open(dir.join("weekly.db"))?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS tracking(id INTEGER PRIMARY KEY,enabled INTEGER,since TEXT);
    CREATE TABLE IF NOT EXISTS preferences(domain TEXT,day TEXT,vote INTEGER CHECK(vote IN (-1,1)),PRIMARY KEY(domain,day));
    CREATE TABLE IF NOT EXISTS daily(day TEXT,kind TEXT,n INTEGER,PRIMARY KEY(day,kind));
    CREATE TABLE IF NOT EXISTS snapshots(ending TEXT PRIMARY KEY,body TEXT);
    CREATE TABLE IF NOT EXISTS decisions(ending TEXT REFERENCES snapshots(ending),metric TEXT,decision TEXT,recorded TEXT,PRIMARY KEY(ending,metric));")?;
    feedback::setup(&db)?;
    trace::setup(&db)?;
    Ok(db)
}

fn snapshot(db: &Connection, end: NaiveDate) -> Result<Value> {
    ensure!(
        end <= today(),
        "Review end cannot be later than today in UTC"
    );
    let start = end.checked_sub_days(Days::new(7)).context("Invalid week")?;
    let home = env::home_dir().context("Missing home directory")?;
    let source = |key: &str, default: &str| {
        env::var_os(key)
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| home.join(default))
    };
    let midnight = |d: NaiveDate| d.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp();
    let mut data = collector::collect(
        &source("CODEX_HOME", ".codex").join("sessions"),
        &source("CLAUDE_CONFIG_DIR", ".claude").join("projects"),
        midnight(start),
        midnight(end),
    )?;
    let start = start.to_string();
    let end = end.to_string();
    let mut counters = json!({"searches":0,"empty_searches":0,"skill_reads":0,"audit":0,"performance":0,"workflow":0});
    let since: Option<String> = db
        .query_row("SELECT since FROM tracking WHERE enabled=1", [], |r| {
            r.get(0)
        })
        .optional()?;
    counters["tracking_since"] = json!(since);
    counters["complete"] = json!(since.is_some_and(|s| s < start));
    let mut stmt =
        db.prepare("SELECT kind,sum(n) FROM daily WHERE day>=?1 AND day<?2 GROUP BY kind")?;
    let mut rows = stmt.query(params![start, end])?;
    let mut servers = serde_json::Map::new();
    let (mut searches, mut reads) = (0i64, 0i64);
    while let Some(r) = rows.next()? {
        let key: String = r.get(0)?;
        let n: i64 = r.get(1)?;
        match key.as_str() {
            "hit" => searches += n,
            "empty" => {
                searches += n;
                counters["empty_searches"] = json!(n)
            }
            "other" => reads += n,
            "audit" | "performance" | "workflow" => {
                reads += n;
                counters[key] = json!(n)
            }
            _ => {
                if let Some((outcome, server)) =
                    key.strip_prefix("mcp:").and_then(|s| s.split_once(':'))
                {
                    let stats = servers
                        .entry(server)
                        .or_insert_with(|| json!({"calls":0,"errors":0}));
                    stats["calls"] = json!(stats["calls"].as_i64().unwrap() + n);
                    if outcome == "failed" {
                        stats["errors"] = json!(n);
                    }
                }
            }
        }
    }
    counters["mcp_servers"] = Value::Object(servers);
    counters["searches"] = json!(searches);
    counters["skill_reads"] = json!(reads);
    counters["outcomes"] = json!(feedback::summary(db, &start, &end)?);
    counters["preference_days"] = json!(db.query_row(
        "SELECT count(DISTINCT day) FROM preferences WHERE day>=?1 AND day<?2",
        params![start, end],
        |row| row.get::<_, i64>(0)
    )?);
    counters["transitions"] = trace::summary(db, &start, &end)?;
    data["uth"] = counters;
    data["start"] = json!(start);
    data["end"] = json!(end);
    db.execute(
        "INSERT INTO snapshots VALUES(?1,?2) ON CONFLICT(ending) DO UPDATE SET body=excluded.body",
        params![end, data.to_string()],
    )?;
    Ok(data)
}

fn history(db: &Connection) -> Result<Value> {
    let mut stmt = db.prepare(
        "SELECT body, metric, decision, recorded FROM snapshots
         LEFT JOIN decisions USING(ending) ORDER BY ending DESC, metric",
    )?;
    let mut rows = stmt.query([])?;
    let mut result = Vec::<Value>::new();
    let mut last = String::new();
    while let Some(r) = rows.next()? {
        let body: String = r.get(0)?;
        if last != body {
            result.push(serde_json::from_str(&body)?);
            last = body;
        }
        if let Some(metric) = r.get::<_, Option<String>>(1)? {
            result.last_mut().unwrap()["decisions"][metric] =
                json!({"state":r.get::<_,String>(2)?,"date":r.get::<_,String>(3)?});
        }
    }
    Ok(Value::Array(result))
}

pub fn handle(root: &Path, action: Action, compact: bool) -> Result<()> {
    let db = open(root)?;
    let data = match action {
        Action::Enable | Action::Disable => {
            let enabled = matches!(action, Action::Enable);
            let tx = db.unchecked_transaction()?;
            tx.execute("INSERT INTO tracking VALUES(1,?1,date('now')) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,since=excluded.since WHERE enabled!=excluded.enabled",[enabled])?;
            if !enabled {
                feedback::configure(&tx, false)?;
                trace::configure(&tx, false)?;
                tx.execute("DELETE FROM preferences", [])?;
            }
            tx.commit()?;
            json!({"enabled":enabled})
        }
        Action::Feedback { mode } => {
            let tx = db.unchecked_transaction()?;
            feedback::configure(&tx, mode == "on")?;
            tx.commit()?;
            json!({"feedback":mode})
        }
        Action::Outcome {
            ticket,
            result,
            basis,
        } => feedback::submit(&db, &ticket, &result, &basis)?,
        Action::Trace { mode, limit } => trace::handle(&db, &mode, limit)?,
        Action::Initiative(request) => initiative::advise(&db, request)?,
        Action::Preference { domain, signal } => initiative::record(&db, domain, &signal)?,
        Action::Run { end } => snapshot(&db, end.unwrap_or_else(today))?,
        Action::History => history(&db)?,
        Action::Latest => {
            let text = fs::read_to_string(root.join("reviews/latest.md"))
                .context("No weekly report yet")?;
            if !compact {
                print!("{text}");
                return Ok(());
            }
            json!({"report":text})
        }
        Action::Decide {
            end,
            metric,
            decision,
        } => {
            let changed = db.execute("INSERT INTO decisions SELECT ending,?2,?3,date('now') FROM snapshots WHERE ending=?1
                ON CONFLICT(ending,metric) DO UPDATE SET decision=excluded.decision,recorded=excluded.recorded WHERE decision!=excluded.decision",params![end.to_string(),metric,decision])?;
            ensure!(
                changed > 0
                    || db.query_row(
                        "SELECT EXISTS(SELECT 1 FROM snapshots WHERE ending=?1)",
                        [end.to_string()],
                        |r| r.get::<_, bool>(0)
                    )?,
                "Unknown review date"
            );
            json!({"end":end.to_string(),"metric":metric,"decision":decision})
        }
    };
    if compact {
        println!("{data}")
    } else {
        println!("{data:#}")
    }
    Ok(())
}
