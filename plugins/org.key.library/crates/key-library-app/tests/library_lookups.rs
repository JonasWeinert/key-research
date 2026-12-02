// The lookups themselves (metadata.enrich, metadata.metrics.get) are org.key.metadata's: its
// tests/actions.rs.
mod common;
use common::{ErrorCode, prepare};
use serde_json::json;
#[test]
fn the_source_graph_prepares_its_exact_command() {
    for (name, command, args) in [
        (
            "library.source.graph",
            "store_source_graph",
            json!({"id":"source"}),
        ),
    ] {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(name, params).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
    }
}
#[test]
fn the_source_graph_rejects_invalid_envelopes() {
    for (name, mut params) in [
        ("library.source.graph", json!({"id":null})),
        ("library.source.graph", json!({"id":"s","focus":true})),
    ] {
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
