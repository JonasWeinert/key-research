//! Turning org.key.search off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions and drops its index job, the workspace host stops its instance
//! (the indexer ends) and refuses its commands, everything else keeps working (the library,
//! notes, the library's status), its index stays on disk, dormant, and turning it on restores
//! all of it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins};
use key_store::{ChunkInput, SourceInput, Store};
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    let search = registry.manifest("org.key.search").expect("the package's manifest sits beside the first-party ones");
    assert_eq!(serde_json::to_value(&search.layer).unwrap(), json!("core"));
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

/// Whether the ledger holds search's `index` job (the activity monitor's rows list each job).
fn index_job(k: &Kernel) -> bool {
    let activity = serde_json::to_value(k.scheduler.activity(0)).unwrap();
    let rows = activity["rows"].as_array().cloned().unwrap_or_default();
    rows.iter().any(|r| r["plugin"] == "org.key.search" && r["jobs"].as_array().is_some_and(|jobs| jobs.iter().any(|j| j["id"] == "index")))
}

/// No model downloads from tests.
fn no_model() {
    // SAFETY: set before any indexer starts in this test binary; every test sets the same value.
    unsafe { std::env::set_var("KEY_INDEX_EMBEDDINGS", "0") };
}

#[test]
fn the_kernel_refuses_search_actions_and_drops_its_job_while_search_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "library.find", json!({"workspaceId": "w1", "text": "sleep"})), (Some(Route::Desktop), Some("org.key.search".into()), "allow".into()));
    // The deprecated names alias the package's actions.
    assert_eq!(decide(&mut k, "library.index.status", w.clone()).1.as_deref(), Some("org.key.search"));
    assert!(index_job(&k), "the manifest's index job is on the ledger");

    k.disable("org.key.search").unwrap();
    assert_eq!(k.registry.state("org.key.search"), Some(PluginState::Disabled));
    for (action, params) in [
        ("library.find", json!({"workspaceId": "w1", "text": "sleep"})),
        ("search.index.status", w.clone()),
        ("search.index.control", json!({"workspaceId": "w1", "action": "pause"})),
        ("search.index.prioritize", json!({"workspaceId": "w1", "ids": ["s"], "reason": "opened"})),
        ("search.index.run", w.clone()),
        ("search.analysis.get", json!({"workspaceId": "w1", "id": "s"})),
        ("search.analysis.options", w.clone()),
        ("library.index.status", w.clone()),
    ] {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    assert!(k.scheduler.account("org.key.search").is_none(), "no job is woken for it");
    // The rest of the app: the library, its status, notes and the citations keep running.
    assert_eq!(decide(&mut k, "library.status.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.source.list", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "note.list", w.clone()).2, "allow");

    k.enable("org.key.search").unwrap();
    assert_eq!(decide(&mut k, "library.find", json!({"workspaceId": "w1", "text": "sleep"})).2, "allow");
    assert!(index_job(&k));
}

#[test]
fn the_host_stops_search_refuses_its_commands_and_keeps_the_index() {
    no_model();
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_search::plugin()], Host::new(store.clone()));
    // Indexing paused, so the indexer leaves the hand-made passage (a source with no file) alone.
    plugins.dispatch("store_index_control", &json!({"action": "pause"})).unwrap().unwrap();
    let mut fields = serde_json::Map::new();
    fields.insert("title".into(), json!("Sleep spindles and memory"));
    let source = store.insert_source(SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap();
    let passage = ChunkInput { text: "Sleep spindles help consolidate declarative memory overnight.".into(), ..Default::default() };
    store.replace_chunks(&source.id, &[passage]).unwrap();
    let search = |plugins: &Plugins| plugins.dispatch("store_search", &json!({"text": "spindles", "mode": "keyword"}));
    let found = search(&plugins).unwrap().unwrap();
    assert!(found.to_string().contains("consolidate declarative memory"), "{found}");
    let state = plugins.dispatch("search_index_state", &Value::Null).unwrap().unwrap();
    assert_eq!(state["paused"], true);

    plugins.set_disabled(&["org.key.search".into()]);
    assert_eq!(search(&plugins).unwrap(), Err("Search is turned off in Settings › Plugins".into()));
    for command in ["store_find", "store_index_control", "store_index_priority", "store_analysis", "store_markdown", "store_reanalyze", "store_analysis_options", "search_index_status", "search_index_wake", "search_index_note"] {
        assert!(plugins.dispatch(command, &json!({"id": source.id, "action": "pause"})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("library.find", json!({"workspaceId": "w1", "text": "x"})).unwrap().is_err());
    // The host's bridge sees it as off: it asks only what a package that is on answers.
    assert!(!plugins.answers("search_index_wake"));
    assert!(plugins.dispatch("store_sources", &json!({})).is_none(), "the library is not the plugin's");
    // The index stays on disk, dormant: the store still finds the passage by its words.
    let query: key_store::SearchQuery = serde_json::from_value(json!({"text": "spindles", "mode": "keyword"})).unwrap();
    assert!(serde_json::to_string(&store.search(&query, None).unwrap()).unwrap().contains("consolidate declarative memory"));

    plugins.set_disabled(&[]);
    assert!(search(&plugins).unwrap().unwrap().to_string().contains("consolidate declarative memory"));
    assert!(plugins.answers("search_index_wake"));
}

/// Without the host's seams (a store on its own) the search everywhere says why it cannot run,
/// and indexing's status reads as idle.
#[test]
fn without_the_hosts_seams_find_is_unavailable_and_indexing_reads_idle() {
    no_model();
    let dir = tempfile::tempdir().unwrap();
    let plugins = Plugins::new(vec![key_search::plugin()], Host::new(Store::open(dir.path()).unwrap()));
    assert_eq!(plugins.dispatch("store_find", &json!({"text": "x"})).unwrap(), Err("The library cannot be searched here".into()));
    let activity = plugins.dispatch("search_index_activity", &Value::Null).unwrap().unwrap();
    assert_eq!((activity["busy"].as_bool(), activity["vectors"].as_i64()), (Some(false), Some(0)));
}

/// A host's `pdf.text` seam over PDFs that each hold one page of text.
fn one_page_pdfs(text: &'static str) -> key_plugin::Service {
    std::sync::Arc::new(move |method: &str, _args: &Value| {
        let page = json!({"page": 0, "chars": text.chars().map(|c| json!({"value": c.to_string()})).collect::<Vec<_>>()});
        Ok(match method {
            "open" => json!({"id": "doc", "pages": 1}),
            "page" => page,
            "documentInfo" => json!({"title": null, "metadata": [], "pages": [page], "pageCount": 1}),
            _ => Value::Null,
        })
    })
}

/// A PDF added while Search is off waits, unread and unidentified; turned on again, Search
/// reads it and attaches the DOI it carries (which queues its metadata lookup).
#[test]
fn turned_on_again_search_catches_up_on_pdfs_added_while_it_was_off() {
    no_model();
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join(".key")).unwrap();
    let text = one_page_pdfs("Utility of a Deep-Learning Algorithm\nJAMA Cardiol. 2021;6(6):624-632. doi:10.1001/jamacardio.2021.0185");
    let plugins = Plugins::new(vec![key_search::plugin()], Host::new(store.clone()).provide("pdf.text", text));
    plugins.set_disabled(&["org.key.search".into()]);

    let path = dir.path().join("jama.pdf");
    std::fs::write(&path, "%PDF-1.7 jama").unwrap();
    let input = serde_json::from_value(json!({"kind": "pdf", "title": "jama", "filePath": path, "indexStatus": "pending"})).unwrap();
    let pdf = store.insert_source(input).unwrap();
    // The host's wake while off is refused; nothing reads the PDF.
    assert!(plugins.dispatch("search_index_wake", &Value::Null).unwrap().is_err());
    std::thread::sleep(std::time::Duration::from_millis(500));
    let waiting = store.source(&pdf.id).unwrap().unwrap();
    assert_eq!((waiting.index_status.as_str(), waiting.field("doi")), ("pending", None));

    // Turned on: the host wakes indexing (backend.rs, plugins_state), which starts it again.
    plugins.set_disabled(&[]);
    plugins.dispatch("search_index_wake", &Value::Null).unwrap().unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
    let read = loop {
        let source = store.source(&pdf.id).unwrap().unwrap();
        if source.index_status == "ready" || std::time::Instant::now() > deadline {
            break source;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    };
    assert_eq!(read.index_status, "ready");
    assert_eq!(read.field("doi"), Some("10.1001/jamacardio.2021.0185"));
    assert_eq!(read.field("enrichStatus"), Some("pending"), "its metadata lookup is queued");
    let query: key_store::SearchQuery = serde_json::from_value(json!({"text": "Deep-Learning", "mode": "keyword"})).unwrap();
    assert!(serde_json::to_string(&store.search(&query, None).unwrap()).unwrap().contains(&pdf.id));
    plugins.stop_all();
}
