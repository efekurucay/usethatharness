use anyhow::{Result, ensure};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

pub(super) fn setup(db: &Connection) -> Result<()> {
    db.execute_batch("
        CREATE TABLE IF NOT EXISTS feedback(id INTEGER PRIMARY KEY CHECK(id=1));
        CREATE TABLE IF NOT EXISTS pending_feedback(ticket TEXT PRIMARY KEY, day TEXT, skill TEXT, revision TEXT);
        CREATE TABLE IF NOT EXISTS outcomes(day TEXT, skill TEXT, revision TEXT, result TEXT, basis TEXT, n INTEGER,
          PRIMARY KEY(day,skill,revision,result,basis));")?;
    Ok(())
}

pub(super) fn configure(db: &Connection, enabled: bool) -> Result<()> {
    if enabled {
        ensure!(
            db.query_row(
                "SELECT EXISTS(SELECT 1 FROM tracking WHERE enabled=1)",
                [],
                |r| r.get::<_, bool>(0)
            )?,
            "Enable local counters with uth review enable first"
        );
        db.execute("INSERT OR IGNORE INTO feedback VALUES(1)", [])?;
    } else {
        db.execute_batch("DELETE FROM feedback; DELETE FROM pending_feedback;")?;
    }
    Ok(())
}

pub(super) fn offer(db: &Connection, skill: &str, body: &str) -> Result<()> {
    if !matches!(
        skill,
        "wiki-check" | "harness-audit" | "development-workflow" | "performance-engineering"
    ) {
        return Ok(());
    }
    if !db.query_row("SELECT EXISTS(SELECT 1 FROM feedback)", [], |r| {
        r.get::<_, bool>(0)
    })? {
        return Ok(());
    }
    let ticket = format!("{:016x}", getrandom::u64()?);
    let revision = format!("{:x}", Sha256::digest(body));
    let tx = db.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM pending_feedback WHERE day<=date('now','-7 days')",
        [],
    )?;
    let created = tx.execute(
        "INSERT INTO pending_feedback SELECT ?1,date('now'),?2,?3 FROM feedback
        WHERE EXISTS(SELECT 1 FROM tracking WHERE enabled=1)",
        params![ticket, skill, revision],
    )?;
    let recheck: bool = tx.query_row(
        "SELECT count(DISTINCT day)>=2 FROM outcomes
         WHERE day BETWEEN date('now','-13 days') AND date('now')
         AND skill=?1 AND revision=?2 AND result='unhelpful'",
        params![skill, revision],
        |row| row.get(0),
    )?;
    tx.commit()?;
    if created == 1 {
        if recheck {
            eprintln!(
                "Recheck applicability. This revision received unhelpful reports on multiple days across this UTH home. Respect required checks."
            );
        }
        eprintln!(
            "After material use, report once per task if authorized (test only for a distinguishing check). uth review outcome {ticket} <helpful|unhelpful|unknown> <test|judgment>"
        );
    }
    Ok(())
}

pub(super) fn submit(db: &Connection, ticket: &str, result: &str, basis: &str) -> Result<Value> {
    let tx = db.unchecked_transaction()?;
    let changed = tx.execute(
        "INSERT INTO outcomes
        SELECT date('now'),skill,revision,?2,?3,1 FROM pending_feedback
        WHERE ticket=?1 AND day>date('now','-7 days') AND day<=date('now')
        AND EXISTS(SELECT 1 FROM tracking WHERE enabled=1) AND EXISTS(SELECT 1 FROM feedback)
        ON CONFLICT(day,skill,revision,result,basis) DO UPDATE SET n=n+1",
        params![ticket, result, basis],
    )?;
    ensure!(changed == 1, "Feedback disabled or ticket unavailable");
    tx.execute("DELETE FROM pending_feedback WHERE ticket=?1", [ticket])?;
    tx.commit()?;
    Ok(json!({"recorded":true,"result":result,"basis":basis}))
}

pub(super) fn summary(db: &Connection, start: &str, end: &str) -> Result<Vec<Value>> {
    let mut stmt = db.prepare(
        "SELECT skill,revision,result,basis,sum(n) FROM outcomes
        WHERE day>=?1 AND day<?2 GROUP BY skill,revision,result,basis ORDER BY 1,2,3,4",
    )?;
    Ok(stmt.query_map([start,end], |r| Ok(json!({
        "skill":r.get::<_,String>(0)?, "revision":r.get::<_,String>(1)?,
        "result":r.get::<_,String>(2)?, "basis":r.get::<_,String>(3)?, "count":r.get::<_,i64>(4)?
    })))?.collect::<rusqlite::Result<_>>()?)
}
