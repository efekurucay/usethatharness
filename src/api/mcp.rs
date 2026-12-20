use crate::{catalog, mcp};
use rmcp::{
    ErrorData, RoleServer, ServerHandler,
    model::{
        CallToolRequestParams, CallToolResponse, CallToolResult, ListToolsResult,
        PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool, ToolAnnotations,
    },
    service::RequestContext,
    transport::streamable_http_server::{
        StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
    },
};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    path::PathBuf,
    sync::Arc,
};

pub(super) type Gateway = StreamableHttpService<Arc<Hub>, LocalSessionManager>;

pub(super) struct Hub {
    root: PathBuf,
    allowed: Option<HashSet<String>>,
}

pub(super) fn gateway(root: PathBuf, ids: &[String], all: bool) -> Gateway {
    let hub = Arc::new(Hub {
        root,
        allowed: (!all).then(|| ids.iter().cloned().collect()),
    });
    StreamableHttpService::new(
        move || Ok(hub.clone()),
        Arc::new(LocalSessionManager::default()),
        StreamableHttpServerConfig::default()
            .with_legacy_session_mode(false)
            .with_json_response(true)
            .with_max_request_body_bytes(1024 * 1024),
    )
}

impl Hub {
    fn permits(&self, id: &str) -> bool {
        self.allowed.as_ref().is_none_or(|ids| ids.contains(id))
    }
}

impl ServerHandler for Hub {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
    }

    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let read = ToolAnnotations::new().read_only(true);
        let search = Tool::new("uth_search", "Find MCP tools by keyword or | separated alternatives. For inventory and counts omit query, set summaryOnly to true and report summary.total and summary.servers.", json!({
            "type":"object","properties":{"query":{"type":"string","maxLength":1024},"summaryOnly":{"type":"boolean"}}
        }).as_object().unwrap().clone()).with_annotations(read.clone());
        let describe = Tool::new(
            "uth_describe",
            "Get the input schema for an ID returned by uth_search before calling it.",
            json!({
                "type":"object","properties":{"id":{"type":"string"}},"required":["id"]
            })
            .as_object()
            .unwrap()
            .clone(),
        )
        .with_annotations(read);
        let call = Tool::new("uth_call", "Execute an MCP tool by ID. Supply input matching uth_describe. May have external side effects.", json!({
            "type":"object","properties":{"id":{"type":"string"},"input":{"type":"object","additionalProperties":true}},"required":["id","input"]
        }).as_object().unwrap().clone());
        Ok(ListToolsResult::with_all_items(vec![
            search, describe, call,
        ]))
    }

    async fn call_tool(
        &self,
        req: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let mut args = req.arguments.unwrap_or_default();
        let invalid = || ErrorData::invalid_params("Invalid arguments or unavailable tool", None);
        let failed = |_| ErrorData::internal_error("Catalog unavailable", None);
        let mut db = catalog::open(&self.root).map_err(failed)?;
        let result = match req.name.as_ref() {
            "uth_search" => {
                let terms = match args.get("query") {
                    None => vec![],
                    Some(Value::String(q)) if q.len() <= 1024 => {
                        catalog::alternatives(q).map_err(|_| invalid())?
                    }
                    _ => return Err(invalid()),
                };
                let entries = catalog::Scope::new(Some("mcp"), None)
                    .map_err(failed)?
                    .list(&db)
                    .map_err(failed)?;
                let summary_only = match args.get("summaryOnly") {
                    None => false,
                    Some(Value::Bool(value)) => *value,
                    _ => return Err(invalid()),
                };
                let mut servers = BTreeMap::<&str, usize>::new();
                let mut tools = Vec::new();
                for entry in &entries {
                    let id = entry["id"].as_str().unwrap();
                    if !self.permits(id) {
                        continue;
                    }
                    let description = entry["description"].as_str().unwrap();
                    if !terms.is_empty() {
                        let text = format!("{id} {description}").to_lowercase();
                        if !terms.iter().any(|term| text.contains(term)) {
                            continue;
                        }
                    }
                    *servers
                        .entry(entry["location"].as_str().unwrap())
                        .or_default() += 1;
                    if !summary_only {
                        tools.push(json!({"id":id,"description":description}));
                    }
                }
                let total = servers.values().sum::<usize>();
                let mut result = json!({"summary":{"total":total,"servers":servers}});
                if !summary_only {
                    result["tools"] = Value::Array(tools);
                }
                CallToolResult::structured(result)
            }
            "uth_describe" | "uth_call" => {
                let key = args.remove("id").ok_or_else(invalid)?;
                let id = key
                    .as_str()
                    .filter(|id| self.permits(id))
                    .ok_or_else(invalid)?;
                if req.name == "uth_describe" {
                    let mut entry = mcp::describe(&db, id).map_err(|_| invalid())?;
                    if entry["kind"] != "mcp" {
                        return Err(invalid());
                    }
                    CallToolResult::structured(entry["tool"].take())
                } else {
                    let input = args
                        .remove("input")
                        .filter(Value::is_object)
                        .ok_or_else(invalid)?;
                    let output = mcp::call(&self.root, &mut db, id, input)
                        .await
                        .map_err(|_| {
                            ErrorData::internal_error(
                                "Tool unavailable or failed. Check effects before retrying.",
                                None,
                            )
                        })?;
                    serde_json::from_value(output)
                        .map_err(|_| ErrorData::internal_error("Invalid tool response", None))?
                }
            }
            _ => return Err(invalid()),
        };
        Ok(result.into())
    }
}
