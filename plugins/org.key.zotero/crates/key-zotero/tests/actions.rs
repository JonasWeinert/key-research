//! org.key.zotero's typed actions (its manifest) prepare exactly the host commands they ran
//! before the move, and refuse open inputs (moved from key-actions' library_managers tests).
use key_plugin::{PrepareError, prepare};
use serde_json::{Value, json};

fn exact(cases: &[(&str, &str, Value)]) {
    let plugins = [key_zotero::plugin()];
    for (name, command, args) in cases {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(&plugins, name, params).unwrap_or_else(|| panic!("{name} is not declared")).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!((call.workspace_id.as_str(), call.command, &call.args), ("one", *command, args), "{name}");
    }
}

fn rejected(cases: &[(&str, Value)]) {
    let plugins = [key_zotero::plugin()];
    for (name, params) in cases {
        let mut params = params.clone();
        params["workspaceId"] = json!("one");
        assert!(matches!(prepare(&plugins, name, params), Some(Err(PrepareError::Invalid(_)))), "{name}");
    }
}

#[test]
fn zotero_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.zotero.preview", "store_zotero_preview", json!({"dataDir":"/z","collectionKeys":["A"],"attachments":false})),
        ("library.zotero.items", "store_zotero_items", json!({})),
        ("library.zotero.import", "store_import_zotero", json!({"itemKeys":["X"],"writeBack":true})),
        ("library.zotero.location", "store_zotero_location", json!({})),
        ("library.zotero.status", "store_zotero_status", json!({})),
        ("library.zotero.progress", "store_zotero_progress", json!({})),
        ("library.zotero.sync", "store_zotero_sync", json!({"force":true})),
        ("library.zotero.probe", "store_zotero_plugin_probe", json!({"token":"t","tokenFrom":["/w"]})),
        ("library.zotero.configure", "store_zotero_plugin_configure", json!({"paused":true})),
        ("library.zotero.configure", "store_zotero_plugin_configure", json!({"options":{"notes":false},"token":"t","libraryID":1,"remove":false})),
        ("library.zotero.pluginSync", "store_zotero_plugin_sync", json!({"force":true})),
        ("library.zotero.pluginStatus", "store_zotero_plugin_status", json!({})),
    ]);
}

#[test]
fn zotero_actions_reject_open_inputs() {
    rejected(&[
        ("library.zotero.preview", json!({"dir":"/z"})),
        ("library.zotero.configure", json!({"libraryId":1})),
        ("library.zotero.probe", json!({"port":70000})),
    ]);
}
