use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn call(name: &str, mut params: Value) -> key_actions::PreparedCall {
    params["workspaceId"] = json!("one");
    prepare(name, params).unwrap()
}
#[test]
fn history_and_presentation_actions_preserve_defaults_and_arbitrary_json() {
    for (name, command) in [
        ("history.undo", "store_undo"),
        ("history.redo", "store_redo"),
        ("history.list", "store_journal"),
        ("library.status.get", "store_status"),
    ] {
        let p = call(name, json!({}));
        assert_eq!(p.command, command);
        assert_eq!(p.args, json!({}));
    }
    assert_eq!(
        call("history.list", json!({"limit":0})).args,
        json!({"limit":0})
    );
    assert_eq!(
        call("history.list", json!({"limit":null})).args,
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
            "workspace.uiState.set",
            json!({"key":"sidebar.workspace","value":value}),
        );
        assert_eq!(actual.command, "store_ui_set");
        assert_eq!(
            actual.args,
            json!({"key":"sidebar.workspace","value":value})
        );
    }
    assert_eq!(
        call("workspace.uiState.get", json!({"key":"sidebar.workspace"})).args,
        json!({"key":"sidebar.workspace"})
    );
}
#[test]
fn history_v2_actions_route_to_the_store() {
    let pin = call("history.pin", json!({"seq":4,"pinned":true}));
    assert_eq!((pin.command, pin.args.clone()), ("store_history_pin", json!({"seq":4,"pinned":true})));
    assert_eq!(call("history.settings.get", json!({})).command, "store_history_settings_get");
    assert_eq!(call("history.stats", json!({})).command, "store_history_stats");
    let set = call("history.settings.set", json!({"keepDays":null,"maxBytes":1024,"compactAfterDays":30}));
    assert_eq!(
        (set.command, set.args.clone()),
        ("store_history_settings_set", json!({"keepDays":null,"maxBytes":1024,"compactAfterDays":30}))
    );
    for (name, args) in [
        ("history.pin", json!({"seq":4})),
        ("history.settings.set", json!({"keepDays":30,"maxBytes":null})),
        ("history.settings.set", json!({"keepDays":0,"maxBytes":null,"compactAfterDays":30})),
        ("history.stats", json!({"all":true})),
    ] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert!(key_actions::prepare(name, params).is_err(), "{name}");
    }
    assert!(key_actions::is_destructive("history.settings.set"));
}
#[test]
fn history_list_pages_by_cursor_and_rollback_routes_to_the_store() {
    assert_eq!(call("history.list", json!({"before":42,"limit":10})).args, json!({"limit":10,"before":42}));
    assert_eq!(call("history.list", json!({"before":null})).args, json!({}));
    let rollback = call("history.rollback", json!({"seq":4}));
    assert_eq!((rollback.command, rollback.args.clone()), ("store_history_rollback", json!({"seq":4,"sourceId":null,"force":false})));
    let scoped = call("history.rollback", json!({"seq":4,"sourceId":"s1","force":true}));
    assert_eq!(scoped.args, json!({"seq":4,"sourceId":"s1","force":true}));
    for args in [json!({}), json!({"seq":"4"}), json!({"seq":4,"fields":["title"]})] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert!(key_actions::prepare("history.rollback", params).is_err());
    }
    // Flagged as history.revert is: it writes, and is not on the destructive list.
    let spec = key_actions::desktop_catalogue().actions.into_iter().find(|a| a.name == "history.rollback").unwrap();
    assert!(spec.mutates);
    assert!(!key_actions::is_destructive("history.rollback") && !key_actions::is_destructive("history.revert"));
}
#[test]
fn controls_reject_invalid_input_before_dispatch() {
    for (name, args) in [
        ("history.undo", json!({"id":"s"})),
        ("history.list", json!({"limit":-1})),
        ("workspace.uiState.set", json!({"key":"sidebar"})),
        ("workspace.uiState.get", json!({"key":3})),
        ("library.status.get", json!({"background":true})),
    ] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
