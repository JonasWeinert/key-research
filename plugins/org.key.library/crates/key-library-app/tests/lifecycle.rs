//! Turning org.key.library off and on again (docs/architecture/plugin-packages.md §32,
//! "Disabling"): the kernel refuses its actions, the workspace host refuses its commands (the
//! Inbox, entity pages, hygiene, formulas, properties, export, entries and the source move among
//! them) and its instance stops (the duplicate counter, the export watcher), everything that is
//! not the library keeps working (the kernel's links, highlights, records, documents and file
//! storage, search, notes, databases), its sources, collections, tags and Inbox stay on disk, and
//! turning it on restores all of it.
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
        ("library.source.list", w.clone()),
        ("library.source.update", json!({"workspaceId": "w1", "ids": ["s"], "edit": {"patch": {"title": "T"}}})),
        ("library.tag.list", w.clone()),
        ("library.inbox.items", w.clone()),
        ("library.person.get", json!({"workspaceId": "w1", "id": "p"})),
        ("library.duplicate.summary", w.clone()),
        ("database.formula.catalog", w.clone()),
        ("library.property.list", w.clone()),
        ("library.property.setValue", json!({"workspaceId": "w1", "hash": "h", "name": "Done", "value": true})),
        ("library.export.markdown.status", w.clone()),
        ("library.fileMirror.get", w.clone()),
        ("library.source.ingest", json!({"workspaceId": "w1", "candidate": {"title": "T"}})),
        ("library.entries.list", w.clone()),
    ] {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    // The kernel's own, which the reader, notes, databases, Office, Files and the web clipper use
    // whatever is on: the link graph, highlights, the status bar, records, documents and file storage.
    for (action, params) in [
        ("link.get", json!({"workspaceId": "w1", "kind": "source", "id": "s"})),
        ("library.status.get", w.clone()),
        ("library.record.list", w.clone()),
        ("library.document.get", json!({"workspaceId": "w1", "id": "d"})),
        ("library.import.files", json!({"workspaceId": "w1", "paths": ["/tmp/a.pdf"]})),
        ("library.source.attachFile", json!({"workspaceId": "w1", "id": "s", "path": "/tmp/a.pdf"})),
    ] {
        let (_, owner, verdict) = decide(&mut k, action, params);
        assert_eq!((owner.as_deref(), verdict.as_str()), (Some("org.key.kernel"), "allow"), "{action}");
    }
    // Highlights are org.key.annotations', which stays on with the library off.
    let (_, owner, verdict) = decide(&mut k, "annotation.highlight.list", json!({"workspaceId": "w1", "hash": "h"}));
    assert_eq!((owner.as_deref(), verdict.as_str()), (Some("org.key.annotations"), "allow"));
    // Adding a web page by its address is the web plugin's, on the clipper's path.
    assert_eq!(decide(&mut k, "library.source.importUrl", json!({"workspaceId": "w1", "url": "https://example.org"})).1.as_deref(), Some("org.key.web"));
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
    let work = json!({"title": "Spindles and memory", "doi": "10.1/spindles", "authors": ["Ana Ruiz"], "year": 2026});
    assert_eq!(run(&plugins, "library.inbox.save", json!({"workspaceId": "w1", "work": work})).unwrap()["state"], "inbox");

    plugins.set_disabled(&["org.key.library".into()]);
    assert_eq!(plugins.dispatch("store_source", &json!({"id": id})), Some(Err("Library is turned off in Settings › Plugins".into())));
    for command in [
        "store_sources", "store_summary", "store_create", "store_update", "store_trash", "store_bulk_tag", "store_tag_index", "store_collections", "store_collection_create", "store_membership", "store_highlight_uses",
        // The Inbox (and its old feeds_ names), entity pages, hygiene and formulas.
        "inbox_items", "inbox_save", "inbox_counts", "feeds_items", "store_person", "store_relation_map", "store_tag_plan", "store_edit", "store_duplicates_summary", "store_merge_preview", "store_formula_catalog",
        // Properties, export, file names and the mirror, the source move, entries.
        "workspace_attributes", "library_set_property", "library_metadata_details", "store_md_export_status", "store_file_naming", "store_file_mirror_config", "source_ingest", "source_conflicts", "workspace_entries",
    ] {
        assert!(plugins.dispatch(command, &json!({"id": id})).unwrap().is_err(), "{command}");
        assert!(plugins.claims(command) && !plugins.answers(command), "{command}");
    }
    assert!(plugins.prepare("library.source.get", json!({"workspaceId": "w1", "id": id})).unwrap().is_err());
    // The host sends them to the package, off or on, rather than answering them itself.
    assert!(!plugins.answers("store_sources") && plugins.claims("store_sources"));
    // What is not the library's stays the host's (its records, notes, status, undo).
    for command in [
        "store_status", "store_undo", "store_note_save", "store_ui_get", "store_ui_set", "store_suggest", "store_parse_query", "store_page_chunk", "store_links", "store_link_targets",
        "library_annotations", "store_document_get", "store_documents_folder", "workspace_records", "workspace_scan_linked_folder", "store_attach_file", "store_import_files",
    ] {
        assert!(!plugins.claims(command), "{command} is the kernel's");
    }
    // Its data stays: the source and the collection, in the content store.
    assert_eq!(store.source(&id).unwrap().unwrap().title(), "Sleep study");
    assert_eq!(store.collections().unwrap().len(), 1);

    plugins.set_disabled(&[]);
    assert_eq!(run(&plugins, "library.source.get", json!({"workspaceId": "w1", "id": id})).unwrap()["title"], "Sleep study");
    assert_eq!(run(&plugins, "library.inbox.items", json!({"workspaceId": "w1", "view": "all"})).unwrap()["items"].as_array().map(Vec::len), Some(1));
    assert!(run(&plugins, "library.duplicate.summary", json!({"workspaceId": "w1"})).is_ok());
    assert_eq!(run(&plugins, "library.collection.list", json!({"workspaceId": "w1"})).unwrap()[0]["id"], collection["id"]);
}
