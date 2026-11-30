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
            "library.source.enrich",
            "store_enrich",
            json!({"ids":["b","a","b"]}),
        ),
        ("library.source.enrich", "store_enrich", json!({"ids":[]})),
        ("library.source.refresh", "store_refresh", json!({"id":"s"})),
        (
            "library.source.refresh",
            "store_refresh",
            json!({"id":"p","force":null}),
        ),
        (
            "library.source.refresh",
            "store_refresh",
            json!({"id":"v","force":false}),
        ),
        (
            "library.source.refresh",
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
        if name == "library.source.refresh" {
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
        ("library.source.enrich", json!({"ids":[3]})),
        ("library.source.enrich", json!({"ids":[],"current":true})),
        ("library.source.refresh", json!({})),
        ("library.source.refresh", json!({"kind":3,"id":"s"})),
        ("library.source.refresh", json!({"id":"s","force":1})),
    ] {
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
