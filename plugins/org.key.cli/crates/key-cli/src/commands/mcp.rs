//! `key mcp`: Key's MCP server over stdio. It relays newline-delimited JSON-RPC between
//! stdin/stdout and Key's streamable HTTP endpoint (`POST /mcp`), as the Node `key-mcp`
//! launcher does, but needs no Node and uses this command line's stored token and workspace.

use crate::Ctx;
use crate::api::Client;
use crate::cli::Mcp;
use crate::error::Result;
use crate::http;
use serde_json::{Value, json};
use std::io::{BufRead, Read, Write};
use std::sync::{Arc, Mutex};

pub fn mcp(ctx: &mut Ctx, args: Mcp) -> Result<()> {
    if args.print_config {
        let exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| "key".into());
        let mut command = vec![json!("mcp")];
        if args.all_tools {
            command.push(json!("--all-tools"));
        }
        if let Some(workspace) = &ctx.global.workspace {
            command.extend([json!("--workspace"), json!(workspace)]);
        }
        let server = json!({"command": exe, "args": command});
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({"mcpServers": {"key": server}})).unwrap()
        );
        return Ok(());
    }
    let workspace = ctx.workspace()?;
    ctx.client()?;
    let client = Arc::new(ctx_client_clone(ctx)?);
    let stdout = Arc::new(Mutex::new(std::io::stdout()));
    eprintln!(
        "key mcp: serving workspace {workspace} from {}",
        client.endpoint.url()
    );
    let stdin = std::io::stdin();
    let mut handles = Vec::new();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let (client, stdout, workspace, all_tools) = (client.clone(), stdout.clone(), workspace.clone(), args.all_tools);
        // Each message is its own HTTP request, so a tool waiting for approval in Key doesn't
        // hold up pings or other calls.
        handles.push(std::thread::spawn(move || {
            relay(&client, &workspace, &line, &stdout, all_tools)
        }));
        handles.retain(|h| !h.is_finished());
    }
    for handle in handles {
        let _ = handle.join();
    }
    Ok(())
}

fn ctx_client_clone(ctx: &mut Ctx) -> Result<Client> {
    let client = ctx.client()?;
    Ok(Client {
        endpoint: client.endpoint.clone(),
        info: client.info.clone(),
        token: client.token.clone(),
        token_source: client.token_source,
    })
}

fn write_line(stdout: &Mutex<std::io::Stdout>, text: &str) {
    let mut out = stdout.lock().unwrap();
    let _ = writeln!(out, "{}", text.trim_end());
    let _ = out.flush();
}

/// A JSON-RPC error for a request that never reached Key (or that Key refused at the door).
pub fn rpc_error(message: &Value, text: &str) -> Option<String> {
    let id = message.get("id")?;
    Some(
        json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32000, "message": text}}).to_string(),
    )
}

fn relay(client: &Client, workspace: &str, line: &str, stdout: &Mutex<std::io::Stdout>, all_tools: bool) {
    let message: Value = match serde_json::from_str(line) {
        Ok(value) => value,
        Err(_) => {
            write_line(stdout, &json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "Parse error"}}).to_string());
            return;
        }
    };
    let response = match client.mcp(workspace, line.as_bytes(), all_tools) {
        Ok(response) => response,
        Err(error) => {
            if let Some(reply) = rpc_error(&message, &error.message) {
                write_line(stdout, &reply);
            }
            return;
        }
    };
    let status = response.status;
    let event_stream = http::header(&response.headers, "content-type")
        .is_some_and(|t| t.starts_with("text/event-stream"));
    let mut body = response.body;
    if event_stream {
        let mut parser = super::watch::SseParser::default();
        let mut text = String::new();
        loop {
            text.clear();
            match body.read_line(&mut text) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    if let Some(event) = parser.line(&text) {
                        write_line(stdout, &event.data);
                    }
                }
            }
        }
        return;
    }
    let mut bytes = Vec::new();
    let _ = body.read_to_end(&mut bytes);
    let text = String::from_utf8_lossy(&bytes).to_string();
    if status == 202 || text.trim().is_empty() {
        return;
    }
    let parsed: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if parsed.get("jsonrpc").is_some() || parsed.is_array() {
        write_line(stdout, &serde_json::to_string(&parsed).unwrap());
    } else if let Some(reply) = rpc_error(
        &message,
        parsed["error"]["message"]
            .as_str()
            .unwrap_or(&format!("Key answered HTTP {status}")),
    ) {
        write_line(stdout, &reply);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_only_for_requests() {
        assert_eq!(
            rpc_error(
                &json!({"jsonrpc": "2.0", "id": 3, "method": "tools/list"}),
                "Key isn't running"
            )
            .unwrap(),
            r#"{"jsonrpc":"2.0","id":3,"error":{"code":-32000,"message":"Key isn't running"}}"#
        );
        assert_eq!(
            rpc_error(
                &json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
                "x"
            ),
            None
        );
    }
}
