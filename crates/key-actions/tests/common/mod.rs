//! Shared checks for item 13's portable action tests.
#![allow(dead_code)]
use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};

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
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
}
