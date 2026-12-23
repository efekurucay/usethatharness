use super::initiative;
use anyhow::{Result, ensure};
use rusqlite::{Connection, params};
use serde_json::{Value, json};

pub fn setup(db: &Connection) -> Result<()> {
    // The standalone Python hook writes to the same store. Enforce scope and retention for both writers.
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS trace_enabled(id INTEGER PRIMARY KEY CHECK(id=1));
        CREATE TABLE IF NOT EXISTS decision_events(
          id INTEGER PRIMARY KEY,day TEXT NOT NULL DEFAULT (date('now')),
          source TEXT NOT NULL CHECK(source IN ('initiative','stop')),
          inputs TEXT,response TEXT NOT NULL,reason TEXT NOT NULL,turn_key TEXT,parent INTEGER);
        CREATE INDEX IF NOT EXISTS decision_turn ON decision_events(turn_key) WHERE turn_key IS NOT NULL;
        CREATE INDEX IF NOT EXISTS decision_day ON decision_events(day);
        CREATE TRIGGER IF NOT EXISTS trace_guard BEFORE INSERT ON decision_events
          WHEN NOT EXISTS(SELECT 1 FROM trace_enabled, tracking WHERE tracking.enabled=1)
          BEGIN SELECT RAISE(IGNORE); END;
        CREATE TRIGGER IF NOT EXISTS trace_retention AFTER INSERT ON decision_events
          BEGIN DELETE FROM decision_events WHERE day<date('now','-27 days'); END;",
    )?;
    Ok(())
}

pub fn configure(db: &Connection, enable: bool) -> Result<()> {
    if enable {
        ensure!(
            db.execute(
                "INSERT OR REPLACE INTO trace_enabled SELECT 1 FROM tracking WHERE enabled=1",
                []
            )? == 1,
            "Enable local counters with uth review enable first"
        );
    } else {
        db.execute("DELETE FROM trace_enabled", [])?;
    }
    Ok(())
}

pub fn record(db: &Connection, request: initiative::Request, balance: i64, result: &Value) {
    // Contention must not prevent a recommendation.
    let _ = db.busy_timeout(std::time::Duration::from_millis(50));
    let _ = db.execute(
        "INSERT INTO decision_events(source,inputs,response,reason)
        SELECT 'initiative',?1,?2,?3 FROM trace_enabled",
        params![
            json!({"request":request,"balance":balance}).to_string(),
            result["response"].as_str(),
            result["reason"].as_str()
        ],
    );
}

pub fn handle(db: &Connection, mode: &str, limit: u32) -> Result<Value> {
    if matches!(mode, "on" | "off") {
        configure(db, mode == "on")?;
        return Ok(json!({"enabled":mode=="on"}));
    }
    let enabled: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM trace_enabled)", [], |r| {
        r.get(0)
    })?;
    let mut stmt = db.prepare(
        "SELECT id,day,source,inputs,response,reason,parent FROM decision_events
        WHERE day>=date('now','-27 days') AND (?1='list' OR source='initiative') ORDER BY id DESC LIMIT ?2",
    )?;
    let mut rows = stmt.query(params![mode, limit])?;
    let mut events = vec![];
    while let Some(r) = rows.next()? {
        let mut event = json!({"id":r.get::<_,i64>(0)?,"day":r.get::<_,String>(1)?,
            "source":r.get::<_,String>(2)?,"response":r.get::<_,String>(4)?,"reason":r.get::<_,String>(5)?});
        if let Some(parent) = r.get::<_, Option<i64>>(6)? {
            event["parent"] = json!(parent);
        }
        if let Some(raw) = r.get::<_, Option<String>>(3)? {
            let inputs: Value = serde_json::from_str(&raw)?;
            if mode == "replay" {
                let current = initiative::evaluate(
                    serde_json::from_value(inputs["request"].clone())?,
                    serde_json::from_value(inputs["balance"].clone())?,
                );
                event["changed"] = json!(
                    current["response"] != event["response"]
                        || current["reason"] != event["reason"]
                );
                event["current"] = current;
            }
            event["inputs"] = inputs;
        }
        events.push(event);
    }
    Ok(json!({"enabled":enabled,"events":events}))
}

pub fn summary(db: &Connection, start: &str, end: &str) -> Result<Value> {
    let mut out = json!({});
    let mut stmt = db.prepare(
        "SELECT source,reason,count(*) FROM decision_events
        WHERE day>=?1 AND day<?2 AND day>=date('now','-27 days') GROUP BY source,reason",
    )?;
    let mut rows = stmt.query(params![start, end])?;
    while let Some(r) = rows.next()? {
        out[r.get::<_, String>(0)?][r.get::<_, String>(1)?] = json!(r.get::<_, i64>(2)?);
    }
    Ok(out)
}
