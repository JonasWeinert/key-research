use key_actions::{ErrorCode, prepare};
use serde_json::json;
#[test]
fn lookups_preserve_order_duplicates_and_optional_refresh_flags() {
    for (name, command, args) in [
        (
            "library.source.graph",
            "store_source_graph",
            json!({"id":"source"}),
        ),
        (
            "metadata.enrich",
            "store_enrich",
            json!({"ids":["b","a","b"]}),
        ),
        ("metadata.enrich", "store_enrich", json!({"ids":[]})),
        ("metadata.metrics.get", "store_refresh", json!({"id":"s"})),
        (
            "metadata.metrics.get",
            "store_refresh",
            json!({"id":"p","force":null}),
        ),
        (
            "metadata.metrics.get",
            "store_refresh",
            json!({"id":"v","force":false}),
        ),
        (
            "metadata.metrics.get",
            "store_refresh",
            json!({"id":"s","force":true}),
        ),
    ] {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(name, params).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        let mut expected = args;
        if name == "metadata.metrics.get" {
            expected["kind"] = json!("source");
        }
        assert_eq!(call.args, expected);
    }
}
#[test]
fn lookups_reject_invalid_envelopes_without_queuing_work() {
    for (name, mut params) in [
        ("library.source.graph", json!({"id":null})),
        ("library.source.graph", json!({"id":"s","focus":true})),
        ("metadata.enrich", json!({"ids":[3]})),
        ("metadata.enrich", json!({"ids":[],"current":true})),
        ("metadata.metrics.get", json!({})),
        ("metadata.metrics.get", json!({"kind":3,"id":"s"})),
        ("metadata.metrics.get", json!({"id":"s","force":1})),
    ] {
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
