//! Files as they were before the agent wrote them, so the user can put one back.
//! The runtime saves each copy in the session's snapshot directory (`<id>.bin` and
//! `<id>.json`, a record of the path and whether it existed). Reverting happens here:
//! only inside the thread's working folder, never through a symlink, atomically.
use crate::sessions::{Store, no_symlink, validate_id};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
};

#[derive(Deserialize)]
struct Record {
    path: String,
    existed: bool,
    size: u64,
}

fn valid_snapshot(id: &str) -> bool {
    id.len() == 26 && id.starts_with("s-") && id[2..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// The nearest existing ancestor of `path`, canonical.
fn existing_ancestor(path: &Path) -> Result<PathBuf, String> {
    let mut current = path;
    loop {
        if let Ok(found) = fs::canonicalize(current) {
            return Ok(found);
        }
        current = current
            .parent()
            .ok_or_else(|| "The file's folder is gone".to_string())?;
    }
}

impl Store {
    /// The session's snapshot directory, created private. The runtime writes there.
    pub fn snapshot_directory(&self, session_id: &str) -> Result<PathBuf, String> {
        validate_id(session_id)?;
        self.session(session_id)?;
        let root = self.directory.join("snapshots");
        no_symlink(&root)?;
        let directory = root.join(session_id);
        no_symlink(&directory)?;
        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for path in [&root, &directory] {
                fs::set_permissions(path, fs::Permissions::from_mode(0o700))
                    .map_err(|e| e.to_string())?;
            }
        }
        Ok(directory)
    }

    pub fn remove_snapshots(&self, session_id: &str) -> Result<(), String> {
        let directory = self.directory.join("snapshots").join(session_id);
        no_symlink(&directory)?;
        match fs::remove_dir_all(&directory) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
            _ => Ok(()),
        }
    }

    /// The working folder the thread's agent runs in (its first `thread` entry).
    fn working_folder(&self, session_id: &str) -> Result<PathBuf, String> {
        let entries = self.transcript_read(session_id)?;
        let cwd = entries
            .iter()
            .find(|entry| entry.get("type").and_then(Value::as_str) == Some("thread"))
            .and_then(|entry| entry.get("cwd"))
            .and_then(Value::as_str)
            .ok_or_else(|| "This thread has no working folder".to_string())?;
        let folder =
            fs::canonicalize(cwd).map_err(|_| "The thread's folder is gone".to_string())?;
        if folder.parent().is_none() {
            return Err("The thread's folder cannot be the disk's root".into());
        }
        Ok(folder)
    }

    /// Puts a file back as the snapshot kept it: its old contents, or no file at all
    /// when the agent created it.
    pub fn revert_file(&self, session_id: &str, snapshot: &str) -> Result<Value, String> {
        if !valid_snapshot(snapshot) {
            return Err("Invalid snapshot".into());
        }
        let directory = self.snapshot_directory(session_id)?;
        let record_path = directory.join(format!("{snapshot}.json"));
        let data_path = directory.join(format!("{snapshot}.bin"));
        no_symlink(&record_path)?;
        no_symlink(&data_path)?;
        let record: Record = serde_json::from_slice(
            &fs::read(&record_path).map_err(|_| "That copy of the file is gone".to_string())?,
        )
        .map_err(|e| format!("Invalid snapshot record: {e}"))?;
        let data = fs::read(&data_path).map_err(|_| "That copy of the file is gone".to_string())?;
        if data.len() as u64 != record.size {
            return Err("That copy of the file is damaged".into());
        }
        let path = PathBuf::from(&record.path);
        if !path.is_absolute()
            || path
                .components()
                .any(|part| matches!(part, Component::ParentDir | Component::CurDir))
        {
            return Err("Invalid snapshot path".into());
        }
        let folder = self.working_folder(session_id)?;
        let parent = path.parent().ok_or("Invalid snapshot path")?;
        if !existing_ancestor(parent)?.starts_with(&folder) {
            return Err("Key only reverts files inside the thread's folder".into());
        }
        let name = path.file_name().ok_or("Invalid snapshot path")?;
        if let Ok(meta) = fs::symlink_metadata(&path) {
            if !meta.is_file() {
                return Err("Key only reverts regular files".into());
            }
        }
        if !record.existed {
            match fs::remove_file(&path) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.to_string());
                }
                _ => {}
            }
            return Ok(json!({"path": record.path, "removed": true}));
        }
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        if !fs::canonicalize(parent)
            .map_err(|e| e.to_string())?
            .starts_with(&folder)
        {
            return Err("Key only reverts files inside the thread's folder".into());
        }
        let temporary = parent.join(format!(".{}.key-revert-{snapshot}", name.to_string_lossy()));
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|e| e.to_string())?;
        let written = file
            .write_all(&data)
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string());
        if let Ok(meta) = fs::metadata(&path) {
            let _ = fs::set_permissions(&temporary, meta.permissions());
        }
        if let Err(error) =
            written.and_then(|_| fs::rename(&temporary, &path).map_err(|e| e.to_string()))
        {
            let _ = fs::remove_file(&temporary);
            return Err(error);
        }
        Ok(json!({"path": record.path, "restored": true}))
    }
}

#[cfg(test)]
mod tests {
    use crate::sessions::Store;
    use crate::sessions::tests::{context, grant};
    use serde_json::json;
    use std::fs;

    fn snapshot(store: &Store, session: &str, id: &str, path: &str, existed: bool, data: &str) {
        let directory = store.snapshot_directory(session).unwrap();
        fs::write(directory.join(format!("{id}.bin")), data).unwrap();
        fs::write(
            directory.join(format!("{id}.json")),
            json!({"path": path, "existed": existed, "size": data.len(), "sha256": ""}).to_string(),
        )
        .unwrap();
    }

    #[test]
    fn snapshots_revert_one_file_inside_the_threads_folder_only() {
        let root = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let folder = fs::canonicalize(work.path()).unwrap();
        let mut store = Store::open(root.path()).unwrap();
        store
            .open_session("t1".into(), "Thread".into(), grant(), context())
            .unwrap();
        store
            .transcript_append("t1", &[json!({"type":"thread","cwd": folder})])
            .unwrap();
        let note = folder.join("note.txt");
        fs::write(&note, "agent wrote this").unwrap();
        let a = "s-aaaaaaaaaaaaaaaaaaaaaaaa";
        snapshot(&store, "t1", a, note.to_str().unwrap(), true, "original");
        assert_eq!(store.revert_file("t1", a).unwrap()["restored"], true);
        assert_eq!(fs::read_to_string(&note).unwrap(), "original");

        let created = folder.join("sub/new.txt");
        fs::create_dir_all(created.parent().unwrap()).unwrap();
        fs::write(&created, "new").unwrap();
        let b = "s-bbbbbbbbbbbbbbbbbbbbbbbb";
        snapshot(&store, "t1", b, created.to_str().unwrap(), false, "");
        assert_eq!(store.revert_file("t1", b).unwrap()["removed"], true);
        assert!(!created.exists());

        let outside = tempfile::tempdir().unwrap();
        let elsewhere = outside.path().join("x.txt");
        fs::write(&elsewhere, "keep").unwrap();
        let c = "s-cccccccccccccccccccccccc";
        snapshot(&store, "t1", c, elsewhere.to_str().unwrap(), true, "evil");
        assert!(store.revert_file("t1", c).unwrap_err().contains("inside"));
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), "keep");

        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(outside.path(), folder.join("link")).unwrap();
            let d = "s-dddddddddddddddddddddddd";
            snapshot(
                &store,
                "t1",
                d,
                folder.join("link/x.txt").to_str().unwrap(),
                true,
                "evil",
            );
            assert!(store.revert_file("t1", d).is_err());
            assert_eq!(fs::read_to_string(&elsewhere).unwrap(), "keep");
        }
        assert!(store.revert_file("t1", "../../etc").is_err());
        assert!(
            store
                .revert_file("t1", "s-eeeeeeeeeeeeeeeeeeeeeeee")
                .is_err()
        );
        store.delete_session("t1").unwrap();
        assert!(!root.path().join("key-agent/snapshots/t1").exists());
    }
}
