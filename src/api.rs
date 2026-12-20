mod mcp;
use crate::catalog;
use anyhow::{Context, Result, ensure};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    Request, Response,
    body::{Bytes, Incoming},
    server::conn::http1,
    service::service_fn,
};
use hyper_util::rt::TokioIo;
use serde_json::{Value, json};
use std::{convert::Infallible, path::PathBuf, rc::Rc, time::Duration};
use tokio::{
    net::TcpListener,
    task::{LocalSet, spawn_local},
};

#[derive(clap::Args)]
pub struct Args {
    /// IPv4 loopback only. Port zero selects an available port.
    #[arg(long, default_value_t = 8765)]
    port: u16,
    /// Serve only Streamable HTTP MCP at /mcp instead of REST.
    #[arg(long)]
    mcp: bool,
    /// Share every registered MCP tool, including future registrations.
    #[arg(long, requires = "mcp", conflicts_with = "allowed")]
    all_mcp: bool,
    /// Permit one registered MCP tool. Repeat as needed.
    #[arg(long = "allow")]
    allowed: Vec<String>,
}
struct Api {
    root: PathBuf,
    host: String,
    bearer: String,
    allowed: Vec<String>,
    gateway: Option<mcp::Gateway>,
}

type Reply = Response<http_body_util::combinators::BoxBody<Bytes, Infallible>>;
fn reply(status: u16, value: Value) -> Reply {
    Response::builder()
        .status(status)
        .header("content-type", "application/json")
        .header("cache-control", "no-store")
        .body(Full::new(Bytes::from(value.to_string())).boxed())
        .unwrap()
}
fn error(status: u16, message: &str) -> Reply {
    reply(status, json!({"error":message}))
}

impl Api {
    async fn dispatch(&self, req: Request<Incoming>) -> Result<Reply> {
        let headers = req.headers();
        if headers.contains_key("origin")
            || headers.get("host").and_then(|v| v.to_str().ok()) != Some(&self.host)
        {
            return Ok(error(403, "Use the loopback address from a local client"));
        }
        if headers.get("authorization").and_then(|v| v.to_str().ok()) != Some(&self.bearer) {
            return Ok(error(401, "Bearer token required"));
        }
        if let Some(gateway) = &self.gateway {
            if req.uri().path() != "/mcp" {
                return Ok(error(404, "Unknown route"));
            }
            return Ok(gateway.handle(req).await);
        }
        let mut db = catalog::open(&self.root)?;
        let route = req.uri().path();
        let params: std::collections::HashMap<_, _> =
            form_urlencoded::parse(req.uri().query().unwrap_or("").as_bytes()).collect();
        let scope = || {
            catalog::Scope::new(
                params.get("kind").map(|v| v.as_ref()),
                params.get("server").map(|v| v.as_ref()),
            )
        };
        match (req.method().as_str(), route) {
            ("GET", "/v1/search") => {
                let Ok(scope) = scope() else {
                    return Ok(error(400, "Invalid kind or server filter"));
                };
                let Some(q) = params.get("q") else {
                    return Ok(error(400, "Missing q"));
                };
                let limit = params
                    .get("limit")
                    .map_or(Some(3), |s| s.parse::<usize>().ok());
                let Some(n @ 1..=50) = limit else {
                    return Ok(error(400, "limit must be 1..50"));
                };
                if q.len() > 1024 || catalog::alternatives(q).is_err() {
                    return Ok(error(400, "Invalid query"));
                }
                Ok(reply(200, catalog::preview(&db, q, n, scope)?))
            }
            ("GET", "/v1/capabilities") => {
                let Ok(scope) = scope() else {
                    return Ok(error(400, "Invalid kind or server filter"));
                };
                let mut entries = scope.list(&db)?;
                for e in &mut entries {
                    e.as_object_mut().unwrap().remove("location");
                }
                Ok(reply(200, Value::Array(entries)))
            }
            ("GET", _) => {
                if let Some(id) = route.strip_prefix("/v1/capabilities/") {
                    let Ok(mut item) = crate::mcp::describe(&db, id) else {
                        return Ok(error(404, "Unknown capability"));
                    };
                    item.as_object_mut().unwrap().remove("location");
                    return Ok(reply(200, item));
                }
                if let Some(id) = route
                    .strip_prefix("/v1/skills/")
                    .and_then(|s| s.strip_suffix("/content"))
                {
                    let Ok(item) = catalog::get(&db, id) else {
                        return Ok(error(404, "Unknown skill"));
                    };
                    if item["kind"] != "skill" {
                        return Ok(error(404, "Unknown skill"));
                    }
                    return Ok(reply(
                        200,
                        json!({"id":id,"content":std::fs::read_to_string(item["location"].as_str().unwrap())?}),
                    ));
                }
                Ok(error(404, "Unknown route"))
            }
            ("POST", "/v1/actions/run") => {
                if self.allowed.is_empty() {
                    return Ok(error(403, "Read-only service"));
                }
                if headers
                    .get("content-type")
                    .and_then(|s| s.to_str().ok())
                    .and_then(|s| s.split(';').next())
                    != Some("application/json")
                {
                    return Ok(error(415, "Expected application/json"));
                }
                let Ok(body) = Limited::new(req.into_body(), 1024 * 1024).collect().await else {
                    return Ok(error(413, "Body too large"));
                };
                let Ok(mut payload) = serde_json::from_slice::<Value>(&body.to_bytes()) else {
                    return Ok(error(400, "Invalid JSON"));
                };
                let Some(id) = payload.get("id").and_then(Value::as_str).map(str::to_owned) else {
                    return Ok(error(400, "Missing tool id"));
                };
                if !self.allowed.contains(&id) {
                    return Ok(error(403, "Tool not enabled"));
                }
                let input = payload["input"].take();
                if !input.is_object() {
                    return Ok(error(400, "input must be an object"));
                }
                match crate::mcp::call(&self.root, &mut db, &id, input).await {
                    Ok(result) => Ok(reply(200, result)),
                    Err(_) => Ok(error(
                        502,
                        "MCP request failed. Check effects before retrying.",
                    )),
                }
            }
            _ => Ok(error(404, "Unknown route")),
        }
    }
}

pub async fn serve(root: PathBuf, args: Args) -> Result<()> {
    let token = std::env::var("UTH_API_TOKEN").context("Set UTH_API_TOKEN for this process")?;
    ensure!(
        token.len() >= 32 && token.bytes().all(|c| c.is_ascii_graphic()),
        "Use a random token of at least 32 printable characters"
    );
    ensure!(
        !args.mcp || args.all_mcp || !args.allowed.is_empty(),
        "Specify --allow ID or --all-mcp"
    );
    let db = catalog::open(&root)?;
    for id in &args.allowed {
        ensure!(
            catalog::get(&db, id)?["kind"] == "mcp",
            "Only MCP tools can be enabled"
        );
    }
    drop(db);
    let listener = TcpListener::bind(("127.0.0.1", args.port)).await?;
    let host = listener.local_addr()?.to_string();
    println!("http://{host}");
    let api = Rc::new(Api {
        gateway: args
            .mcp
            .then(|| mcp::gateway(root.clone(), &args.allowed, args.all_mcp)),
        root,
        host,
        bearer: format!("Bearer {token}"),
        allowed: args.allowed,
    });
    // SQLite handles stay on this thread. Slow peers must not block independent lookups.
    LocalSet::new()
        .run_until(async move {
            let slots = std::sync::Arc::new(tokio::sync::Semaphore::new(32));
            loop {
                let permit = slots.clone().acquire_owned().await?;
                let (socket, _) = listener.accept().await?;
                let state = api.clone();
                let service = service_fn(move |req| {
                    let api = state.clone();
                    async move {
                        Ok::<_, Infallible>(
                            api.dispatch(req)
                                .await
                                .unwrap_or_else(|_| error(500, "Catalog access failed")),
                        )
                    }
                });
                spawn_local(async move {
                    let _guard = permit;
                    let connection = http1::Builder::new()
                        .keep_alive(false)
                        .serve_connection(TokioIo::new(socket), service);
                    let _ = tokio::time::timeout(Duration::from_secs(75), connection).await;
                });
            }
        })
        .await
}
