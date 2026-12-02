// org.key.office over a workspace host's real store (docs/architecture/plugin-packages.md,
// "Tests"): Office runs in a process of its own (key-office-host, started by its main half), so
// the workspace host links none of it; its documents are the library's. Turned off, a document
// stays a file in the workspace's Documents folder and in the library: the folder, the linked file
// a document tab shows, the source whose file it is and a rename all keep answering, and turned
// on again nothing changed. The host compiles this file under cfg(test) from its generated
// registration list (plugins.rs).
mod tests {
    use crate::actions::files_tests::ok;
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::{Value, json};

    #[test]
    fn turned_off_office_leaves_documents_in_the_folder_and_the_library() {
        with_workspace_action_host(true, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            let folder = run("library.documents.folder", json!({}));
            let dir = std::path::PathBuf::from(folder["path"].as_str().expect("the Documents folder has a path"));
            let doc = dir.join("Thesis.docx");
            std::fs::write(&doc, b"PK\x03\x04 a Word document").unwrap();
            let listed = |doc: &std::path::Path| {
                legacy("store_document_listed", json!({"folderId": folder["id"], "paths": [doc]}));
                run("library.document.file", json!({"path": doc}))
            };
            let before = listed(&doc);
            assert!(before["id"].is_string(), "{before}");

            legacy("plugins_state", json!({"disabled": ["org.key.office"]}));
            // Off: the document is still the library's, with the same identity, and Key can follow it.
            assert_eq!(run("library.documents.folder", json!({}))["id"], folder["id"]);
            assert_eq!(run("library.document.file", json!({"path": doc}))["id"], before["id"]);
            assert_eq!(run("library.document.source", json!({"path": doc})), Value::Null, "not a source's file");
            let renamed = dir.join("Thesis (draft).docx");
            std::fs::rename(&doc, &renamed).unwrap();
            run("library.document.moved", json!({"from": doc, "to": renamed}));
            assert_eq!(run("library.document.file", json!({"path": renamed}))["id"], before["id"]);
            assert!(renamed.exists(), "the file stays on disk");

            legacy("plugins_state", json!({"disabled": []}));
            assert_eq!(run("library.document.file", json!({"path": renamed}))["id"], before["id"]);
        });
    }
}
