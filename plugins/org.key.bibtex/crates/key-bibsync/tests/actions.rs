//! org.key.bibtex's typed actions (its manifest) prepare exactly the host commands they ran
//! before the move, and refuse open inputs (moved from key-actions' library_managers and library_biblio tests).
use key_plugin::{PrepareError, prepare};
use serde_json::{Value, json};

fn exact(cases: &[(&str, &str, Value)]) {
    let plugins = [key_bibsync::plugin()];
    for (name, command, args) in cases {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(&plugins, name, params).unwrap_or_else(|| panic!("{name} is not declared")).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!((call.workspace_id.as_str(), call.command, &call.args), ("one", *command, args), "{name}");
    }
}

fn rejected(cases: &[(&str, Value)]) {
    let plugins = [key_bibsync::plugin()];
    for (name, params) in cases {
        let mut params = params.clone();
        params["workspaceId"] = json!("one");
        assert!(matches!(prepare(&plugins, name, params), Some(Err(PrepareError::Invalid(_)))), "{name}");
    }
}

#[test]
fn bib_file_and_auto_export_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.bibFile.list", "store_bib_links", json!({})),
        ("library.bibFile.link", "store_bib_link", json!({"path":"/r.bib","collectionId":null,"options":{}})),
        ("library.bibFile.update", "store_bib_link_update", json!({"id":"l","collectionId":null,"paused":true})),
        ("library.bibFile.unlink", "store_bib_unlink", json!({"id":"l"})),
        ("library.bibFile.sync", "store_bib_sync", json!({"force":false})),
        ("library.autoExport.targets", "store_autoexport_targets", json!({})),
        ("library.autoExport.save", "store_autoexport_save", json!({"target":{"path":"/x.bib"}})),
        ("library.autoExport.remove", "store_autoexport_remove", json!({"id":"t"})),
        ("library.autoExport.run", "store_autoexport_run", json!({"id":"t"})),
        ("library.autoExport.run", "store_autoexport_run", json!({})),
    ]);
}

#[test]
fn bib_file_actions_reject_open_inputs() {
    rejected(&[
        ("library.bibFile.link", json!({"collectionId":"c"})),
        ("library.bibFile.update", json!({"paused":true})),
        ("library.autoExport.save", json!({})),
    ]);
}

#[test]
fn unlinking_a_file_and_removing_an_export_are_destructive() {
    let specs = key_bibsync::plugin().specs();
    let destructive: Vec<&str> = specs.iter().filter(|s| s["destructive"] == true).filter_map(|s| s["name"].as_str()).collect();
    assert_eq!(destructive, ["library.autoExport.remove", "library.bibFile.unlink"]);
}
