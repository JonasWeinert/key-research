//! Turning org.key.notes off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance and refuses its
//! commands, everything else keeps working, its notes stay (bodies, links and mentions intact,
//! still link targets by title), and turning it on restores all of it.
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
    let notes = registry.manifest("org.key.notes").expect("the package's manifest sits beside the first-party ones");
    assert_eq!(serde_json::to_value(&notes.layer).unwrap(), json!("core"));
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
fn the_kernel_refuses_note_actions_while_notes_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "note.list", w.clone()), (Some(Route::Desktop), Some("org.key.notes".into()), "allow".into()));

    k.disable("org.key.notes").unwrap();
    assert_eq!(k.registry.state("org.key.notes"), Some(PluginState::Disabled));
    for (action, params) in [
        ("note.list", w.clone()),
        ("note.get", json!({"workspaceId": "w1", "id": "n"})),
        ("note.save", json!({"workspaceId": "w1", "body": "x"})),
        ("note.metadata", json!({"workspaceId": "w1", "id": "n", "patch": {}})),
        ("note.delete", json!({"workspaceId": "w1", "id": "n"})),
        // The deprecated names reach the same actions.
        ("library.note.list", w.clone()),
    ] {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library, links, search and canvases still run.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "link.targets", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.canvas.list", w.clone()).2, "allow");

    k.enable("org.key.notes").unwrap();
    assert_eq!(decide(&mut k, "note.list", w).2, "allow");
}

#[test]
fn the_host_stops_notes_refuses_its_commands_and_keeps_its_notes() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_notes::plugin()], Host::new(store.clone()));
    let save = plugins.prepare("note.save", json!({"workspaceId": "w1", "title": "Sleep spindles", "body": "See [[Memory]] and [the source](key://source/s1)."})).unwrap().unwrap();
    let note = plugins.dispatch(save.command, &save.args).unwrap().unwrap();
    let list = |plugins: &Plugins| plugins.dispatch("store_notes", &json!({})).unwrap();
    assert_eq!(list(&plugins).unwrap()[0]["id"], note["id"]);

    plugins.set_disabled(&["org.key.notes".into()]);
    assert_eq!(list(&plugins), Err("Notes is turned off in Settings › Plugins".into()));
    for command in ["store_note", "store_note_save", "store_note_meta", "store_note_delete"] {
        assert!(plugins.dispatch(command, &json!({"id": note["id"], "body": "", "patch": {}})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("note.save", json!({"workspaceId": "w1", "body": "x"})).unwrap().is_err());
    assert!(plugins.dispatch("store_canvases", &json!({})).is_none(), "canvases are not the plugin's");
    // Its notes stay, dormant and untouched: the body verbatim, still link targets by title.
    let kept = store.note(note["id"].as_str().unwrap()).unwrap().unwrap();
    assert_eq!(kept.body, "See [[Memory]] and [the source](key://source/s1).");
    assert_eq!(store.link_targets("spindles", &["note".into()], 8).unwrap().len(), 1);

    plugins.set_disabled(&[]);
    assert_eq!(list(&plugins).unwrap()[0]["title"], "Sleep spindles");
}
