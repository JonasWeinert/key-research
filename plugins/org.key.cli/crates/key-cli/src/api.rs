//! The local API client: discovery, the session (who this client is and what it may do),
//! the catalogue and action calls. Every call names its workspace explicitly.

use crate::connection::{self, AppInfo, Endpoint};
use crate::error::{self, Class, CliError, Result};
use crate::http::{self, Request, Streaming};
use crate::store::{self, TokenSource};
use serde_json::{Value, json};
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct Workspace {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug)]
pub struct Session {
    /// `{id, name, createdAt, grant}` as Key stores it (without the token digest).
    pub client: Value,
    pub workspaces: Vec<Workspace>,
}

impl Session {
    pub fn grant(&self) -> &Value {
        &self.client["grant"]
    }
    pub fn read_only(&self) -> bool {
        self.grant()["readOnly"].as_bool().unwrap_or(true)
    }
    pub fn preapproved_destructive(&self) -> bool {
        self.grant()["preapprovedDestructive"]
            .as_bool()
            .unwrap_or(false)
    }
    pub fn from_json(value: &Value) -> Result<Session> {
        let workspaces = value["workspaces"]
            .as_array()
            .map(|list| {
                list.iter()
                    .filter_map(|w| {
                        Some(Workspace {
                            id: w["id"].as_str()?.to_string(),
                            name: w["name"].as_str().unwrap_or_default().to_string(),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        if !value["client"].is_object() {
            return Err(CliError::failure("Key's session answer has no client"));
        }
        Ok(Session {
            client: value["client"].clone(),
            workspaces,
        })
    }
}

/// One catalogue entry, as `GET /v1/actions` lists it.
#[derive(Clone, Debug)]
pub struct Spec {
    pub name: String,
    pub title: String,
    pub description: String,
    pub target: String,
    pub mutates: bool,
    pub destructive: bool,
    pub params: Value,
    pub result: Value,
    pub raw: Value,
}

impl Spec {
    pub fn from_json(raw: &Value) -> Option<Spec> {
        Some(Spec {
            name: raw["name"].as_str()?.to_string(),
            title: raw["title"].as_str().unwrap_or_default().to_string(),
            description: raw["description"].as_str().unwrap_or_default().to_string(),
            target: raw["target"].as_str().unwrap_or_default().to_string(),
            mutates: raw["mutates"].as_bool().unwrap_or(true),
            destructive: raw["destructive"].as_bool().unwrap_or(false),
            params: raw
                .get("params")
                .cloned()
                .unwrap_or(json!({"type": "object"})),
            result: raw.get("result").cloned().unwrap_or(Value::Null),
            raw: raw.clone(),
        })
    }
    /// read, write or destructive.
    pub fn access(&self) -> &'static str {
        if self.destructive {
            "destructive"
        } else if self.mutates {
            "write"
        } else {
            "read"
        }
    }
    pub fn takes_workspace(&self) -> bool {
        self.params.pointer("/properties/workspaceId").is_some()
    }
    /// Key asks in its own UI for these, whatever the grant says (sealed OS seams).
    pub fn always_asks(&self) -> bool {
        self.name.starts_with("os.dialog.") || self.name.starts_with("os.drag.")
    }
}

pub fn parse_catalogue(value: &Value) -> Vec<Spec> {
    value["actions"]
        .as_array()
        .map(|list| list.iter().filter_map(Spec::from_json).collect())
        .unwrap_or_default()
}

#[derive(Clone)]
pub struct Client {
    pub endpoint: Endpoint,
    pub info: AppInfo,
    pub token: String,
    pub token_source: TokenSource,
}

/// Reads a JSON body; an empty or non-JSON body becomes null.
fn body_json(body: &[u8]) -> Value {
    serde_json::from_slice(body).unwrap_or(Value::Null)
}

/// The error for a non-2xx answer from Key.
pub fn answer_error(status: u16, body: &Value) -> CliError {
    let error = &body["error"];
    let code = error["code"].as_str().unwrap_or(match status {
        401 => "unauthorized",
        403 => "forbidden",
        404 => "not_found",
        _ => "http_error",
    });
    let message = error["message"]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| format!("Key answered HTTP {status}"));
    let mut error = error::from_api(status, code, &message);
    if status == 404 && code == "not_found" {
        error.hint = Some("This Key doesn't have that endpoint yet; update Key.".into());
    }
    error
}

impl Client {
    /// Finds Key, checks it answers, and loads this client's token.
    pub fn connect(url: Option<&str>, launch: bool, quiet: bool) -> Result<Client> {
        let (endpoint, info) = if launch {
            connection::launch(url, quiet)?
        } else {
            let endpoint = connection::discover(url)?;
            let info = connection::info(&endpoint)?;
            (endpoint, info)
        };
        let Some((token, token_source)) = store::load_token()? else {
            return Err(CliError::new(
                Class::Unauthorized,
                "no_token",
                "This command line isn't paired with Key yet",
            )
            .hint(
                "Run `key login`, or set KEY_API_TOKEN to a token from Key Settings → Local API.",
            ));
        };
        Ok(Client {
            endpoint,
            info,
            token,
            token_source,
        })
    }

    fn request(
        &self,
        method: &str,
        target: &str,
        body: Option<&Value>,
        timeout: Option<Duration>,
    ) -> Result<(u16, Value)> {
        let bytes = body.map(|b| serde_json::to_vec(b).unwrap());
        let request = Request {
            token: Some(&self.token),
            body: bytes.as_deref(),
            read_timeout: timeout,
            ..Request::new(method, target)
        };
        let response = http::send(self.endpoint.addr, &request).map_err(|e| match e.kind() {
            std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut => {
                CliError::new(Class::Failure, "timeout", "Key didn't answer in time")
            }
            _ => connection::not_running(&self.endpoint),
        })?;
        Ok((response.status, body_json(&response.body)))
    }

    pub fn session(&self) -> Result<Session> {
        let (status, body) =
            self.request("GET", "/v1/session", None, Some(Duration::from_secs(15)))?;
        if status != 200 {
            return Err(answer_error(status, &body));
        }
        Session::from_json(&body)
    }

    /// Forgets this client in Key (it disappears from Settings → Local API).
    pub fn revoke(&self) -> Result<()> {
        let (status, body) =
            self.request("DELETE", "/v1/session", None, Some(Duration::from_secs(15)))?;
        if status == 200 || status == 204 || status == 401 {
            return Ok(());
        }
        Err(answer_error(status, &body))
    }

    pub fn catalogue(&self, workspace: &str) -> Result<Vec<Spec>> {
        let target = format!("/v1/actions?workspaceId={}", http::encode(workspace));
        let (status, body) = self.request("GET", &target, None, Some(Duration::from_secs(30)))?;
        if status != 200 {
            return Err(answer_error(status, &body));
        }
        Ok(parse_catalogue(&body))
    }

    /// Runs an action and returns its result. Waits as long as Key takes, since a destructive
    /// action may wait for the person to allow it in Key.
    pub fn call(&self, workspace: &str, name: &str, params: &Value) -> Result<Value> {
        let target = format!(
            "/v1/actions/{}?workspaceId={}",
            http::encode(name),
            http::encode(workspace)
        );
        let (status, body) = self.request("POST", &target, Some(params), None)?;
        if body["ok"] == json!(true) {
            return Ok(body["result"].clone());
        }
        if body["ok"] == json!(false) {
            let error = &body["error"];
            return Err(error::from_api(
                status,
                error["code"].as_str().unwrap_or("execution_failed"),
                error["message"].as_str().unwrap_or("The action failed"),
            ));
        }
        Err(answer_error(status, &body))
    }

    pub fn events(&self, workspace: &str, last_id: Option<&str>) -> Result<Streaming> {
        let target = format!("/v1/events?workspaceId={}", http::encode(workspace));
        let mut request = Request {
            token: Some(&self.token),
            accept: "text/event-stream",
            read_timeout: None,
            ..Request::new("GET", &target)
        };
        if let Some(id) = last_id {
            request.extra.push(("Last-Event-ID", id.to_string()));
        }
        let stream = http::open(self.endpoint.addr, &request)
            .map_err(|_| connection::not_running(&self.endpoint))?;
        if stream.status != 200 {
            let mut body = Vec::new();
            let mut reader = stream.body;
            let _ = std::io::Read::read_to_end(&mut reader, &mut body);
            return Err(answer_error(stream.status, &body_json(&body)));
        }
        Ok(stream)
    }

    /// One MCP message to `POST /mcp` (stateless streamable HTTP).
    pub fn mcp(&self, workspace: &str, message: &[u8], all_tools: bool) -> Result<Streaming> {
        let target = format!("/mcp?workspaceId={}{}", http::encode(workspace), if all_tools { "&tools=all" } else { "" });
        let request = Request {
            token: Some(&self.token),
            body: Some(message),
            accept: "application/json, text/event-stream",
            read_timeout: None,
            ..Request::new("POST", &target)
        };
        http::open(self.endpoint.addr, &request)
            .map_err(|_| connection::not_running(&self.endpoint))
    }
}

/// `POST /v1/pair`: asks Key to pair a new client. Key shows the request with its code; the
/// person picks read-only or read and write, and this workspace or all of them.
pub fn pair(endpoint: &Endpoint, request: &Value) -> Result<Value> {
    let bytes = serde_json::to_vec(request).unwrap();
    let response = http::send(
        endpoint.addr,
        &Request {
            body: Some(&bytes),
            read_timeout: Some(Duration::from_secs(200)),
            ..Request::new("POST", "/v1/pair")
        },
    )
    .map_err(|e| match e.kind() {
        std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut => CliError::new(
            Class::Forbidden,
            "pairing_timeout",
            "No answer in Key; pairing timed out",
        ),
        _ => connection::not_running(endpoint),
    })?;
    let body = body_json(&response.body);
    match response.status {
        200 => Ok(body),
        404 if body["error"]["code"].as_str().is_none_or(|c| c == "not_found") => Err(CliError::new(Class::Failure, "pairing_unavailable", "This Key can't pair from the command line")
            .hint("Update Key, or add a client in Settings → Local API and run `key login --token-stdin`.")),
        status => Err(answer_error(status, &body)),
    }
}
