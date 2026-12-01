//! Connected text operations are key-files' functions, scoped through the workspace store.
use crate::Files;
use serde_json::Value;
use std::path::PathBuf;

pub fn resolve(files: &Files, id: &str) -> Result<(PathBuf, PathBuf), String> {
    let file = files
        .store
        .linked_file(id)?
        .ok_or("Linked file not found in this workspace")?;
    let folder = files
        .store
        .linked_folder(&file.folder_id)?
        .ok_or("Connected folder not found")?;
    Ok((PathBuf::from(folder.path), PathBuf::from(file.path)))
}

pub fn dispatch(files: &Files, command: &str, args: &Value) -> Option<Result<Value, String>> {
    key_files::commands::dispatch(command, args, |id| resolve(files, id)).map(|result| {
        result.and_then(|value| {
            if command == "file_text_save" {
                // The watcher/indexer observes the atomic replacement and retains the file ID.
                if let Some(id) = args.get("id").and_then(Value::as_str) {
                    if let Some(file) = files.store.linked_file(id)? {
                        let _ = files.store.sync_linked_folder(&file.folder_id, &[file.path]);
                        files.wake();
                    }
                }
            }
            Ok(value)
        })
    })
}
