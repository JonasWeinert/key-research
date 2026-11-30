//! Connected text operations are Rust functions, scoped through the workspace store.
use super::{json_output, library_store::Library};
use crate::ipc::Output;
use serde_json::Value;
use std::path::PathBuf;

pub fn dispatch(library: &Library, command: &str, args: &Value) -> Option<Result<Output, String>> {
    if let Some(result) = super::file_terminal::dispatch(library, command, args) { return Some(result); }
    key_files::commands::dispatch(command, args, |id| {
        let file = library.store.linked_file(id)?.ok_or("Linked file not found in this workspace")?;
        let folder = library.store.linked_folders()?.into_iter().find(|f| f.id == file.folder_id).ok_or("Connected folder not found")?;
        Ok((PathBuf::from(folder.path), PathBuf::from(file.path)))
    }).map(|result| result.and_then(|value| {
        if command == "file_text_save" {
            // The watcher/indexer observes the atomic replacement and retains the file ID.
            if let Some(id) = args.get("id").and_then(Value::as_str) {
                if let Some(file) = library.store.linked_file(id)? {
                    library.store.sync_linked_folder(&file.folder_id, &[file.path])?;
                    library.indexer.wake();
                }
            }
        }
        json_output(value)
    }))
}
