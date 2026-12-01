// The typed `fill.*` actions as callers see them: prepared against the package's manifest
// (key_plugin::prepare), with the catalogue's specs from the same manifest. These tests moved
// from key-actions with the actions; this keeps their vocabulary.
#![allow(dead_code)]
use serde_json::Value;

#[derive(Debug, PartialEq)]
pub enum ErrorCode {
    InvalidParams,
    UnknownAction,
}

#[derive(Debug)]
pub struct Error {
    pub code: ErrorCode,
    pub message: String,
}

#[derive(Debug)]
pub struct Call {
    pub workspace_id: String,
    pub command: &'static str,
    pub args: Value,
}

pub fn prepare(name: &str, params: Value) -> Result<Call, Error> {
    match key_plugin::prepare(&[key_fill::plugin()], name, params) {
        None => Err(Error { code: ErrorCode::UnknownAction, message: name.into() }),
        Some(Err(key_plugin::PrepareError::Invalid(message))) => Err(Error { code: ErrorCode::InvalidParams, message }),
        Some(Ok(p)) => Ok(Call { workspace_id: p.workspace_id, command: p.command, args: p.args }),
    }
}

pub struct Spec {
    pub name: String,
    pub mutates: bool,
    pub params: Value,
    pub result: Value,
}

pub struct Catalogue {
    pub actions: Vec<Spec>,
}

impl Catalogue {
    /// Every spec names a closed object of parameters that requires the workspace.
    pub fn validate(&self) -> Result<(), String> {
        for spec in &self.actions {
            if spec.params["type"] != "object" || spec.params["additionalProperties"] != false || spec.params["required"][0] != "workspaceId" {
                return Err(format!("{}: parameters must be a closed object requiring workspaceId", spec.name));
            }
        }
        Ok(())
    }
}

pub fn desktop_catalogue() -> Catalogue {
    let actions = key_fill::plugin()
        .specs()
        .into_iter()
        .map(|s| Spec { name: s["name"].as_str().unwrap_or_default().into(), mutates: s["mutates"] == true, params: s["params"].clone(), result: s["result"].clone() })
        .collect();
    Catalogue { actions }
}
