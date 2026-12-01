//! Notes' typed actions (moved from key-actions' notes.rs): each prepares its host command with
//! the arguments the command always took, checked against the manifest, and bodies stay verbatim.
use key_plugin::{Host, Plugins, Store};
use serde_json::{Value, json};

fn plugins() -> (tempfile::TempDir, Store, Plugins) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, store.clone(), Plugins::new(vec![key_notes::plugin()], Host::new(store)))
}

fn call(plugins: &Plugins, name: &str, mut params: Value) -> (String, Value) {
    params["workspaceId"] = json!("one");
    let call = plugins.prepare(name, params).unwrap().unwrap();
    assert_eq!(call.workspace_id, "one");
    (call.command.to_string(), call.args)
}

#[test]
fn notes_keep_bodies_verbatim_and_route_to_their_commands() {
    let (_dir, _store, plugins) = plugins();
    for body in ["", "\n", "# Heading\n\nBody with  double spaces\n", "{\"type\":\"doc\",\"content\":[]}", "é 🦀 \\cite{x}\r\n"] {
        assert_eq!(call(&plugins, "note.save", json!({"body":body})), ("store_note_save".into(), json!({"body":body})));
        let full = json!({"id":"note","sourceId":"s","title":"","body":body});
        assert_eq!(call(&plugins, "note.save", full.clone()).1, full);
    }
    assert_eq!(call(&plugins, "note.list", json!({})), ("store_notes".into(), json!({})));
    assert_eq!(call(&plugins, "note.list", json!({"sourceId":"s"})).1, json!({"sourceId":"s"}));
    let patch = json!({"fields":{"year":null},"properties":{"flag":false},"appearance":{"icon":"🌱"}});
    assert_eq!(call(&plugins, "note.metadata", json!({"id":"n","patch":patch})), ("store_note_meta".into(), json!({"id":"n","patch":patch})));
    for (name, command) in [("note.get", "store_note"), ("note.delete", "store_note_delete")] {
        assert_eq!(call(&plugins, name, json!({"id":"n"})), (command.into(), json!({"id":"n"})));
    }
}

#[test]
fn notes_reject_invalid_bodies_and_untyped_fields() {
    let (_dir, _store, plugins) = plugins();
    for mut params in [json!({}), json!({"body":null}), json!({"body":[]}), json!({"body":"x","sourceId":false}), json!({"body":"x","byHand":true})] {
        params["workspaceId"] = json!("one");
        assert!(plugins.prepare("note.save", params.clone()).unwrap().is_err(), "{params}");
    }
}

#[test]
fn notes_save_read_update_and_delete_on_the_store() {
    let (_dir, store, plugins) = plugins();
    let run = |name: &str, params: Value| {
        let (command, args) = call(&plugins, name, params);
        plugins.dispatch(&command, &args).unwrap().unwrap()
    };
    // Null and omitted fields mean the same: a new standalone note.
    let note = run("note.save", json!({"id":null,"sourceId":null,"title":null,"body":"See [[Sleep]]"}));
    let id = note["id"].as_str().unwrap().to_string();
    assert_eq!(note["title"], "");
    assert_eq!(run("note.get", json!({"id":id}))["body"], "See [[Sleep]]");
    assert_eq!(run("note.list", json!({})).as_array().unwrap().len(), 1);
    let renamed = run("note.save", json!({"id":id,"title":"Plan","body":"See [[Sleep]]"}));
    assert_eq!(renamed["title"], "Plan");
    let meta = run("note.metadata", json!({"id":id,"patch":{"appearance":{"icon":"🌱"}}}));
    assert_eq!(meta["body"], "See [[Sleep]]");
    assert_eq!(run("note.delete", json!({"id":id})), Value::Null);
    assert_eq!(run("note.get", json!({"id":id})), Value::Null);
    assert!(store.standalone_notes().unwrap().is_empty());
}
