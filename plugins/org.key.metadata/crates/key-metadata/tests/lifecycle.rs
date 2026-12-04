//! Turning org.key.metadata off and on again (docs/architecture/plugin-packages.md,
//! "Disabling"): the kernel refuses its actions, the workspace host stops its instance (the
//! OpenAlex worker and the retraction recheck end) and refuses its commands, the rest of the
//! library keeps working, what lookups found stays on the sources (fields, notices), and turning
//! it on restores all of it.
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
    let manifest = registry.manifest("org.key.metadata").expect("the package's manifest sits beside the first-party ones");
    assert_eq!(serde_json::to_value(&manifest.layer).unwrap(), "core");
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

/// The ledger's jobs for the plugin (the activity monitor's rows list each job).
fn jobs(k: &Kernel) -> Vec<String> {
    let activity = serde_json::to_value(k.scheduler.activity(0)).unwrap();
    let rows = activity["rows"].as_array().cloned().unwrap_or_default();
    let row = rows.into_iter().find(|r| r["plugin"] == "org.key.metadata");
    let mut ids: Vec<String> = row.and_then(|r| r["jobs"].as_array().cloned()).unwrap_or_default().iter().filter_map(|j| j["id"].as_str().map(String::from)).collect();
    ids.sort();
    ids
}

fn metadata_actions() -> Vec<(&'static str, Value)> {
    vec![
        ("metadata.enrich", json!({"workspaceId": "w1", "ids": ["s"]})),
        ("metadata.metrics.get", json!({"workspaceId": "w1", "id": "s"})),
        ("metadata.person.refresh", json!({"workspaceId": "w1", "id": "p"})),
        ("metadata.venue.refresh", json!({"workspaceId": "w1", "id": "v"})),
        ("metadata.citationsByYear.get", json!({"workspaceId": "w1", "kind": "source", "id": "s"})),
        ("metadata.preview", json!({"workspaceId": "w1", "ids": ["s"]})),
        ("metadata.apply", json!({"workspaceId": "w1", "items": []})),
        ("metadata.published.add", json!({"workspaceId": "w1", "id": "s", "published": {"doi": "10.1/p"}})),
        ("metadata.retraction.list", json!({"workspaceId": "w1"})),
        ("metadata.retraction.markSeen", json!({"workspaceId": "w1"})),
        ("metadata.retraction.dismiss", json!({"workspaceId": "w1", "ids": ["s"]})),
        ("metadata.retraction.check", json!({"workspaceId": "w1", "ids": []})),
        ("library.scholarly.lookup", json!({"workspaceId": "w1", "resource": "10.1/x"})),
        ("metadata.lookups.run", json!({"workspaceId": "w1"})),
        ("metadata.retraction.recheck", json!({"workspaceId": "w1"})),
        ("metadata.icons.sweep", json!({"workspaceId": "w1"})),
    ]
}

#[test]
fn the_kernel_refuses_metadata_actions_while_it_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "metadata.retraction.list", w.clone()), (Some(Route::Desktop), Some("org.key.metadata".into()), "allow".into()));
    // The lookups and the retraction recheck are the kernel scheduler's jobs: shown in the
    // activity monitor, paused there, run now when the plugin asks.
    assert_eq!(jobs(&k), ["icons", "lookups", "retractions"]);
    assert_eq!(k.run_job_now("org.key.metadata", "lookups"), Ok(true));

    k.disable("org.key.metadata").unwrap();
    assert_eq!(k.registry.state("org.key.metadata"), Some(PluginState::Disabled));
    for (action, params) in metadata_actions() {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    assert!(k.scheduler.account("org.key.metadata").is_none(), "no job is woken for it");
    assert!(k.run_job_now("org.key.metadata", "lookups").is_err());
    // The rest of the app: the library (its pages of people and journals, saving a page), notes.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.person.get", json!({"workspaceId": "w1", "id": "p"})).2, "allow");
    assert_eq!(decide(&mut k, "library.source.graph", json!({"workspaceId": "w1", "id": "s"})).2, "allow");
    assert_eq!(decide(&mut k, "library.source.importUrl", json!({"workspaceId": "w1", "url": "https://example.org/a"})).2, "allow");
    assert_eq!(decide(&mut k, "note.list", w).2, "allow");

    k.enable("org.key.metadata").unwrap();
    for (action, params) in metadata_actions() {
        assert_ne!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    assert_eq!(jobs(&k), ["icons", "lookups", "retractions"]);
}

#[test]
fn the_host_stops_metadata_refuses_its_commands_and_keeps_what_it_found() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_metadata::plugin()], Host::new(store.clone()));
    let source = store.insert_source(serde_json::from_value(json!({"kind": "reference", "title": "Flagged", "doi": "10.5555/flagged"})).unwrap()).unwrap().id;
    // What a lookup found before: a retraction flag on the source's shared row.
    store.update_source(&source, &serde_json::from_value(json!({"retracted": 1})).unwrap()).unwrap();
    let summary = |plugins: &Plugins| plugins.dispatch("store_retractions", &json!({})).unwrap();
    assert_eq!(summary(&plugins).unwrap()["flagged"], 1);
    let dismiss = plugins.prepare("metadata.retraction.dismiss", json!({"workspaceId": "w1", "ids": [source], "dismissed": false})).unwrap().unwrap();
    assert!(plugins.dispatch(dismiss.command, &dismiss.args).unwrap().is_ok());

    plugins.set_disabled(&["org.key.metadata".into()]);
    assert!(!plugins.is_enabled("org.key.metadata"));
    for command in ["store_retractions", "store_enrich", "store_refresh_metadata", "metadata_wake", "metadata_direct_pdf", "metadata_icon_capture", "store_openalex_extra"] {
        let refused = plugins.dispatch(command, &json!({})).expect("still claimed while off").unwrap_err();
        assert_eq!(refused, "Metadata is turned off in Settings › Plugins", "{command}");
    }
    assert!(matches!(plugins.prepare("metadata.enrich", json!({"workspaceId": "w1", "ids": []})), Some(Err(_))));
    // Dormant: the source keeps its flag and the rest of its metadata.
    let kept = store.source(&source).unwrap().unwrap();
    assert_eq!((kept.title(), kept.field("doi")), ("Flagged", Some("10.5555/flagged")));
    assert_eq!(kept.fields.get("retracted").and_then(Value::as_i64), Some(1));

    plugins.set_disabled(&[]);
    assert_eq!(summary(&plugins).unwrap()["flagged"], 1);
    let pdf = plugins.dispatch("metadata_direct_pdf", &json!({"url": "https://arxiv.org/abs/1706.03762v7"})).unwrap().unwrap();
    assert_eq!(pdf, "https://arxiv.org/pdf/1706.03762v7");
}
