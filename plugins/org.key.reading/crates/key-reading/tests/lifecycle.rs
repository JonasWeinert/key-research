//! Turning org.key.reading off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance and refuses its
//! commands, the library keeps working (its lists still read the shared reading rows), the
//! reading state stays, dormant, and turning it on restores all of it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins};
use key_store::{ListQuery, SourceInput, Store};
use serde_json::{Map, Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest("org.key.reading").is_some(), "the package's manifest sits beside the first-party ones");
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
fn the_kernel_refuses_reading_actions_while_it_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    let get = json!({"workspaceId": "w1", "id": "s"});
    assert_eq!(decide(&mut k, "library.reading.get", get.clone()), (Some(Route::Desktop), Some("org.key.reading".into()), "allow".into()));

    k.disable("org.key.reading").unwrap();
    assert_eq!(k.registry.state("org.key.reading"), Some(PluginState::Disabled));
    for (action, params) in [
        ("library.reading.get", get.clone()),
        ("library.reading.event", json!({"workspaceId": "w1", "id": "s", "kind": "open", "page": 0})),
        ("library.reading.set", json!({"workspaceId": "w1", "ids": ["s"], "status": "unread"})),
    ] {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library, its related sources and notes still run.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.source.list", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.relation.list", get.clone()).2, "allow");
    assert_eq!(decide(&mut k, "note.list", w.clone()).2, "allow");

    k.enable("org.key.reading").unwrap();
    assert_eq!(decide(&mut k, "library.reading.get", get).2, "allow");
}

#[test]
fn the_host_stops_reading_refuses_its_commands_and_keeps_the_reading_state() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let mut fields = Map::new();
    fields.insert("title".into(), json!("A paper"));
    fields.insert("pageCount".into(), json!(4));
    fields.insert("fileHash".into(), json!("paper-hash"));
    let id = store.insert_source(SourceInput { kind: "pdf".into(), fields, ..Default::default() }).unwrap().id;
    let plugins = Plugins::new(vec![key_reading::plugin()], Host::new(store.clone()));
    let run = |plugins: &Plugins, name: &str, params: Value| -> Result<Value, String> {
        let call = plugins.prepare(name, params).ok_or("not a package action")?.map_err(|e| format!("{e:?}"))?;
        plugins.dispatch(call.command, &call.args).ok_or("no package answered")?
    };
    let opened = run(&plugins, "library.reading.event", json!({"workspaceId": "w1", "id": "paper-hash", "kind": "open", "page": 1})).unwrap();
    assert_eq!(opened["status"], "reading");
    run(&plugins, "library.reading.set", json!({"workspaceId": "w1", "ids": [id], "status": "unread"})).unwrap();

    plugins.set_disabled(&["org.key.reading".into()]);
    for command in ["store_reading", "store_reading_event", "store_set_reading_status"] {
        assert_eq!(plugins.dispatch(command, &json!({"id": id, "ids": [id]})), Some(Err("Reading list is turned off in Settings › Plugins".into())), "{command}");
    }
    assert!(plugins.prepare("library.reading.get", json!({"workspaceId": "w1", "id": id})).unwrap().is_err());
    assert!(plugins.dispatch("store_related", &json!({"id": id})).is_none(), "related sources are the library's");
    // The state stays, dormant, and the library's lists still read it.
    let reading = store.reading(&id).unwrap();
    assert_eq!((reading.status.as_str(), reading.manual, reading.page), ("unread", true, Some(1)));
    let queued = store.list_sources(&ListQuery { scope: Some("toread".into()), ..Default::default() }).unwrap();
    assert_eq!(queued.items.len(), 1);

    plugins.set_disabled(&[]);
    let back = run(&plugins, "library.reading.get", json!({"workspaceId": "w1", "id": "paper-hash"})).unwrap();
    assert_eq!((back["status"].as_str(), back["manual"].as_bool(), back["pagesRead"].as_i64()), (Some("unread"), Some(true), Some(1)));
}
