use super::Manifest;
use anyhow::{Context, Result, ensure};
use reqwest::{Client, Url, redirect};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    net::IpAddr,
    time::{Duration, Instant},
};

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Probe {
    url: String,
    contains: String,
}

impl Probe {
    pub(super) fn endpoint(&self) -> Result<Url> {
        let url = Url::parse(&self.url)?;
        ensure!(
            url.scheme() == "http"
                && url.username().is_empty()
                && url.password().is_none()
                && url.query().is_none()
                && url.fragment().is_none()
                && url
                    .host_str()
                    .and_then(|host| host.trim_matches(['[', ']']).parse::<IpAddr>().ok())
                    .is_some_and(|ip| ip.is_loopback()),
            "Readiness requires HTTP on a loopback IP without credentials, query or fragment"
        );
        ensure!(
            !self.contains.trim().is_empty() && self.contains.len() <= 1024,
            "Expected a nonempty readiness marker up to 1 KiB"
        );
        Ok(url)
    }

    async fn check(
        &self,
        client: Client,
        url: Url,
        timeout: Duration,
    ) -> (Option<u16>, &'static str) {
        match client.get(url).timeout(timeout).send().await {
            Ok(response) => {
                let code = response.status();
                let reason = if code.is_success() {
                    self.inspect(response).await
                } else {
                    "http_status"
                };
                (Some(code.as_u16()), reason)
            }
            Err(e) if e.is_timeout() => (None, "timeout"),
            Err(_) => (None, "unavailable"),
        }
    }

    async fn inspect(&self, mut response: reqwest::Response) -> &'static str {
        let mut bytes = Vec::new();
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) if bytes.len() + chunk.len() <= 65536 => {
                    bytes.extend_from_slice(&chunk)
                }
                Ok(Some(_)) => return "body_too_large",
                Ok(None) => break,
                Err(err) if err.is_timeout() => return "timeout",
                Err(_) => return "body_error",
            }
        }
        if std::str::from_utf8(&bytes).is_ok_and(|text| text.contains(&self.contains)) {
            "matched"
        } else {
            "marker_missing"
        }
    }
}

pub(super) async fn verify(
    project: &Manifest,
    name: Option<&str>,
    layout: Option<&str>,
    wait: u8,
) -> Result<Value> {
    let names: Vec<_> = if let Some(layout) = layout {
        project
            .layouts
            .get(layout)
            .context("Unknown workspace layout")?
            .iter()
            .filter_map(|p| p.action.as_deref())
            .collect()
    } else {
        vec![name.context("Expected workspace action or layout")?]
    };
    let mut probes = Vec::new();
    let mut unchecked = Vec::new();
    for name in names {
        let task = project
            .actions
            .get(name)
            .context("Unknown workspace action")?;
        if let Some(probe) = &task.ready {
            probes.push((name, probe, probe.endpoint()?));
        } else {
            ensure!(layout.is_some(), "No readiness check configured");
            unchecked.push(name);
        }
    }
    let client = Client::builder()
        .no_proxy()
        .redirect(redirect::Policy::none())
        .build()?;
    let limit = Duration::from_secs(if wait == 0 { 2 } else { wait.into() });
    let started = Instant::now();
    let mut attempts = 0;
    loop {
        attempts += 1;
        // At most eight panes. Start the round together, collect in manifest order.
        let mut pending = Vec::new();
        for &(name, probe, ref url) in &probes {
            let (client, probe, url) = (client.clone(), probe.clone(), url.clone());
            pending.push((
                name,
                tokio::spawn(async move {
                    let timeout = limit
                        .saturating_sub(started.elapsed())
                        .min(Duration::from_secs(2));
                    if timeout.is_zero() {
                        return (None, "timeout");
                    }
                    probe.check(client, url, timeout).await
                }),
            ));
        }
        let mut checks = Vec::new();
        let mut ready = !pending.is_empty() && unchecked.is_empty();
        for (name, handle) in pending {
            let (status, reason) = handle.await?;
            let matched = reason == "matched";
            ready &= matched;
            checks.push(json!({"action":name,"ready":matched,"status":status,"reason":reason,"attempts":attempts}));
        }
        let delay = Duration::from_millis(500);
        if !ready
            && !checks.is_empty()
            && unchecked.is_empty()
            && wait != 0
            && started.elapsed() + delay < limit
        {
            tokio::time::sleep(delay).await;
            if started.elapsed() < limit {
                continue;
            }
        }
        return Ok(if let Some(layout) = layout {
            json!({"layout":layout,"ready":ready,"checks":checks,"unchecked":unchecked})
        } else {
            checks.remove(0)
        });
    }
}
