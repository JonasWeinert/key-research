use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn links_preserve_explicit_kinds_filters_order_and_defaults() {
    for (name, command, args) in [
        (
            "link.get",
            "store_links",
            json!({"kind":"source","id":"s"}),
        ),
        (
            "link.get",
            "store_links",
            json!({"kind":"unknown-kind","id":"s"}),
        ),
        ("link.targets", "store_link_targets", json!({})),
        (
            "link.targets",
            "store_link_targets",
            json!({"text":null,"kinds":null,"limit":null}),
        ),
        (
            "link.targets",
            "store_link_targets",
            json!({"text":"  %_ ","kinds":["record","note","record","future-kind"],"limit":0}),
        ),
        (
            "link.targets",
            "store_link_targets",
            json!({"text":"","kinds":[],"limit":8}),
        ),
        (
            "link.highlightUses",
            "store_highlight_uses",
            json!({"sourceId":"s","highlightId":"h"}),
        ),
    ] {
        let call = prepare(name, params(args.clone())).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
    }
}
#[test]
fn links_reject_implicit_scopes_and_invalid_query_types() {
    for (name, args) in [
        ("link.get", json!({"kind":"source"})),
        ("link.get", json!({"kind":null,"id":"s"})),
        (
            "link.get",
            json!({"kind":"source","id":"s","anchor":"page:2"}),
        ),
        ("link.targets", json!({"text":3})),
        ("link.targets", json!({"kinds":[1]})),
        ("link.targets", json!({"limit":-1})),
        ("link.targets", json!({"limit":0.5})),
        ("link.targets", json!({"current":true})),
        ("link.highlightUses", json!({"sourceId":"s"})),
        (
            "link.highlightUses",
            json!({"sourceId":"s","highlightId":"h","text":"quote"}),
        ),
    ] {
        assert_eq!(
            prepare(name, params(args)).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
#[test]
fn link_schemas_are_read_only_and_close_the_workspace_envelope() {
    let catalogue = key_actions::desktop_catalogue();
    catalogue.validate().unwrap();
    let specs: Vec<_> = catalogue
        .actions
        .iter()
        .filter(|s| s.name.starts_with("link."))
        .collect();
    assert_eq!(specs.len(), 3);
    for spec in specs {
        assert!(!spec.mutates);
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
    }
}
