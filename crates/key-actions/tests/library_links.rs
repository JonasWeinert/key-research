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
            "library.links.get",
            "store_links",
            json!({"kind":"source","id":"s"}),
        ),
        (
            "library.links.get",
            "store_links",
            json!({"kind":"unknown-kind","id":"s"}),
        ),
        ("library.links.targets", "store_link_targets", json!({})),
        (
            "library.links.targets",
            "store_link_targets",
            json!({"text":null,"kinds":null,"limit":null}),
        ),
        (
            "library.links.targets",
            "store_link_targets",
            json!({"text":"  %_ ","kinds":["record","note","record","future-kind"],"limit":0}),
        ),
        (
            "library.links.targets",
            "store_link_targets",
            json!({"text":"","kinds":[],"limit":8}),
        ),
        (
            "library.links.highlightUses",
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
        ("library.links.get", json!({"kind":"source"})),
        ("library.links.get", json!({"kind":null,"id":"s"})),
        (
            "library.links.get",
            json!({"kind":"source","id":"s","anchor":"page:2"}),
        ),
        ("library.links.targets", json!({"text":3})),
        ("library.links.targets", json!({"kinds":[1]})),
        ("library.links.targets", json!({"limit":-1})),
        ("library.links.targets", json!({"limit":0.5})),
        ("library.links.targets", json!({"current":true})),
        ("library.links.highlightUses", json!({"sourceId":"s"})),
        (
            "library.links.highlightUses",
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
        .filter(|s| s.name.starts_with("library.links."))
        .collect();
    assert_eq!(specs.len(), 3);
    for spec in specs {
        assert!(!spec.mutates);
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
    }
}
