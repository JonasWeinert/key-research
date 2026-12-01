//! Related sources' actions (reading status moved to org.key.reading's manifest:
//! plugins/org.key.reading/crates/key-reading/tests/actions.rs).
use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn call(name: &str, mut args: Value) -> key_actions::PreparedCall {
    args["workspaceId"] = json!("one");
    prepare(name, args).unwrap()
}
#[test]
fn related_actions_preserve_ids_and_exact_optional_values() {
    for (name, command, args) in [
        ("library.relation.list", "store_related", json!({"id":"a"})),
        (
            "library.relation.link",
            "store_link_related",
            json!({"a":"a","b":"b"}),
        ),
        (
            "library.relation.link",
            "store_link_related",
            json!({"a":"a","b":"b","linked":null}),
        ),
        (
            "library.relation.link",
            "store_link_related",
            json!({"a":"a","b":"b","linked":false}),
        ),
    ] {
        let actual = call(name, args.clone());
        assert_eq!(actual.workspace_id, "one");
        assert_eq!(actual.command, command);
        assert_eq!(actual.args, args);
    }
}
#[test]
fn related_actions_reject_malformed_inputs_before_dispatch() {
    for (name, args) in [
        ("library.relation.link", json!({"a":"a"})),
        ("library.relation.link", json!({"a":"a","b":"b","linked":0})),
    ] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
