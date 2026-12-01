//! Turning org.key.files off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance (ending its terminals)
//! and refuses its commands, everything else keeps working (the library, notes, documents in
//! linked folders), its folders' records stay dormant in the library's tables, and turning it on
//! restores all of it.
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
    let manifest = registry.manifest("org.key.files").expect("the package's manifest sits beside the first-party ones");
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

fn files_actions() -> Vec<(&'static str, Value)> {
    let w = |extra: Value| {
        let mut v = json!({"workspaceId": "w1"});
        v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        v
    };
    vec![
        ("library.folder.list", w(json!({}))),
        ("library.folder.link", w(json!({"path": "/data"}))),
        ("library.folder.set", w(json!({"id": "d", "tracked": true}))),
        ("library.folder.sync", w(json!({"id": "d"}))),
        ("library.folder.entries", w(json!({"folderId": "d"}))),
        ("library.file.get", w(json!({"id": "f"}))),
        ("library.file.at", w(json!({"folderId": "d", "path": "a.md"}))),
        ("library.file.read", w(json!({"id": "f"}))),
        ("library.file.prioritize", w(json!({"id": "f"}))),
        ("library.file.openPdf", w(json!({"id": "f"}))),
        ("library.file.text.read", w(json!({"id": "f"}))),
        ("library.file.table.read", w(json!({"id": "f", "delimiter": "csv"}))),
        ("library.file.run.plan", w(json!({"id": "f"}))),
        ("library.file.run", w(json!({"id": "f"}))),
        ("library.file.environments", w(json!({"folderId": "d"}))),
        ("library.terminal.open", w(json!({"folderId": "d"}))),
        ("library.terminal.input", w(json!({"session": 1, "text": "ls\n"}))),
        ("library.terminal.resize", w(json!({"session": 1, "cols": 80, "rows": 24}))),
        ("library.terminal.poll", w(json!({"session": 1}))),
        ("library.terminal.close", w(json!({"session": 1}))),
    ]
}

#[test]
fn the_kernel_refuses_files_actions_while_it_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "library.folder.list", w.clone()), (Some(Route::Desktop), Some("org.key.files".into()), "allow".into()));

    k.disable("org.key.files").unwrap();
    assert_eq!(k.registry.state("org.key.files"), Some(PluginState::Disabled));
    for (action, params) in files_actions() {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library (adding files, the file names and the mirror), notes,
    // documents in linked folders and the workspace's Documents folder.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "note.list", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.document.file", json!({"workspaceId": "w1", "path": "/d/Report.docx"})).2, "allow");
    assert_eq!(decide(&mut k, "library.documents.folder", w.clone()).2, "allow");
    assert_ne!(decide(&mut k, "library.fileNames.rules", w.clone()).2, "plugin_disabled");
    assert_ne!(decide(&mut k, "library.import.files", json!({"workspaceId": "w1", "paths": ["/a.pdf"]})).2, "plugin_disabled");

    k.enable("org.key.files").unwrap();
    for (action, params) in files_actions() {
        assert_ne!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
}

#[test]
fn the_host_stops_files_ends_its_terminals_refuses_its_commands_and_keeps_its_folders() {
    let dir = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("notes.md"), "# Dormant heading\n\nKept while off.").unwrap();
    // The workspace is the store's parent folder; a linked folder lies outside it.
    let store = Store::open(&dir.path().join("Research/Library")).unwrap();
    let plugins = Plugins::new(vec![key_linked_files::plugin()], Host::new(store.clone()));
    let link = plugins.prepare("library.folder.link", json!({"workspaceId": "w1", "path": outside.path()})).unwrap().unwrap();
    let folder = plugins.dispatch(link.command, &link.args).unwrap().unwrap();
    let folder_id = folder["id"].as_str().unwrap().to_string();
    let list = |plugins: &Plugins| plugins.dispatch("store_linked_folders", &json!({})).unwrap();
    assert_eq!(list(&plugins).unwrap().as_array().unwrap().len(), 1);
    let session = plugins.dispatch("file_terminal_open", &json!({"folderId": folder_id})).unwrap().unwrap()["session"].as_u64().unwrap();
    assert!(plugins.busy(), "an open terminal keeps the host awake");

    plugins.set_disabled(&["org.key.files".into()]);
    assert_eq!(list(&plugins), Err("Files and terminal is turned off in Settings › Plugins".into()));
    assert!(!plugins.busy(), "turning it off ended its terminal");
    for command in [
        "store_linked_link", "store_linked_set", "store_linked_unlink", "store_linked_sync", "store_linked_entries", "store_linked_file",
        "store_linked_file_at", "store_linked_read", "store_linked_write", "store_linked_priority", "store_linked_open_pdf",
        "file_text_read", "file_text_save", "file_table_read", "file_run_plan", "file_run", "file_environments",
        "file_terminal_open", "file_terminal_input", "file_terminal_resize", "file_terminal_poll", "file_terminal_close",
    ] {
        assert!(plugins.dispatch(command, &json!({"id": folder_id, "folderId": folder_id, "session": session})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("library.folder.list", json!({"workspaceId": "w1"})).unwrap().is_err());
    assert!(plugins.dispatch("store_document_file", &json!({})).is_none(), "documents are the library's");
    assert!(plugins.dispatch("store_documents_folder", &json!({})).is_none(), "the Documents folder is the library's");
    // Its folders stay, dormant: the record and its files in the library's tables.
    let kept = store.linked_folder(&folder_id).unwrap().expect("the folder's record is kept");
    assert!(kept.tracked);
    assert!(store.linked_file_at(&folder_id, "notes.md").is_ok());

    plugins.set_disabled(&[]);
    assert_eq!(list(&plugins).unwrap()[0]["id"], folder_id);
    let reopened = plugins.dispatch("file_terminal_open", &json!({"folderId": folder_id})).unwrap().unwrap();
    assert!(reopened["session"].is_u64());
    plugins.dispatch("file_terminal_close", &json!({"session": reopened["session"]})).unwrap().unwrap();
}
