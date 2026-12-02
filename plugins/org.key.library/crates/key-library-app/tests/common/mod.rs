//! The library's typed actions as callers send them: each prepared against the package's manifest
//! (key_plugin's schema check), with the API key-actions' action tests used before the actions
//! moved here, so they read the same.
#![allow(dead_code)]
use serde_json::{Value, json};

pub use key_plugin::Prepared;

#[derive(Debug, PartialEq)]
pub enum ErrorCode {
    UnknownAction,
    InvalidParams,
}

#[derive(Debug)]
pub struct Error {
    pub code: ErrorCode,
    pub message: String,
}

/// A library action as its host command, or why it is refused before anything runs.
pub fn prepare(name: &str, params: Value) -> Result<Prepared, Error> {
    match key_plugin::prepare(&[key_library_app::plugin()], name, params) {
        None => Err(Error { code: ErrorCode::UnknownAction, message: format!("{name} is not the library's") }),
        Some(Ok(prepared)) => Ok(prepared),
        Some(Err(key_plugin::PrepareError::Invalid(message))) => Err(Error { code: ErrorCode::InvalidParams, message }),
    }
}

/// The package's action specs (its manifest's `contributes.actions`).
pub fn specs() -> Vec<Value> {
    key_library_app::plugin().specs()
}

/// Every valid call reaches its existing command with the original JSON, minus workspaceId.
pub fn exact(cases: &[(&str, &str, Value)]) {
    for (name, command, args) in cases {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(name, params).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, *command, "{name}");
        assert_eq!(&call.args, args, "{name}");
    }
}

pub fn rejected(cases: &[(&str, Value)]) {
    for (name, params) in cases {
        let mut params = params.clone();
        params["workspaceId"] = json!("one");
        assert_eq!(prepare(name, params).map(|_| ()).unwrap_err().code, ErrorCode::InvalidParams, "{name}");
    }
}
