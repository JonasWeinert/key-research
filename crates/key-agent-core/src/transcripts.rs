//! Each thread's conversation as an append-only JSON-lines file beside the session
//! state: what the user wrote, what the agent answered, tool runs, diffs, approvals
//! and the provider handle to resume with. A torn last line from an interrupted
//! write is ignored on read, never repaired by guessing.
use crate::sessions::{Store, no_symlink, private_file, validate_id};
use serde_json::Value;
use std::{
    fs,
    io::{Read, Seek, SeekFrom, Write},
};

pub const MAX_ENTRY: usize = 256 * 1024;
pub const MAX_TRANSCRIPT: u64 = 32 * 1024 * 1024;

impl Store {
    fn transcript_path(&self, session_id: &str) -> Result<std::path::PathBuf, String> {
        validate_id(session_id)?;
        self.session(session_id)?;
        let directory = self.directory.join("transcripts");
        no_symlink(&directory)?;
        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let path = directory.join(format!("{session_id}.jsonl"));
        no_symlink(&path)?;
        Ok(path)
    }

    /// Appends entries and syncs them before the call is acknowledged.
    pub fn transcript_append(&self, session_id: &str, entries: &[Value]) -> Result<u64, String> {
        if entries.is_empty() || entries.len() > 512 {
            return Err("Append between 1 and 512 transcript entries".into());
        }
        let mut lines = String::new();
        for entry in entries {
            let kind = entry.get("type").and_then(Value::as_str);
            if !entry.is_object() || kind.is_none_or(|kind| kind.is_empty() || kind.len() > 64) {
                return Err("Each transcript entry is an object with a type".into());
            }
            let line = serde_json::to_string(entry).map_err(|e| e.to_string())?;
            if line.len() > MAX_ENTRY {
                return Err("Transcript entry exceeds 256 KiB".into());
            }
            lines.push_str(&line);
            lines.push('\n');
        }
        let path = self.transcript_path(session_id)?;
        let mut file = private_file(&path, false)?;
        let size = file.seek(SeekFrom::End(0)).map_err(|e| e.to_string())?;
        if size + lines.len() as u64 > MAX_TRANSCRIPT {
            return Err("This thread's transcript is full; start a new thread".into());
        }
        file.write_all(lines.as_bytes())
            .map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        Ok(size + lines.len() as u64)
    }

    pub fn transcript_read(&self, session_id: &str) -> Result<Vec<Value>, String> {
        let path = self.transcript_path(session_id)?;
        let mut bytes = Vec::new();
        match fs::File::open(&path) {
            Ok(file) => {
                file.take(MAX_TRANSCRIPT + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|e| e.to_string())?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.to_string()),
        }
        let text = String::from_utf8_lossy(&bytes);
        let complete = text.rfind('\n').map_or("", |end| &text[..end]);
        complete
            .split('\n')
            .filter(|line| !line.is_empty())
            .map(|line| {
                serde_json::from_str(line).map_err(|e| format!("Invalid transcript line: {e}"))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use crate::sessions::Store;
    use crate::sessions::tests::{context, grant};
    use serde_json::json;
    use std::io::Write;

    #[test]
    fn transcripts_append_read_and_ignore_a_torn_last_line() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        store
            .open_session("t1".into(), "Thread".into(), grant(), context())
            .unwrap();
        assert!(store.transcript_read("t1").unwrap().is_empty());
        store
            .transcript_append(
                "t1",
                &[
                    json!({"type":"user","text":"Hi"}),
                    json!({"type":"provider","provider":"codex","nativeId":"x"}),
                ],
            )
            .unwrap();
        store
            .transcript_append("t1", &[json!({"type":"assistant","text":"Hello"})])
            .unwrap();
        let path = root.path().join("key-agent/transcripts/t1.jsonl");
        std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(b"{\"type\":\"assis")
            .unwrap();
        let entries = store.transcript_read("t1").unwrap();
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[2]["text"], "Hello");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        drop(store);
        let reopened = Store::open(root.path()).unwrap();
        assert_eq!(reopened.transcript_read("t1").unwrap().len(), 3);
    }

    #[test]
    fn transcripts_reject_unknown_sessions_and_malformed_entries() {
        let root = tempfile::tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        store
            .open_session("t2".into(), "Thread".into(), grant(), context())
            .unwrap();
        assert!(
            store
                .transcript_append("missing", &[json!({"type":"user"})])
                .is_err()
        );
        assert!(
            store
                .transcript_append("../t2", &[json!({"type":"user"})])
                .is_err()
        );
        assert!(store.transcript_append("t2", &[json!("text")]).is_err());
        assert!(
            store
                .transcript_append("t2", &[json!({"text":"no type"})])
                .is_err()
        );
        assert!(store.transcript_append("t2", &[]).is_err());
        let large = "x".repeat(super::MAX_ENTRY);
        assert!(
            store
                .transcript_append("t2", &[json!({"type":"user","text":large})])
                .is_err()
        );
    }
}
