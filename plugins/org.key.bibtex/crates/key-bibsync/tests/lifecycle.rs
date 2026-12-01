//! Turning org.key.bibtex off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance, so its auto-export
//! watcher stops and no file is written, its commands are refused, the rest of the library
//! keeps working, its links and export targets stay, and turning it on restores all of it.
//! (Main's .bib sync timer stops with the plugin's main half, tested in disable.test.tsx.)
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
    assert!(registry.manifest("org.key.bibtex").is_some(), "the package's manifest sits beside the first-party ones");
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

/// The kernel refuses the plugin's actions while it is off, the rest of the library still
/// runs, and turning it on lets them through again.
fn kernel_round_trip(id: &str, first: &str, actions: &[&str], others: &[&str]) {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, first, w.clone()), (Some(Route::Desktop), Some(id.into()), "allow".into()));
    k.disable(id).unwrap();
    assert_eq!(k.registry.state(id), Some(PluginState::Disabled));
    for action in actions {
        assert_eq!(decide(&mut k, action, w.clone()).2, "plugin_disabled", "{action}");
    }
    for action in others {
        assert_eq!(decide(&mut k, action, w.clone()).2, "allow", "{action}");
    }
    k.enable(id).unwrap();
    assert_eq!(decide(&mut k, first, w).2, "allow");
}
use std::time::{Duration, Instant};

#[test]
fn the_kernel_refuses_bib_files_and_auto_exports_while_it_is_off() {
    kernel_round_trip(
        "org.key.bibtex",
        "library.bibFile.list",
        &["library.bibFile.list", "library.bibFile.sync", "library.autoExport.targets", "library.autoExport.run"],
        &["library.summary.get", "library.bibliography.history"],
    );
}

/// Every citation-key action, which the core citations plugin owns (the layer map,
/// docs/architecture/plugins.md §1): BibTeX files being off refuses none of them.
const CITATION_KEY_ACTIONS: [&str; 8] = [
    "library.citationKey.get",
    "library.citationKey.sources",
    "library.citationKey.set",
    "library.citationKey.pin",
    "library.citationKey.regenerate",
    "library.citationKey.pattern",
    "library.citationKey.setPattern",
    "library.citationKey.preview",
];

#[test]
fn citation_keys_are_the_core_citations_plugins_and_work_while_bibtex_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    k.disable("org.key.bibtex").unwrap();
    for action in CITATION_KEY_ACTIONS {
        let (route, owner, verdict) = decide(&mut k, action, w.clone());
        assert_eq!(owner.as_deref(), Some("org.key.citations"), "{action}");
        assert_eq!(route, Some(Route::Desktop), "{action}");
        assert_ne!(verdict, "plugin_disabled", "{action}");
    }
    assert_eq!(decide(&mut k, "library.autoExport.targets", w.clone()).2, "plugin_disabled");
    k.enable("org.key.bibtex").unwrap();
    for action in CITATION_KEY_ACTIONS {
        assert_eq!(decide(&mut k, action, w.clone()).1.as_deref(), Some("org.key.citations"), "{action}");
    }
}

/// Waits up to `limit` for `done`.
fn eventually(limit: Duration, done: impl Fn() -> bool) -> bool {
    let start = Instant::now();
    while start.elapsed() < limit {
        if done() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    done()
}

#[test]
fn the_host_stops_the_watcher_refuses_commands_and_keeps_links_and_exports() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let files = tempfile::tempdir().unwrap();
    let bib = files.path().join("refs.bib");
    std::fs::write(&bib, "@article{hopper1952,\n  title = {The Education of a Computer},\n  author = {Hopper, Grace},\n  year = {1952}\n}\n").unwrap();
    let plugins = Plugins::new(vec![key_bibsync::plugin()], Host::new(store.clone()));
    let run = |command: &str, args: Value| plugins.dispatch(command, &args).unwrap();
    let link = run("store_bib_link", json!({"path": bib, "collectionId": null})).unwrap();
    assert!(link["id"].is_string(), "{link}");
    let source = key_biblio::export::sources(&store, &Default::default()).unwrap()[0].id.clone();
    let auto = files.path().join("auto.bib");
    run("store_autoexport_save", json!({"target": {"id": "", "collectionId": null, "path": auto, "format": "bibtex"}})).unwrap();
    assert!(std::fs::read_to_string(&auto).unwrap().contains("Education of a Computer"));
    let volume = |v: &str| {
        let mut patch = serde_json::Map::new();
        patch.insert("volume".into(), json!(v));
        store.update_source(&source, &patch).unwrap();
    };
    let exported = |v: &str| std::fs::read_to_string(&auto).unwrap().contains(&format!("volume = {{{v}}}"));
    // On: the watcher rewrites the file once the library has settled.
    volume("7");
    assert!(eventually(Duration::from_secs(15), || exported("7")), "the watcher exports a change");

    plugins.set_disabled(&["org.key.bibtex".into()]);
    assert_eq!(run("store_bib_links", json!({})), Err("BibTeX files is turned off in Settings › Plugins".into()));
    for command in ["store_bib_sync", "store_autoexport_targets", "store_autoexport_run"] {
        assert!(run(command, json!({})).is_err(), "{command}");
    }
    assert!(plugins.prepare("library.autoExport.run", json!({"workspaceId": "w1"})).unwrap().is_err());
    assert!(plugins.dispatch("store_citation_key", &json!({"id": source})).is_none(), "the library's citation keys stay the host's");
    volume("8");
    assert!(!eventually(Duration::from_secs(6), || exported("8")), "no file is written while it is off");
    assert_eq!(key_bibsync::bibsync::links(&store).unwrap().len(), 1, "its links stay, dormant");
    assert_eq!(key_bibsync::autoexport::targets(&store).unwrap().len(), 1, "its exports stay, dormant");

    plugins.set_disabled(&[]);
    assert_eq!(run("store_bib_links", json!({})).unwrap()["links"].as_array().unwrap().len(), 1);
    assert!(eventually(Duration::from_secs(15), || exported("8")), "the watcher runs again and catches up");
}
