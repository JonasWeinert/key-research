use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn call(name: &str, mut params: Value) -> key_actions::PreparedCall {
    params["workspaceId"] = json!("one");
    prepare(name, params).unwrap()
}
#[test]
fn history_and_presentation_actions_preserve_defaults_and_arbitrary_json() {
    for (name, command) in [
        ("library.history.undo", "store_undo"),
        ("library.history.redo", "store_redo"),
        ("library.history.list", "store_journal"),
        ("library.index.status", "store_status"),
    ] {
        let p = call(name, json!({}));
        assert_eq!(p.command, command);
        assert_eq!(p.args, json!({}));
    }
    assert_eq!(
        call("library.history.list", json!({"limit":0})).args,
        json!({"limit":0})
    );
    assert_eq!(
        call("library.history.list", json!({"limit":null})).args,
        json!({})
    );
    for value in [
        Value::Null,
        json!(false),
        json!(0),
        json!(["note:a", "source:b"]),
        json!({"nested":{"x":null}}),
    ] {
        let actual = call(
            "library.ui.set",
            json!({"key":"sidebar.workspace","value":value}),
        );
        assert_eq!(actual.command, "store_ui_set");
        assert_eq!(
            actual.args,
            json!({"key":"sidebar.workspace","value":value})
        );
    }
    assert_eq!(
        call("library.ui.get", json!({"key":"sidebar.workspace"})).args,
        json!({"key":"sidebar.workspace"})
    );
}
#[test]
fn indexing_actions_preserve_operations_empty_ids_and_priority_reasons() {
    for action in ["pause", "resume", "retry_failed", "retry", "reindex"] {
        for ids in [None, Some(json!([])), Some(json!(["b", "a", "b"]))] {
            let mut args = json!({"action":action});
            if let Some(ids) = ids {
                args["ids"] = ids;
            }
            let p = call("library.index.control", args.clone());
            assert_eq!(p.command, "store_index_control");
            assert_eq!(p.args, args);
        }
    }
    for reason in ["visible", "selected", "opened"] {
        let args = json!({"ids":["b","a"],"reason":reason});
        let p = call("library.index.prioritize", args.clone());
        assert_eq!(p.command, "store_index_priority");
        assert_eq!(p.args, args);
    }
}
#[test]
fn controls_reject_invalid_input_before_dispatch() {
    for (name, args) in [
        ("library.history.undo", json!({"id":"s"})),
        ("library.history.list", json!({"limit":-1})),
        ("library.index.control", json!({"action":"stop"})),
        ("library.index.control", json!({"action":"retry","ids":[3]})),
        (
            "library.index.prioritize",
            json!({"ids":[],"reason":"current"}),
        ),
        ("library.ui.set", json!({"key":"sidebar"})),
        ("library.ui.get", json!({"key":3})),
        ("library.index.status", json!({"background":true})),
    ] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
