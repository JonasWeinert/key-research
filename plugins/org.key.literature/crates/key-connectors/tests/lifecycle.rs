//! Turning org.key.literature off and on again (docs/architecture/plugin-packages.md,
//! "Disabling"): the kernel refuses its actions and drops its scheduled update check, the
//! workspace host stops its instance and refuses its commands, everything else keeps working,
//! its saved searches stay on disk, and turning it on restores all of it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins};
use key_store::Store;
use serde_json::{Value, json};
use std::path::PathBuf;

const ID: &str = "org.key.literature";

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    assert!(registry.manifest(ID).is_some(), "the package's manifest sits beside the first-party ones");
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

/// Whether the ledger holds the connector update check (the activity monitor lists each job).
fn update_job(k: &Kernel) -> bool {
    let activity = serde_json::to_value(k.scheduler.activity(0)).unwrap();
    let rows = activity["rows"].as_array().cloned().unwrap_or_default();
    rows.iter().any(|r| r["plugin"] == ID && r["jobs"].as_array().is_some_and(|jobs| jobs.iter().any(|j| j["id"] == "checkUpdates")))
}

#[test]
fn the_kernel_refuses_literature_and_drops_its_job_while_it_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "literature.connector.list", w.clone()), (Some(Route::Desktop), Some(ID.into()), "allow".into()));
    assert!(update_job(&k), "the manifest's update check is on the ledger");

    k.disable(ID).unwrap();
    assert_eq!(k.registry.state(ID), Some(PluginState::Disabled));
    for action in ["literature.connector.list", "literature.search.start", "literature.result.list", "literature.saved.list", "literature.connector.check"] {
        assert_eq!(decide(&mut k, action, w.clone()).2, "plugin_disabled", "{action}");
    }
    assert!(k.scheduler.account(ID).is_none(), "no job is woken for it");
    // The rest of the app: the library still runs.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");

    k.enable(ID).unwrap();
    assert_eq!(decide(&mut k, "literature.connector.list", w).2, "allow");
    assert!(update_job(&k));
}

#[test]
fn the_host_stops_literature_refuses_its_commands_and_keeps_its_saved_searches() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_connectors::plugin()], Host::new(store));
    let save = plugins.prepare("literature.saved.save", json!({"workspaceId": "w1", "name": "Vaccine hesitancy", "connectors": ["pubmed"], "query": {"concepts": [{"terms": [{"text": "vaccine hesitancy"}]}]}})).unwrap().unwrap();
    assert_eq!(save.command, "db_saved_save");
    plugins.dispatch(save.command, &save.args).unwrap().unwrap();
    let list = |plugins: &Plugins| plugins.dispatch("db_saved_list", &json!({})).unwrap();
    assert_eq!(list(&plugins).unwrap()[0]["name"], "Vaccine hesitancy");
    assert!(list(&plugins).unwrap().as_array().unwrap().len() == 1);
    assert!(plugins.dispatch("db_connectors", &json!({})).unwrap().unwrap().as_array().unwrap().iter().any(|c| c["id"] == "pubmed"));

    plugins.set_disabled(&[ID.into()]);
    assert_eq!(list(&plugins), Err("Literature databases is turned off in Settings › Plugins".into()));
    assert!(plugins.dispatch("db_search_start", &json!({})).unwrap().is_err());
    assert!(plugins.prepare("literature.connector.list", json!({"workspaceId": "w1"})).unwrap().is_err());
    assert!(plugins.dispatch("store_sources", &json!({})).is_none(), "the library's commands are not the plugin's");
    assert!(dir.path().join("databases/saved.json").exists(), "its saved searches stay, dormant");

    plugins.set_disabled(&[]);
    assert_eq!(list(&plugins).unwrap()[0]["name"], "Vaccine hesitancy");
}

#[test]
fn typed_actions_are_checked_against_the_manifest() {
    let dir = tempfile::tempdir().unwrap();
    let plugins = Plugins::new(vec![key_connectors::plugin()], Host::new(Store::open(dir.path()).unwrap()));
    assert!(matches!(plugins.prepare("literature.result.list", json!({"workspaceId": "w1"})), Some(Err(_))), "runId is required");
    assert!(matches!(plugins.prepare("literature.result.list", json!({"workspaceId": "w1", "runId": "r", "extra": 1})), Some(Err(_))));
    let parsed = plugins.prepare("literature.query.parse", json!({"workspaceId": "w1", "text": "sleep AND memory"})).unwrap().unwrap();
    let tree = plugins.dispatch(parsed.command, &parsed.args).unwrap().unwrap();
    assert_eq!(tree["ok"], true);
    // Every manifest action names a command the instance answers.
    let manifest: Value = serde_json::from_str(key_connectors::plugin().manifest).unwrap();
    let actions: Vec<&str> = manifest["contributes"]["actions"].as_array().unwrap().iter().map(|a| a["name"].as_str().unwrap()).collect();
    assert_eq!(actions.len(), key_connectors::plugin().actions.len());
    for (action, command) in key_connectors::plugin().actions {
        assert!(actions.contains(action), "{action} is in the manifest");
        assert!(command.starts_with("db_"), "{command}");
    }
}
