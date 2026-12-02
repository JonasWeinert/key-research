//! Turning org.key.library off and on again (docs/architecture/plugin-packages.md §32,
//! "Disabling"): the kernel refuses its actions, the workspace host refuses its commands,
//! everything that is not the library keeps working (search, notes, databases, the content
//! store's other commands), its sources, collections and tags stay on disk, and turning it on
//! restores all of it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins, Store};
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    let library = registry.manifest("org.key.library").expect("the package's manifest sits beside the first-party ones");
    assert_eq!(serde_json::to_value(&library.layer).unwrap(), json!("app"));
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
fn the_kernel_refuses_library_actions_while_the_library_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    let source = json!({"workspaceId": "w1", "id": "s"});
    assert_eq!(decide(&mut k, "library.source.get", source.clone()), (Some(Route::Desktop), Some("org.key.library".into()), "allow".into()));

    assert_eq!(k.disable("org.key.library").unwrap(), vec!["org.key.library".to_string()]);
    assert_eq!(k.registry.state("org.key.library"), Some(PluginState::Disabled));
    for (action, params) in [
        ("library.source.get", source.clone()),
        ("library.summary.get", w.clone()),
        ("library.source.selection", json!({"workspaceId": "w1", "ids": ["s"]})),
        ("library.source.trash", json!({"workspaceId": "w1", "ids": ["s"]})),
        ("library.source.tag", json!({"workspaceId": "w1", "ids": ["s"], "add": ["t"]})),
        ("library.collection.list", w.clone()),
        ("library.collection.create", json!({"workspaceId": "w1", "name": "Reading"})),
        ("library.collection.setMembership", json!({"workspaceId": "w1", "collectionId": "c", "ids": ["s"]})),
        ("link.highlightUses", json!({"workspaceId": "w1", "sourceId": "s", "highlightId": "h"})),
    ] {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: notes, databases.
    assert_eq!(decide(&mut k, "note.list", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "database.open", json!({"workspaceId": "w1", "databaseId": "db"})).2, "allow");

    assert_eq!(k.enable("org.key.library").unwrap(), vec!["org.key.library".to_string()]);
    assert_eq!(decide(&mut k, "library.source.get", source).2, "allow");
}

#[test]
fn the_host_refuses_the_library_commands_and_keeps_its_sources() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_library_app::plugin()], Host::new(store.clone()));
    let run = |plugins: &Plugins, name: &str, params: Value| {
        let call = plugins.prepare(name, params).unwrap().map_err(|e| format!("{e:?}"))?;
        plugins.dispatch(call.command, &call.args).unwrap()
    };
    let created = plugins.dispatch("store_create", &json!({"source": {"kind": "article", "title": "Sleep study"}})).unwrap().unwrap();
    let id = created["id"].as_str().unwrap().to_string();
    let collection = run(&plugins, "library.collection.create", json!({"workspaceId": "w1", "name": "Reading"})).unwrap();
    assert_eq!(run(&plugins, "library.source.get", json!({"workspaceId": "w1", "id": id})).unwrap()["title"], "Sleep study");

    plugins.set_disabled(&["org.key.library".into()]);
    assert_eq!(plugins.dispatch("store_source", &json!({"id": id})), Some(Err("Library is turned off in Settings › Plugins".into())));
    for command in ["store_sources", "store_summary", "store_create", "store_update", "store_trash", "store_bulk_tag", "store_tag_index", "store_collections", "store_collection_create", "store_membership", "store_highlight_uses"] {
        assert!(plugins.dispatch(command, &json!({"id": id})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("library.source.get", json!({"workspaceId": "w1", "id": id})).unwrap().is_err());
    // The host sends them to the package, off or on, rather than answering them itself.
    assert!(!plugins.answers("store_sources") && plugins.claims("store_sources"));
    // What is not the library's stays the host's (its records, notes, status, undo).
    assert!(!plugins.claims("store_status") && !plugins.claims("store_undo") && !plugins.claims("store_note_save") && !plugins.claims("store_ui_get"));
    // Its data stays: the source and the collection, in the content store.
    assert_eq!(store.source(&id).unwrap().unwrap().title(), "Sleep study");
    assert_eq!(store.collections().unwrap().len(), 1);

    plugins.set_disabled(&[]);
    assert_eq!(run(&plugins, "library.source.get", json!({"workspaceId": "w1", "id": id})).unwrap()["title"], "Sleep study");
    assert_eq!(run(&plugins, "library.collection.list", json!({"workspaceId": "w1"})).unwrap()[0]["id"], collection["id"]);
}
