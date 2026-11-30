//! The canvas's typed actions (moved from key-actions' library_canvases.rs): each prepares its
//! host command with the arguments the command always took, checked against the manifest.
use key_plugin::{Host, Plugins, Store};
use serde_json::json;

fn plugins() -> (tempfile::TempDir, Plugins) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, Plugins::new(vec![key_canvas::plugin()], Host::new(store)))
}

#[test]
fn canvas_actions_prepare_exact_existing_commands_and_arguments() {
    let (_dir, plugins) = plugins();
    for (name, command, args) in [
        ("library.canvas.list", "store_canvases", json!({})),
        ("library.canvas.get", "store_canvas", json!({"id":"c"})),
        ("library.canvas.delete", "store_canvas_delete", json!({"id":"c"})),
        // Omission, null and present fields reach the save handler unchanged.
        ("library.canvas.save", "store_canvas_save", json!({"id":"c","title":"Map"})),
        ("library.canvas.save", "store_canvas_save", json!({"id":"c","doc":{"version":1,"nodes":[{"id":"n"}],"edges":[]}})),
        ("library.canvas.save", "store_canvas_save", json!({"id":null,"title":"","doc":{"version":1,"nodes":[],"edges":[]}})),
        ("library.canvas.save", "store_canvas_save", json!({})),
        ("library.canvas.create", "store_canvas_create", json!({})),
        ("library.canvas.create", "store_canvas_create", json!({"title":null})),
        ("library.canvas.create", "store_canvas_create", json!({"title":"Plan"})),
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
fn create_is_the_blank_document_every_new_canvas_starts_from() {
    let (_dir, plugins) = plugins();
    let blank = json!({"version":1,"nodes":[],"edges":[]});
    for (args, title) in [(json!({}), ""), (json!({"title":null}), ""), (json!({"title":"Plan"}), "Plan")] {
        let created = plugins.dispatch("store_canvas_create", &args).unwrap().unwrap();
        assert_eq!((created["title"].clone(), created["doc"].clone()), (json!(title), blank.clone()));
    }
    assert_eq!(plugins.dispatch("store_canvases", &json!({})).unwrap().unwrap().as_array().unwrap().len(), 3);
}

#[test]
fn canvas_actions_reject_open_envelopes_and_aggregate_scopes() {
    let (_dir, plugins) = plugins();
    for (name, mut params) in [
        ("library.canvas.list", json!({"all":true})),
        ("library.canvas.get", json!({})),
        ("library.canvas.get", json!({"id":1})),
        ("library.canvas.delete", json!({"ids":["c"]})),
        ("library.canvas.save", json!({"id":"c","body":""})),
        ("library.canvas.save", json!({"title":3})),
        ("library.canvas.create", json!({"doc":{}})),
        ("library.canvas.create", json!({"id":"c"})),
    ] {
        params["workspaceId"] = json!("one");
        assert!(plugins.prepare(name, params).unwrap().is_err(), "{name}");
    }
    assert!(plugins.prepare("library.canvas.list", json!({"workspaceId":"all"})).unwrap().is_err());
}
