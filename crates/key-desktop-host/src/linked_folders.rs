// Documents in linked folders (see key-store's linked.rs for the design). The folders and their
// files are org.key.files' (plugins/org.key.files: listing, reading, writing, tracking and the
// watcher's `store_linked_sync`); documents are the library's and keep working while that plugin
// is off: the linked file a document tab shows, a document Key renamed, the source whose file a
// document is, and the workspace's Documents folder.
use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use serde_json::json;
use serde_json::Value as Json;
use std::path::{Path, PathBuf};

pub fn dispatch(library: &Library, command: &str, args: &Json, _root: &Path) -> Option<Result<Output, String>> {
    let store = &library.store;
    let result = match command {
        // A document filed in the workspace's folders, by its linked file's id (the sidebar's
        // filed documents and `[[` links to them while org.key.files is off), or null.
        "store_document_get" => arg::<String>(args, "id").and_then(|id| json_output(store.linked_file(&id)?)),
        // Documents (renderer/docx): the linked file a document tab shows (its id for links
        // and backlinks), or null outside every linked folder.
        "store_document_file" => (|| {
            let path: PathBuf = arg(args, "path")?;
            json_output(store.linked_file_for_path(&path)?)
        })(),
        // A document Key renamed (a new one named after its title): the same linked file.
        "store_document_moved" => (|| {
            let from: PathBuf = arg(args, "from")?;
            let to: PathBuf = arg(args, "to")?;
            let file = store.linked_file_moved(&from, &to)?;
            library.indexer.wake();
            json_output(file)
        })(),
        // Documents of the library: the source whose file a document tab shows (its id for
        // links, backlinks and the inspector), or null.
        "store_document_source" => (|| {
            let path: PathBuf = arg(args, "path")?;
            let source = store.source_for_file(&path)?;
            json_output(source.map(|s| json!({ "id": s.id, "title": s.title(), "primary": s.file_path().is_some_and(|p| p == path || std::fs::canonicalize(&p).ok() == std::fs::canonicalize(&path).ok()) })))
        })(),
        // The workspace's Documents folder, where documents made in Key are saved: made,
        // linked (tracked and indexed) and listed the first time.
        "store_documents_folder" => (|| {
            let folder = store.documents_folder()?;
            store.sync_linked_folder(&folder.id, &[])?;
            library.indexer.wake();
            json_output(store.linked_folder(&folder.id)?)
        })(),
        // A document copied into a folder (main's workspace-drop.ts): listed at once, so it is
        // indexed and linkable whether or not org.key.files is on.
        "store_document_listed" => (|| {
            let id: String = arg(args, "folderId")?;
            let paths: Vec<String> = arg(args, "paths")?;
            let report = store.sync_linked_folder(&id, &paths)?;
            if report.any() {
                library.indexer.wake();
            }
            json_output(report)
        })(),
        _ => return None,
    };
    Some(result)
}
