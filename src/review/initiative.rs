use anyhow::{Result, ensure};
use rusqlite::{Connection, params};
use serde_json::{Value, json};

#[derive(Clone, Copy, clap::ValueEnum, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Domain {
    Coding,
    Study,
    Research,
    Writing,
}

impl Domain {
    fn key(self) -> &'static str {
        match self {
            Self::Coding => "coding",
            Self::Study => "study",
            Self::Research => "research",
            Self::Writing => "writing",
        }
    }
}

#[derive(Clone, Copy, clap::ValueEnum, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Evidence {
    Covered,
    Excluded,
    Proposal,
    Unknown,
    Required,
    Optional,
}

#[derive(clap::Args, Clone, Copy, serde::Serialize, serde::Deserialize)]
pub struct Request {
    domain: Domain,
    /// Required and optional describe verified unmet needs.
    evidence: Evidence,
    /// An unresolved fact prevents the requested work from proceeding.
    #[arg(long)]
    blocking: bool,
    /// The caller already has permission for this reversible local step.
    #[arg(long)]
    authorized_local: bool,
    /// The additional work cannot fit the user's time budget.
    #[arg(long)]
    no_time: bool,
    /// Offering a suggestion would interrupt ongoing work.
    #[arg(long)]
    mid_task: bool,
}

pub fn advise(db: &Connection, request: Request) -> Result<Value> {
    use Evidence::*;
    ensure!(
        !request.blocking || matches!(request.evidence, Unknown),
        "Use --blocking only with unknown"
    );
    let balance: i64 = db.query_row(
        "SELECT coalesce(sum(vote),0) FROM preferences
         WHERE domain=?1 AND day BETWEEN date('now','-27 days') AND date('now')
         AND EXISTS(SELECT 1 FROM tracking WHERE enabled=1)",
        [request.domain.key()],
        |r| r.get(0),
    )?;
    let result = evaluate(request, balance);
    super::trace::record(db, request, balance, &result);
    Ok(result)
}

pub(super) fn evaluate(request: Request, balance: i64) -> Value {
    use Evidence::*;
    let Request {
        domain: _,
        evidence,
        blocking,
        authorized_local,
        no_time,
        mid_task,
    } = request;
    let (response, reason) = match evidence {
        Covered | Excluded | Proposal => ("silent", "no_applicable_gap"),
        Unknown if blocking => ("ask", "missing_decisive_fact"),
        Unknown => ("silent", "verify_before_assuming"),
        Required if no_time => ("ask", "required_step_does_not_fit"),
        Required if authorized_local => ("act", "already_authorized_local_step"),
        Required => ("suggest", "required_gap"),
        Optional if no_time => ("silent", "outside_budget"),
        Optional if balance <= -2 => ("silent", "prefers_fewer"),
        Optional if mid_task && balance < 2 => ("silent", "defer_until_boundary"),
        Optional => ("suggest", "optional_gap"),
    };
    json!({"response":response,"reason":reason,"advisory_only":true})
}

pub fn record(db: &Connection, domain: Domain, signal: &str) -> Result<Value> {
    let tx = db.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM preferences WHERE day<date('now','-27 days')",
        [],
    )?;
    if signal == "reset" {
        tx.execute("DELETE FROM preferences WHERE domain=?1", [domain.key()])?;
    } else {
        // Repeated reports in a single session must not outweigh distinct days.
        let vote = if signal == "more" { 1 } else { -1 };
        let changed = tx.execute(
            "INSERT INTO preferences(domain,day,vote)
             SELECT ?1,date('now'),?2 WHERE EXISTS(SELECT 1 FROM tracking WHERE enabled=1)
             ON CONFLICT(domain,day) DO UPDATE SET vote=excluded.vote",
            params![domain.key(), vote],
        )?;
        ensure!(
            changed == 1,
            "Enable local counters with uth review enable first"
        );
    }
    tx.commit()?;
    Ok(json!({"domain":domain.key(),"preference":signal}))
}
