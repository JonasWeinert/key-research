//! The reading list's typed actions (moved from key-actions' library_reading.rs): each prepares
//! its host command with the arguments the command always took, checked against the manifest.
use key_plugin::{Host, Plugins, Store};
use serde_json::{Value, json};

fn plugins() -> (tempfile::TempDir, Plugins) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, Plugins::new(vec![key_reading::plugin()], Host::new(store)))
}

#[test]
fn reading_actions_preserve_ids_hashes_and_exact_optional_values() {
    let (_dir, plugins) = plugins();
    for (name, command, args) in [
        ("library.reading.get", "store_reading", json!({"id":"hash-or-id"})),
        ("library.reading.event", "store_reading_event", json!({"id":"hash","kind":"open","page":0,"pageCount":3})),
        ("library.reading.event", "store_reading_event", json!({"id":"hash","kind":null,"page":-1,"pageCount":null})),
        ("library.reading.event", "store_reading_event", json!({"id":"hash","kind":"custom"})),
        ("library.reading.set", "store_set_reading_status", json!({"ids":["b","a","b"],"status":"unread"})),
        ("library.reading.set", "store_set_reading_status", json!({"ids":[],"status":"reading"})),
        ("library.reading.set", "store_set_reading_status", json!({"ids":[],"status":"read"})),
        ("library.reading.set", "store_set_reading_status", json!({"ids":["a"],"status":null})),
        ("library.reading.set", "store_set_reading_status", json!({"ids":["a"]})),
    ] {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = plugins.prepare(name, params).unwrap().unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command, "{name}");
        assert_eq!(call.args, args, "{name}");
    }
}

#[test]
fn reading_actions_reject_malformed_inputs_before_dispatch() {
    let (_dir, plugins) = plugins();
    for (name, args) in [
        ("library.reading.get", json!({"id":3})),
        ("library.reading.get", json!({"id":"a","current":true})),
        ("library.reading.event", json!({"id":"a","page":0.5})),
        ("library.reading.event", json!({"id":"a","pageCount":"3"})),
        ("library.reading.set", json!({"ids":["a"],"status":"finished"})),
        ("library.reading.set", json!({"ids":[false]})),
    ] {
        let mut params: Value = args;
        params["workspaceId"] = json!("one");
        assert!(plugins.prepare(name, params.clone()).unwrap().is_err(), "{name} {params}");
    }
}
