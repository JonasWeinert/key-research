//! Turning org.key.review off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions (the host's and main's), the workspace host stops its
//! instance and refuses its commands and the library's journal hook, everything else keeps
//! working, its reviews stay on disk, and turning it on restores all of it.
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
    assert_eq!(decide(&mut k, "library.review.list", w.clone()), (Some(Route::Desktop), review.clone(), "allow".into()));
    // Its main part runs what only the app can do: AI suggestions and a full text's bytes.
    for action in ["library.review.aiSuggest", "library.review.aiExtract", "library.review.fulltextBytes"] {
        let (route, owner, _) = decide(&mut k, action, w.clone());
        assert_eq!((route, owner), (Some(Route::Main), review.clone()), "{action}");
    }

    k.disable("org.key.review").unwrap();
    assert_eq!(k.registry.state("org.key.review"), Some(PluginState::Disabled));
    for action in ["library.review.list", "library.review.decide", "library.review.prisma", "library.review.aiSuggest", "library.review.fulltextBytes"] {
        assert_eq!(decide(&mut k, action, w.clone()).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library and its sources still run.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.source.list", w.clone()).2, "allow");

    k.enable("org.key.review").unwrap();
    assert_eq!(decide(&mut k, "library.review.list", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.review.aiSuggest", w).0, Some(Route::Main));
}

#[test]
fn the_host_stops_review_refuses_its_commands_and_keeps_its_reviews() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_review::plugin()], Host::new(store.clone()));
    let created = plugins.dispatch("review_create", &json!({"name": "Movement and health", "ownerName": "Ana"})).unwrap().unwrap();
    let list = |plugins: &Plugins| plugins.dispatch("review_list", &json!({})).unwrap();
    assert_eq!(list(&plugins).unwrap()[0]["id"], created["reviewId"]);
    let stamp = plugins.prepare("library.review.stamp", json!({"workspaceId": "w1", "reviewId": created["reviewId"]})).unwrap().unwrap();
    assert_eq!(stamp.command, "review_stamp");
    assert!(plugins.answers("library_journal_step"), "the library's undo steps the review's side");

    plugins.set_disabled(&["org.key.review".into()]);
    assert_eq!(list(&plugins), Err("Systematic review is turned off in Settings › Plugins".into()));
    assert!(plugins.prepare("library.review.decide", json!({"workspaceId": "w1"})).unwrap().is_err());
    assert!(!plugins.answers("library_journal_step"), "the library's undo is its own while the review is off");
    assert!(dir.path().join("reviews.sqlite3").is_file(), "its reviews stay, dormant");

    plugins.set_disabled(&[]);
    assert_eq!(list(&plugins).unwrap()[0]["name"], "Movement and health");
}
