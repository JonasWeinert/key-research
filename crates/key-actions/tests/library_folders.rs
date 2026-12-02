// The kernel's documents and project folders. Linked folders and their files (`library.folder.*`,
// `library.file.*`) are org.key.files' (plugins/org.key.files/crates/key-linked-files/tests/actions.rs);
// entries and the source move are org.key.library's (its tests/library_source_move.rs).
mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn folder_and_document_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.document.get", "store_document_get", json!({"id":"f"})),
        ("library.document.file", "store_document_file", json!({"path":"/d/x.docx"})),
        ("library.document.moved", "store_document_moved", json!({"from":"/a","to":"/b"})),
        ("library.document.source", "store_document_source", json!({"path":"/d/x.docx"})),
        ("library.documents.folder", "store_documents_folder", json!({})),
        ("library.projectFolders.link", "workspace_link_folder", json!({"projectId":"p","path":"/x"})),
        ("library.projectFolders.list", "workspace_linked_folders", json!({})),
        ("library.projectFolders.scan", "workspace_scan_linked_folder", json!({"id":"l"})),
        ("library.workspace.registerFile", "workspace_register_file", json!({"path":"/x","editor":"e","title":"t"})),
    ]);
}

#[test]
fn folder_and_document_actions_reject_open_inputs() {
    rejected(&[
        ("library.projectFolders.scan", json!({"id":"l","maxEntries":"all"})),
    ]);
}
