//! Turning org.key.endnote off and on again (docs/architecture/plugin-packages.md, "Disabling"):
//! the kernel refuses its actions, the workspace host stops its instance and refuses its
//! commands, the rest of the library keeps working, the library it follows stays set up, and
//! turning it on restores all of it. (Main's sync timer stops with the plugin's main half,
//! tested in the package's disable.test.tsx.)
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
    assert!(registry.manifest("org.key.endnote").is_some(), "the package's manifest sits beside the first-party ones");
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

/// A one-record library built the way FORMAT.md describes one (key-endnote's own tests build
/// a fuller one): `Thesis.enl` and the tables Key reads in `Thesis.Data/sdb/sdb.eni`.
fn library() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("Thesis.Data/sdb")).unwrap();
    std::fs::write(dir.path().join("Thesis.enl"), b"not a database").unwrap();
    let db = rusqlite::Connection::open(dir.path().join("Thesis.Data/sdb/sdb.eni")).unwrap();
    db.execute_batch(SCHEMA).unwrap();
    db.execute_batch("INSERT INTO refs(id, reference_type, author, year, title, added_to_library) VALUES (1, 0, 'Rossi, Anna', '2019', 'A Paper', 1700000100);").unwrap();
    dir
}

const SCHEMA: &str = "
CREATE TABLE refs(id INTEGER PRIMARY KEY, trash_state INTEGER NOT NULL DEFAULT 0, text_styles TEXT NOT NULL DEFAULT '',
  reference_type INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL DEFAULT '', year TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
  pages TEXT NOT NULL DEFAULT '', secondary_title TEXT NOT NULL DEFAULT '', volume TEXT NOT NULL DEFAULT '', number TEXT NOT NULL DEFAULT '',
  secondary_author TEXT NOT NULL DEFAULT '', place_published TEXT NOT NULL DEFAULT '', publisher TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '', date TEXT NOT NULL DEFAULT '', abstract TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', isbn TEXT NOT NULL DEFAULT '', custom_2 TEXT NOT NULL DEFAULT '',
  accession_number TEXT NOT NULL DEFAULT '', call_number TEXT NOT NULL DEFAULT '', electronic_resource_number TEXT NOT NULL DEFAULT '',
  database_provider TEXT NOT NULL DEFAULT '', research_notes TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
  read_status TEXT NOT NULL DEFAULT '', rating TEXT NOT NULL DEFAULT '', record_properties BLOB,
  added_to_library INTEGER NOT NULL DEFAULT 0, record_last_updated INTEGER NOT NULL DEFAULT 0, reserved3 TEXT NOT NULL DEFAULT '');
CREATE TABLE file_res(refs_id INTEGER NOT NULL, file_path TEXT NOT NULL, file_type INTEGER NOT NULL, file_pos INTEGER NOT NULL);
CREATE TABLE groups(group_id INTEGER PRIMARY KEY, spec BLOB, members BLOB);
CREATE TABLE misc(code INTEGER NOT NULL, subcode INTEGER NOT NULL, value BLOB);
CREATE TABLE tag_groups(group_id INTEGER PRIMARY KEY, spec BLOB);
CREATE VIRTUAL TABLE tag_members USING fts5(tag_ids);
";

#[test]
fn the_kernel_refuses_endnote_while_it_is_off() {
    kernel_round_trip(
        "org.key.endnote",
        "library.endnote.status",
        &["library.endnote.status", "library.endnote.sync", "library.endnote.libraries", "library.endnote.configure"],
        &["library.summary.get", "library.bibliography.history"],
    );
}

#[test]
fn the_host_stops_endnote_refuses_its_commands_and_keeps_its_setup() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_endnote::plugin()], Host::new(store.clone()));
    let status = |plugins: &Plugins| plugins.dispatch("store_endnote_status", &json!({})).unwrap();
    let library = library();
    let imported = plugins.dispatch("store_endnote_import", &json!({"path": library.path().join("Thesis.enl")})).unwrap().unwrap();
    assert_eq!(imported["added"], 1, "{imported}");
    let configured = plugins.dispatch("store_endnote_configure", &json!({"enabled": false})).unwrap().unwrap();
    assert_eq!(configured["configured"], true, "{configured}");
    let sync = plugins.prepare("library.endnote.sync", json!({"workspaceId": "w1"})).unwrap().unwrap();
    assert_eq!(plugins.dispatch(sync.command, &sync.args).unwrap().unwrap()["ran"], false, "following is off");

    plugins.set_disabled(&["org.key.endnote".into()]);
    assert_eq!(status(&plugins), Err("EndNote is turned off in Settings › Plugins".into()));
    for command in ["store_endnote_sync", "store_endnote_import", "store_endnote_libraries", "store_endnote_progress"] {
        assert!(plugins.dispatch(command, &json!({})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("library.endnote.sync", json!({"workspaceId": "w1"})).unwrap().is_err());
    let followed = key_endnote::status(&store).unwrap().path;
    assert!(followed.as_ref().is_some_and(|p| p.ends_with("Thesis.enl")), "its setup stays, dormant: {followed:?}");
    assert_eq!(store.origin_index(key_endnote::ORIGIN).unwrap().len(), 1, "what it brought stays");

    plugins.set_disabled(&[]);
    assert_eq!(status(&plugins).unwrap()["path"], json!(followed));
}
