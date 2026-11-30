//! org.key.endnote's typed actions (its manifest) prepare exactly the host commands they ran
//! before the move, and refuse open inputs (moved from key-actions' library_managers tests).
use key_plugin::{PrepareError, prepare};
use serde_json::{Value, json};

fn exact(cases: &[(&str, &str, Value)]) {
    let plugins = [key_endnote::plugin()];
    for (name, command, args) in cases {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(&plugins, name, params).unwrap_or_else(|| panic!("{name} is not declared")).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!((call.workspace_id.as_str(), call.command, &call.args), ("one", *command, args), "{name}");
    }
}

fn rejected(cases: &[(&str, Value)]) {
    let plugins = [key_endnote::plugin()];
    for (name, params) in cases {
        let mut params = params.clone();
        params["workspaceId"] = json!("one");
        assert!(matches!(prepare(&plugins, name, params), Some(Err(PrepareError::Invalid(_)))), "{name}");
    }
}

#[test]
fn endnote_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.endnote.libraries", "store_endnote_libraries", json!({})),
        ("library.endnote.preview", "store_endnote_preview", json!({"path":"/a.enl"})),
        ("library.endnote.import", "store_endnote_import", json!({"path":"/a.enl","options":{}})),
        ("library.endnote.configure", "store_endnote_configure", json!({"enabled":false})),
        ("library.endnote.status", "store_endnote_status", json!({})),
        ("library.endnote.progress", "store_endnote_progress", json!({})),
        ("library.endnote.sync", "store_endnote_sync", json!({"force":false})),
    ]);
}

#[test]
fn endnote_actions_reject_open_inputs() {
    rejected(&[("library.endnote.preview", json!({}))]);
}
