// Linked folders and their files (`library.folder.*`, `library.file.*`) are org.key.files'
// (plugins/org.key.files/crates/key-linked-files/tests/actions.rs).
mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn folder_document_entry_and_move_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.document.get", "store_document_get", json!({"id":"f"})),
        ("library.document.file", "store_document_file", json!({"path":"/d/x.docx"})),
        ("library.document.moved", "store_document_moved", json!({"from":"/a","to":"/b"})),
        ("library.document.source", "store_document_source", json!({"path":"/d/x.docx"})),
        ("library.documents.folder", "store_documents_folder", json!({})),
        ("library.source.ingest", "source_ingest", json!({"candidate":{"title":"T"},"origin":{"kind":"web"},"target":{"to":"inbox"},"match":"auto","inboxWork":{"id":"w"}})),
        ("library.source.origins", "source_origins", json!({"id":"s"})),
        ("library.source.conflicts", "source_conflicts", json!({"id":"s"})),
        ("library.source.conflictCounts", "source_conflict_counts", json!({"ids":[]})),
        ("library.source.resolveConflicts", "source_conflicts_resolve", json!({"id":"s","apply":{"title":"New"},"dismiss":["year"]})),
        ("library.entries.list", "workspace_entries", json!({"projectId":null,"query":"q","offset":0,"limit":50})),
        ("library.entries.get", "workspace_entry", json!({"id":"e"})),
        ("library.entries.save", "workspace_save_entry", json!({"id":"e","sourceType":"web","title":"T","url":"","content":"","properties":{"a":false},"expectedRevision":2})),
        ("library.projectFolders.link", "workspace_link_folder", json!({"projectId":"p","path":"/x"})),
        ("library.projectFolders.list", "workspace_linked_folders", json!({})),
        ("library.projectFolders.scan", "workspace_scan_linked_folder", json!({"id":"l"})),
        ("library.workspace.registerFile", "workspace_register_file", json!({"path":"/x","editor":"e","title":"t"})),
    ]);
}

#[test]
fn folder_document_entry_and_move_actions_reject_open_inputs() {
    rejected(&[
        ("library.source.ingest", json!({"origin":{}})),
        ("library.source.ingest", json!({"candidate":{},"matching":"auto"})),
        ("library.source.resolveConflicts", json!({"id":"s","apply":[]})),
        ("library.entries.list", json!({"limit":-1})),
        ("library.entries.save", json!({"title":"T"})),
        ("library.projectFolders.scan", json!({"id":"l","maxEntries":"all"})),
    ]);
}
