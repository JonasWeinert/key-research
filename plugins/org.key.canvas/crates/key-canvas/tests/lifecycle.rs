//! Turning org.key.canvas off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance and refuses its
//! commands, everything else keeps working, its canvases stay (still link targets by title),
//! and turning it on restores all of it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins};
use key_store::Store;
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest("org.key.canvas").is_some(), "the package's manifest sits beside the first-party ones");
    Kernel::new(registry, Audit::memory(), None)
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    let call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params})).unwrap();
    let d = k.decide(call);
    let verdict = match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    };
    (d.route, d.owner, verdict)
}

#[test]
fn the_kernel_refuses_canvas_actions_while_it_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "library.canvas.list", w.clone()), (Some(Route::Desktop), Some("org.key.canvas".into()), "allow".into()));

    k.disable("org.key.canvas").unwrap();
    assert_eq!(k.registry.state("org.key.canvas"), Some(PluginState::Disabled));
    for (action, params) in [
        ("library.canvas.list", w.clone()),
        ("library.canvas.get", json!({"workspaceId": "w1", "id": "c"})),
        ("library.canvas.create", w.clone()),
        ("library.canvas.save", json!({"workspaceId": "w1", "id": "c", "title": "Plan"})),
        ("library.canvas.delete", json!({"workspaceId": "w1", "id": "c"})),
    ] {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library, notes and links still run.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "note.list", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "link.targets", w.clone()).2, "allow");

    k.enable("org.key.canvas").unwrap();
    assert_eq!(decide(&mut k, "library.canvas.list", w).2, "allow");
}

#[test]
fn the_host_stops_canvas_refuses_its_commands_and_keeps_its_canvases() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_canvas::plugin()], Host::new(store.clone()));
    let create = plugins.prepare("library.canvas.create", json!({"workspaceId": "w1", "title": "Research map"})).unwrap().unwrap();
    let canvas = plugins.dispatch(create.command, &create.args).unwrap().unwrap();
    let list = |plugins: &Plugins| plugins.dispatch("store_canvases", &json!({})).unwrap();
    assert_eq!(list(&plugins).unwrap()[0]["id"], canvas["id"]);

    plugins.set_disabled(&["org.key.canvas".into()]);
    assert_eq!(list(&plugins), Err("Canvas is turned off in Settings › Plugins".into()));
    for command in ["store_canvas", "store_canvas_save", "store_canvas_create", "store_canvas_delete"] {
        assert!(plugins.dispatch(command, &json!({"id": canvas["id"]})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("library.canvas.save", json!({"workspaceId": "w1", "id": "c"})).unwrap().is_err());
    assert!(plugins.dispatch("store_note", &json!({})).is_none(), "notes are not the plugin's");
    // Its canvases stay, dormant: still in the store and found as link targets by title.
    assert_eq!(store.canvases().unwrap().len(), 1);
    assert_eq!(store.link_targets("research", &["canvas".into()], 8).unwrap().len(), 1);

    plugins.set_disabled(&[]);
    assert_eq!(list(&plugins).unwrap()[0]["title"], "Research map");
}
