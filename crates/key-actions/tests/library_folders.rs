mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn folder_document_entry_and_move_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.folder.list", "store_linked_folders", json!({})),
        (
            "library.folder.link",
            "store_linked_link",
            json!({"path":"/data"}),
        ),
        (
            "library.folder.set",
            "store_linked_set",
            json!({"id":"d","tracked":false}),
        ),
        (
            "library.folder.set",
            "store_linked_set",
            json!({"id":"d","indexed":true,"tracked":null}),
        ),
        (
            "library.folder.unlink",
            "store_linked_unlink",
            json!({"id":"d"}),
        ),
        (
            "library.folder.sync",
            "store_linked_sync",
            json!({"id":"d","paths":["a.md"]}),
        ),
        (
            "library.folder.entries",
            "store_linked_entries",
            json!({"folderId":"d","dir":""}),
        ),
        ("library.file.get", "store_linked_file", json!({"id":"f"})),
        (
            "library.file.at",
            "store_linked_file_at",
            json!({"folderId":"d","path":"a/b.md"}),
        ),
        ("library.file.read", "store_linked_read", json!({"id":"f"})),
        (
            "library.file.write",
            "store_linked_write",
            json!({"id":"f","text":"","expectedMtime":-1}),
        ),
        (
            "library.file.prioritize",
            "store_linked_priority",
            json!({"id":"f"}),
        ),
        (
            "library.file.openPdf",
            "store_linked_open_pdf",
            json!({"id":"f"}),
        ),
        (
            "library.document.file",
            "store_document_file",
            json!({"path":"/d/x.docx"}),
        ),
        (
            "library.document.moved",
            "store_document_moved",
            json!({"from":"/a","to":"/b"}),
        ),
        (
            "library.document.source",
            "store_document_source",
            json!({"path":"/d/x.docx"}),
        ),
        (
            "library.documents.folder",
            "store_documents_folder",
            json!({}),
        ),
        (
            "library.source.ingest",
            "source_ingest",
            json!({"candidate":{"title":"T"},"origin":{"kind":"web"},"target":{"to":"inbox"},"match":"auto","inboxWork":{"id":"w"}}),
        ),
        (
            "library.source.origins",
            "source_origins",
            json!({"id":"s"}),
        ),
        (
            "library.source.conflicts",
            "source_conflicts",
            json!({"id":"s"}),
        ),
        (
            "library.source.conflictCounts",
            "source_conflict_counts",
            json!({"ids":[]}),
        ),
        (
            "library.source.resolveConflicts",
            "source_conflicts_resolve",
            json!({"id":"s","apply":{"title":"New"},"dismiss":["year"]}),
        ),
        (
            "library.entries.list",
            "workspace_entries",
            json!({"projectId":null,"query":"q","offset":0,"limit":50}),
        ),
        ("library.entries.get", "workspace_entry", json!({"id":"e"})),
        (
            "library.entries.save",
            "workspace_save_entry",
            json!({"id":"e","sourceType":"web","title":"T","url":"","content":"","properties":{"a":false},"expectedRevision":2}),
        ),
        (
            "library.projectFolders.link",
            "workspace_link_folder",
            json!({"projectId":"p","path":"/x"}),
        ),
        (
            "library.projectFolders.list",
            "workspace_linked_folders",
            json!({}),
        ),
        (
            "library.projectFolders.scan",
            "workspace_scan_linked_folder",
            json!({"id":"l"}),
        ),
        (
            "library.workspace.registerFile",
            "workspace_register_file",
            json!({"path":"/x","editor":"e","title":"t"}),
        ),
    ]);
}

#[test]
fn folder_document_entry_and_move_actions_reject_open_inputs() {
    rejected(&[
        ("library.folder.list", json!({"all":true})),
        ("library.folder.link", json!({})),
        ("library.folder.set", json!({"id":"d","tracked":"yes"})),
        ("library.folder.entries", json!({"dir":"x"})),
        ("library.file.at", json!({"folderId":"d"})),
        (
            "library.file.write",
            json!({"id":"f","text":"x","expectedMtime":1.5}),
        ),
        ("library.source.ingest", json!({"origin":{}})),
        (
            "library.source.ingest",
            json!({"candidate":{},"matching":"auto"}),
        ),
        (
            "library.source.resolveConflicts",
            json!({"id":"s","apply":[]}),
        ),
        ("library.entries.list", json!({"limit":-1})),
        ("library.entries.save", json!({"title":"T"})),
        (
            "library.projectFolders.scan",
            json!({"id":"l","maxEntries":"all"}),
        ),
    ]);
}
