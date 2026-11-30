//! Turning org.key.review off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance and refuses its
//! commands, everything else keeps working, its reviews (the spec records and the databases)
//! stay in the store, and turning it on restores all of it.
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
    assert!(registry.manifest("org.key.review").is_some(), "the package's manifest sits beside the first-party ones");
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
fn the_kernel_routes_review_actions_and_refuses_them_while_it_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    let review = Some("org.key.review".to_string());
    for action in ["review.list", "review.decide", "review.rob.answer", "review.analysis.run", "review.output.insert"] {
        let (route, owner, _) = decide(&mut k, action, w.clone());
        assert_eq!((route, owner), (Some(Route::Desktop), review.clone()), "{action}");
    }
    assert_eq!(decide(&mut k, "review.list", w.clone()).2, "allow");

    k.disable("org.key.review").unwrap();
    assert_eq!(k.registry.state("org.key.review"), Some(PluginState::Disabled));
    for action in ["review.list", "review.decide", "review.prisma", "review.rob.tools", "review.output.render"] {
        assert_eq!(decide(&mut k, action, w.clone()).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library and its databases still run.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.source.list", w.clone()).2, "allow");

    k.enable("org.key.review").unwrap();
    assert_eq!(decide(&mut k, "review.list", w).2, "allow");
}

#[test]
fn the_host_stops_review_refuses_its_commands_and_keeps_its_reviews() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_review::plugin()], Host::new(store.clone()));
    let created = plugins.dispatch("review_create", &json!({"title": "Movement and health", "ownerName": "Ana"})).unwrap().unwrap();
    let records = created["databases"]["records"].as_str().unwrap().to_string();
    let list = |plugins: &Plugins| plugins.dispatch("review_list", &json!({})).unwrap();
    assert_eq!(list(&plugins).unwrap()[0]["id"], created["id"]);
    let prepared = plugins.prepare("review.prisma", json!({"workspaceId": "w1", "reviewId": created["id"]})).unwrap().unwrap();
    assert_eq!(prepared.command, "review_prisma");

    plugins.set_disabled(&["org.key.review".into()]);
    assert_eq!(list(&plugins), Err("Systematic review is turned off in Settings › Plugins".into()));
    assert!(plugins.prepare("review.decide", json!({"workspaceId": "w1"})).unwrap().is_err());
    // Its data stays, dormant: the records database and the spec record.
    assert!(store.database(&records).unwrap().is_some());
    let plugin = key_store::plugin_data::PluginId::new("org.key.review").unwrap();
    assert_eq!(store.list_plugin_records(&plugin, "reviews", None, None, None, &key_store::plugin_data::NoUpgrader).unwrap().records.len(), 1);

    plugins.set_disabled(&[]);
    assert_eq!(list(&plugins).unwrap()[0]["title"], "Movement and health");
}
