//! org.key.files' typed actions (its manifest's): each reaches its existing host command with the
//! original JSON, minus workspaceId, and open or hidden inputs are refused (moved from
//! key-actions' library_files.rs and library_folders.rs with the plugin; same cases).
use key_plugin::{Host, Plugins};
use key_store::Store;
use serde_json::{Value, json};

fn plugins() -> (tempfile::TempDir, Plugins) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, Plugins::new(vec![key_linked_files::plugin()], Host::new(store)))
}

fn exact(cases: &[(&str, &str, Value)]) {
    let (_dir, plugins) = plugins();
    for (name, command, args) in cases {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = plugins.prepare(name, params).unwrap_or_else(|| panic!("{name}: not the plugin's")).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, *command, "{name}");
        assert_eq!(&call.args, args, "{name}");
    }
}

fn rejected(cases: &[(&str, Value)]) {
    let (_dir, plugins) = plugins();
    for (name, params) in cases {
        let mut params = params.clone();
        params["workspaceId"] = json!("one");
        assert!(plugins.prepare(name, params).unwrap_or_else(|| panic!("{name}: not the plugin's")).is_err(), "{name}");
    }
}

#[test]
fn file_and_terminal_actions_prepare_exact_existing_commands() {
    let revision = json!({"size":3,"modified":"1","identity":"i","changed":"1","hash":null});
    exact(&[
        ("library.file.text.read", "file_text_read", json!({"id":"f"})),
        ("library.file.text.read", "file_text_read", json!({"id":"f","offset":65536,"expected":revision,"limit":null})),
        ("library.file.text.save", "file_text_save", json!({"id":"f","text":"","encoding":"utf16-le","expected":revision})),
        ("library.file.table.read", "file_table_read", json!({"id":"f","delimiter":"tsv"})),
        ("library.file.run.plan", "file_run_plan", json!({"id":"f","refresh":false})),
        ("library.file.run.plan", "file_run_plan", json!({"id":"f","environmentId":null})),
        ("library.file.run", "file_run", json!({"id":"f"})),
        ("library.file.run", "file_run", json!({"id":"f","environmentId":"venv"})),
        ("library.file.environments", "file_environments", json!({"folderId":"d","dir":"src","refresh":true})),
        ("library.terminal.open", "file_terminal_open", json!({"folderId":"d","dir":""})),
        ("library.terminal.open", "file_terminal_open", json!({"folderId":"d","cols":120,"rows":null})),
        ("library.terminal.input", "file_terminal_input", json!({"session":3,"text":"ls\r"})),
        ("library.terminal.resize", "file_terminal_resize", json!({"session":3,"cols":1000,"rows":1})),
        ("library.terminal.poll", "file_terminal_poll", json!({"session":0})),
        ("library.terminal.close", "file_terminal_close", json!({"session":3})),
    ]);
}

#[test]
fn folder_and_file_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.folder.list", "store_linked_folders", json!({})),
        ("library.folder.link", "store_linked_link", json!({"path":"/data"})),
        ("library.folder.set", "store_linked_set", json!({"id":"d","tracked":false})),
        ("library.folder.set", "store_linked_set", json!({"id":"d","indexed":true,"tracked":null})),
        ("library.folder.unlink", "store_linked_unlink", json!({"id":"d"})),
        ("library.folder.sync", "store_linked_sync", json!({"id":"d","paths":["a.md"]})),
        ("library.folder.entries", "store_linked_entries", json!({"folderId":"d","dir":""})),
        ("library.file.get", "store_linked_file", json!({"id":"f"})),
        ("library.file.at", "store_linked_file_at", json!({"folderId":"d","path":"a/b.md"})),
        ("library.file.read", "store_linked_read", json!({"id":"f"})),
        ("library.file.write", "store_linked_write", json!({"id":"f","text":"","expectedMtime":-1})),
        ("library.file.create", "store_linked_create", json!({"folderId":"d","name":"Timeline.txt","text":"hi"})),
        ("library.file.prioritize", "store_linked_priority", json!({"id":"f"})),
        ("library.file.openPdf", "store_linked_open_pdf", json!({"id":"f"})),
    ]);
}

#[test]
fn file_folder_and_terminal_actions_reject_open_or_hidden_inputs() {
    rejected(&[
        ("library.file.text.read", json!({})),
        ("library.file.text.read", json!({"id":"f","offset":-1})),
        ("library.file.text.read", json!({"id":"f","path":"/etc/passwd"})),
        ("library.file.text.save", json!({"id":"f","text":"x","encoding":"utf8"})),
        ("library.file.table.read", json!({"id":"f"})),
        ("library.file.table.read", json!({"id":"f","delimiter":"pipe"})),
        ("library.file.run", json!({"id":"f","argv":["sh"]})),
        ("library.terminal.open", json!({"dir":"x"})),
        ("library.terminal.open", json!({"folderId":"d","cols":70000})),
        ("library.terminal.input", json!({"session":"3","text":"x"})),
        ("library.terminal.resize", json!({"session":3,"cols":-1,"rows":2})),
        ("library.terminal.poll", json!({})),
        ("library.terminal.close", json!({"session":1,"owner":"other"})),
        ("library.folder.list", json!({"all":true})),
        ("library.folder.link", json!({})),
        ("library.folder.set", json!({"id":"d","tracked":"yes"})),
        ("library.folder.entries", json!({"dir":"x"})),
        ("library.file.at", json!({"folderId":"d"})),
        ("library.file.write", json!({"id":"f","text":"x","expectedMtime":1.5})),
    ]);
    let (_dir, plugins) = plugins();
    assert!(plugins.prepare("library.terminal.poll", json!({"workspaceId":"all","session":1})).unwrap().is_err());
}

#[test]
fn creating_a_text_file_keeps_it_in_the_folder_and_never_overwrites() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("workspace").join(".key")).unwrap();
    let linked = tempfile::tempdir().unwrap();
    std::fs::write(linked.path().join("Timeline.txt"), "old").unwrap();
    let folder = store.link_folder(linked.path()).unwrap();
    let first = store.create_linked_text(&folder.id, "../Timeline.txt", "new").unwrap();
    assert_eq!(first.name, "Timeline 2.txt");
    assert_eq!(std::fs::read_to_string(linked.path().join("Timeline.txt")).unwrap(), "old");
    assert_eq!(std::fs::read_to_string(linked.path().join("Timeline 2.txt")).unwrap(), "new");
    assert!(store.create_linked_text(&folder.id, "  ", "x").is_err());
}
