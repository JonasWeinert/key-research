//! Connected text operations are Rust functions, scoped through the workspace store.
use super::{json_output, library_store::Library};
use crate::ipc::Output;
use serde_json::Value;
use std::path::PathBuf;

pub fn resolve(library: &Library, id: &str) -> Result<(PathBuf, PathBuf), String> {
    let file = library
        .store
        .linked_file(id)?
        .ok_or("Linked file not found in this workspace")?;
    let folder = library
        .store
        .linked_folder(&file.folder_id)?
        .ok_or("Connected folder not found")?;
    Ok((PathBuf::from(folder.path), PathBuf::from(file.path)))
}

pub fn dispatch(library: &Library, command: &str, args: &Value) -> Option<Result<Output, String>> {
    if let Some(result) = super::file_terminal::dispatch(library, command, args) {
        return Some(result);
    }
    if let Some(result) = super::file_run::dispatch(library, command, args) {
        return Some(result);
    }
    key_files::commands::dispatch(command, args, |id| resolve(library, id)).map(|result| {
        result.and_then(|value| {
            if command == "file_text_save" {
                // The watcher/indexer observes the atomic replacement and retains the file ID.
                if let Some(id) = args.get("id").and_then(Value::as_str) {
                    if let Some(file) = library.store.linked_file(id)? {
                        let _ = library
                            .store
                            .sync_linked_folder(&file.folder_id, &[file.path]);
                        library.indexer.wake();
                    }
                }
            }
            json_output(value)
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn file_host_dispatch_round_trip() {
        const CHILD: &str = "KEY_FILE_DISPATCH_CHILD";
        if std::env::var_os(CHILD).is_none() {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "backend::file_commands::tests::file_host_dispatch_round_trip",
                    "--nocapture",
                    "--test-threads=1",
                ])
                .env(CHILD, "1")
                .env("KEY_OPENALEX_ENABLED", "0")
                .env("KEY_INDEX_EMBEDDINGS", "0")
                .env("KEY_CONNECTORS_NO_AUTO_CHECK", "1")
                .env("KEY_FEEDS_START_DELAY_MS", "3600000")
                .env("SHELL", "/bin/sh")
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}\n{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            return;
        }
        let root = tempfile::tempdir().unwrap();
        let files = tempfile::tempdir().unwrap();
        std::fs::write(files.path().join("unknown.data"), "original").unwrap();
        let host = super::super::Host::new(root.path().join("workspace/Library")).unwrap();
        let folder = host.library.store.link_folder(files.path()).unwrap();
        let file = host
            .library
            .store
            .linked_file_at(&folder.id, "unknown.data")
            .unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .build()
            .unwrap();
        let headers = http::HeaderMap::new();
        let call = |command: &str, args: Value, binary: &[u8]| {
            let output = runtime
                .block_on(host.dispatch(command, &args, binary, &headers))
                .unwrap();
            let Output::Json(value) = output else {
                panic!("Expected JSON")
            };
            value
        };
        let unsupported = call("file_run_plan", json!({"id":file.id}), &[]);
        assert_eq!(unsupported["supported"], false);
        std::fs::write(files.path().join("script.py"), "print(42)").unwrap();
        let script = host.library.store.linked_file_at(&folder.id, "script.py").unwrap();
        let unavailable = call("file_run_plan", json!({"id":script.id,"environmentId":"removed-venv"}), &[]);
        assert_eq!(unavailable["supported"], true);
        assert!(unavailable["plan"].is_null());
        assert!(unavailable["error"].as_str().unwrap().contains("unavailable"));
        assert!(unavailable["environments"].is_array());
        let existing_bib = files.path().join("existing.bib");
        let incoming_bib = files.path().join("incoming.bib");
        std::fs::write(&existing_bib, "% unsaved\n@article{x,title={Old}}").unwrap();
        std::fs::write(&incoming_bib, "@article{x,title={New}}").unwrap();
        let updated = call("store_biblio_upsert", json!({"existingPath":existing_bib,"incomingPath":incoming_bib}), &[]);
        assert_eq!(updated["text"], "% unsaved\n@article{x,title={New}}");
        let read = call("file_text_read", json!({"id":file.id}), &[]);
        assert_eq!(read["text"], "original");
        let text = "large file text\n".repeat(80000);
        let save = json!({"id":file.id,"text":text,"encoding":read["encoding"],"expected":read["revision"]});
        let written = call(
            "file_text_save",
            json!({}),
            &serde_json::to_vec(&save).unwrap(),
        );
        assert!(written["hash"].is_string());
        assert_eq!(
            std::fs::read_to_string(files.path().join("unknown.data")).unwrap(),
            text
        );
        assert!(
            runtime
                .block_on(host.dispatch(
                    "file_text_read",
                    &json!({"id":"other-workspace"}),
                    &[],
                    &headers
                ))
                .is_err()
        );
        let session = call("file_terminal_open", json!({"folderId":folder.id}), &[])["session"]
            .as_u64()
            .unwrap();
        assert!(!host.can_suspend());
        call(
            "file_terminal_input",
            json!({"session":session,"text":"printf 'HOST_PTY_OK\\n'; exit 0\n"}),
            &[],
        );
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let mut output = Vec::new();
        loop {
            let poll = call("file_terminal_poll", json!({"session":session}), &[]);
            output.extend(
                poll["data"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|v| v.as_u64().unwrap() as u8),
            );
            if poll["eof"] == true && poll["exitCode"].is_number() {
                break;
            }
            assert!(std::time::Instant::now() < deadline);
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(String::from_utf8_lossy(&output).contains("HOST_PTY_OK"));
        call("file_terminal_close", json!({"session":session}), &[]);
        assert!(host.library.file_terminals.is_empty());
    }
}
