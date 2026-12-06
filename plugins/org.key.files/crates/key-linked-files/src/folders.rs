// Linked folders (see key-store's linked.rs for the design). Main's watcher (this plugin's
// main/watcher.ts) watches tracked folders and calls `store_linked_sync` with what changed; these
// commands list, read and write the files and turn tracking and indexing on and off. Documents'
// own commands (`store_document_*`, the Documents folder) stay the library's in the host.
use crate::{Files, arg, to_json};
use serde_json::{Value as Json, json};
use std::path::{Path, PathBuf};

pub fn dispatch(files: &Files, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let store = &files.store;
    let result = match command {
        "store_linked_folders" => store.linked_folders().and_then(to_json),
        "store_linked_link" => (|| {
            let path: PathBuf = arg(args, "path")?;
            let folder = store.link_folder(&path)?;
            store.sync_linked_folder(&folder.id, &[])?;
            to_json(store.linked_folder(&folder.id)?)
        })(),
        "store_linked_set" => (|| {
            let id: String = arg(args, "id")?;
            let tracked: Option<bool> = arg(args, "tracked")?;
            let indexed: Option<bool> = arg(args, "indexed")?;
            let folder = store.set_linked_folder(&id, tracked, indexed)?;
            // Turning tracking on lists the folder now; indexing starts in the background.
            if folder.tracked && (tracked == Some(true) || indexed == Some(true)) {
                store.sync_linked_folder(&id, &[])?;
            }
            files.wake();
            to_json(store.linked_folder(&id)?)
        })(),
        "store_linked_unlink" => arg::<String>(args, "id").and_then(|id| to_json(store.unlink_folder(&id)?)),
        // From the watcher: the relative paths that changed (none: the whole folder).
        "store_linked_sync" => (|| {
            let id: String = arg(args, "id")?;
            let paths: Option<Vec<String>> = arg(args, "paths")?;
            let report = store.sync_linked_folder(&id, &paths.unwrap_or_default())?;
            if report.any() {
                files.wake();
            }
            to_json(report)
        })(),
        "store_linked_entries" => (|| {
            let folder: String = arg(args, "folderId")?;
            let dir: Option<String> = arg(args, "dir")?;
            to_json(store.linked_entries(&folder, &dir.unwrap_or_default())?)
        })(),
        "store_linked_file" => arg::<String>(args, "id").and_then(|id| to_json(store.linked_file(&id)?)),
        "store_linked_file_at" => (|| to_json(store.linked_file_at(&arg::<String>(args, "folderId")?, &arg::<String>(args, "path")?)?))(),
        "store_linked_read" => arg::<String>(args, "id").and_then(|id| {
            let (file, text) = store.read_linked_text(&id)?;
            Ok(json!({ "file": file, "text": text }))
        }),
        "store_linked_write" => (|| {
            let id: String = arg(args, "id")?;
            let text: String = arg(args, "text")?;
            let expected: Option<i64> = arg(args, "expectedMtime")?;
            let file = store.write_linked_text(&id, &text, expected)?;
            files.prioritize(&id);
            to_json(file)
        })(),
        // A new text file in a folder (an agent thread's timeline saved from Key).
        "store_linked_create" => (|| {
            let folder: String = arg(args, "folderId")?;
            let file = store.create_linked_text(&folder, &arg::<String>(args, "name")?, &arg::<String>(args, "text")?)?;
            files.wake();
            to_json(file)
        })(),
        // What the user has open is indexed first.
        "store_linked_priority" => arg::<String>(args, "id").map(|id| {
            files.prioritize(&id);
            json!(true)
        }),
        // A PDF opens in the reader as a library source that points at the file in place.
        "store_linked_open_pdf" => arg::<String>(args, "id").and_then(|id| {
            let file = store.linked_file(&id)?.ok_or("Linked file not found")?;
            if file.kind != "pdf" {
                return Err("Not a PDF".into());
            }
            let library = files.library.as_ref().ok_or("The library is not available")?;
            let imported = library("importFile", &json!({ "path": Path::new(&file.abs_path) })).map_err(|e| e.message)?;
            if let Some(source) = imported.get("id").and_then(Json::as_str) {
                store.set_linked_source(&id, source)?;
            }
            files.wake();
            Ok(imported)
        }),
        _ => return None,
    };
    Some(result)
}
