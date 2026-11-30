use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn call(name: &str, mut args: Value) -> key_actions::PreparedCall {
    args["workspaceId"] = json!("one");
    prepare(name, args).unwrap()
}
#[test]
fn reading_and_related_actions_preserve_ids_hashes_and_exact_optional_values() {
    for (name, command, args) in [
        (
            "library.reading.get",
            "store_reading",
            json!({"id":"hash-or-id"}),
        ),
        (
            "library.reading.event",
            "store_reading_event",
            json!({"id":"hash","kind":"open","page":0,"pageCount":3}),
        ),
        (
            "library.reading.event",
            "store_reading_event",
            json!({"id":"hash","kind":null,"page":-1,"pageCount":null}),
        ),
        (
            "library.reading.event",
            "store_reading_event",
            json!({"id":"hash","kind":"custom"}),
        ),
        (
            "library.reading.set",
            "store_set_reading_status",
            json!({"ids":["b","a","b"],"status":"unread"}),
        ),
        (
            "library.reading.set",
            "store_set_reading_status",
            json!({"ids":[],"status":"reading"}),
        ),
        (
            "library.reading.set",
            "store_set_reading_status",
            json!({"ids":[],"status":"read"}),
        ),
        (
            "library.reading.set",
            "store_set_reading_status",
            json!({"ids":["a"],"status":null}),
        ),
        (
            "library.reading.set",
            "store_set_reading_status",
            json!({"ids":["a"]}),
        ),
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
fn reading_and_related_actions_reject_malformed_inputs_before_dispatch() {
    for (name, args) in [
        ("library.reading.get", json!({"id":3})),
        ("library.reading.get", json!({"id":"a","current":true})),
        ("library.reading.event", json!({"id":"a","page":0.5})),
        ("library.reading.event", json!({"id":"a","pageCount":"3"})),
        (
            "library.reading.set",
            json!({"ids":["a"],"status":"finished"}),
        ),
        ("library.reading.set", json!({"ids":[false]})),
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
