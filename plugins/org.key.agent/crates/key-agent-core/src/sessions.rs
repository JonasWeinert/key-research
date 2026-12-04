//! Persist Key-owned session metadata, not provider credentials or running processes.
use crate::{
    protocol::MAX_SAFE_ID,
    tools::{Context, Grant},
};
use serde::{Deserialize, Serialize};
#[cfg(unix)]
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::{
    collections::BTreeMap,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

const MAX_STATE: u64 = 512 * 1024;
static TEMPORARY: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextRecord {
    pub revision: u64,
    pub context: Context,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Session {
    pub id: String,
    pub title: String,
    pub grant: Grant,
    pub context: Context,
    pub context_revision: u64,
    pub context_history: Vec<ContextRecord>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct State {
    pub version: u32,
    pub sessions: BTreeMap<String, Session>,
    #[serde(default)]
    pub approvals: BTreeMap<String, crate::approvals::Approval>,
}

pub struct Store {
    pub(crate) state: State,
    pub(crate) directory: PathBuf,
    // File locking releases on process exit; no stale PID file prevents recovery.
    _lock: File,
}

pub fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 128
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
    {
        return Err("Invalid opaque session or approval identifier".into());
    }
    Ok(())
}
pub(crate) fn no_symlink(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err("Agent state cannot be a symlink".into()),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}
fn regular_if_present(path: &Path) -> Result<(), String> {
    no_symlink(path)?;
    match fs::symlink_metadata(path) {
        Ok(meta) if !meta.is_file() => Err("Agent state and lock must be regular files".into()),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}
pub(crate) fn private_file(path: &Path, create_new: bool) -> Result<File, String> {
    regular_if_present(path)?;
    let mut options = OpenOptions::new();
    options.read(true).write(true);
    if create_new {
        options.create_new(true);
    } else {
        options.create(true).truncate(false);
    }
    #[cfg(unix)]
    options.mode(0o600);
    let file = options.open(path).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    file.set_permissions(fs::Permissions::from_mode(0o600))
        .map_err(|e| e.to_string())?;
    Ok(file)
}
fn validate_context(context: &Context, grant: &Grant) -> Result<(), String> {
    if grant.workspace_id.trim().is_empty()
        || grant.workspace_id == "all"
        || grant.workspace_id.len() > 256
        || context.workspace_id.as_deref() != Some(grant.workspace_id.as_str())
    {
        return Err("Session context must remain in its granted workspace".into());
    }
    Ok(())
}
impl State {
    fn validate(&self) -> Result<(), String> {
        if self.version != 1 {
            return Err("Unsupported agent state version".into());
        }
        for (key, session) in &self.sessions {
            validate_id(key)?;
            if key != &session.id
                || session.context_revision == 0
                || session.context_revision > MAX_SAFE_ID
                || session.title.trim().is_empty()
                || session.title.len() > 512
            {
                return Err("Invalid persisted session".into());
            }
            validate_context(&session.context, &session.grant)?;
            if session.context_history.len() as u64 != session.context_revision {
                return Err("Invalid session context history".into());
            }
            for (index, record) in session.context_history.iter().enumerate() {
                validate_context(&record.context, &session.grant)?;
                if record.revision != index as u64 + 1 {
                    return Err("Invalid context revision sequence".into());
                }
            }
            if session.context_history.last().map(|r| &r.context) != Some(&session.context) {
                return Err("Session context does not match history".into());
            }
        }
        for (id, approval) in &self.approvals {
            validate_id(id)?;
            let session = self
                .sessions
                .get(&approval.session_id)
                .ok_or("Approval has no session")?;
            if id != &approval.id
                || approval.context_revision == 0
                || approval.context_revision > session.context_revision
                || !approval.arguments.is_object()
                || approval.action != approval.spec.name
            {
                return Err("Invalid persisted approval".into());
            }
            crate::tools::Discovery {
                version: 1,
                actions: vec![approval.spec.clone()],
            }
            .validate()?;
        }
        Ok(())
    }
}
impl Store {
    pub fn open(data_root: &Path) -> Result<Self, String> {
        if !data_root.is_absolute() {
            return Err("Agent data root must be explicit and absolute".into());
        }
        fs::create_dir_all(data_root).map_err(|e| e.to_string())?;
        let directory = fs::canonicalize(data_root)
            .map_err(|e| e.to_string())?
            .join("key-agent");
        no_symlink(&directory)?;
        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))
            .map_err(|e| e.to_string())?;
        let lock = private_file(&directory.join(".lock"), false)?;
        lock.try_lock()
            .map_err(|_| "Agent data directory is already in use".to_string())?;
        let path = directory.join("sessions.json");
        regular_if_present(&path)?;
        let state = match File::open(&path) {
            Ok(file) => {
                #[cfg(unix)]
                file.set_permissions(fs::Permissions::from_mode(0o600))
                    .map_err(|e| e.to_string())?;
                let mut bytes = Vec::new();
                file.take(MAX_STATE + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|e| e.to_string())?;
                if bytes.len() as u64 > MAX_STATE {
                    return Err("Agent state exceeds size limit".into());
                }
                serde_json::from_slice::<State>(&bytes)
                    .map_err(|e| format!("Invalid agent state: {e}"))?
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => State {
                version: 1,
                sessions: BTreeMap::new(),
                approvals: BTreeMap::new(),
            },
            Err(error) => return Err(error.to_string()),
        };
        state.validate()?;
        let mut store = Self {
            state,
            directory,
            _lock: lock,
        };
        store.revoke_after_restart()?;
        Ok(store)
    }
    pub fn list(&self) -> Vec<Session> {
        self.state.sessions.values().cloned().collect()
    }
    pub fn session(&self, id: &str) -> Result<&Session, String> {
        validate_id(id)?;
        self.state
            .sessions
            .get(id)
            .ok_or_else(|| "Unknown agent session".into())
    }
    pub fn open_session(
        &mut self,
        id: String,
        title: String,
        grant: Grant,
        context: Context,
    ) -> Result<Session, String> {
        validate_id(&id)?;
        if self.state.sessions.contains_key(&id) {
            return Err("Agent session already exists".into());
        }
        let session = Session {
            id: id.clone(),
            title,
            grant,
            context: context.clone(),
            context_revision: 1,
            context_history: vec![ContextRecord {
                revision: 1,
                context,
            }],
        };
        let mut next = self.state.clone();
        next.sessions.insert(id, session.clone());
        self.commit(next)?;
        Ok(session)
    }
    pub fn set_context(
        &mut self,
        id: &str,
        expected_revision: u64,
        context: Context,
    ) -> Result<Session, String> {
        let current = self.session(id)?;
        if current.context_revision != expected_revision {
            return Err("Stale agent context revision".into());
        }
        validate_context(&context, &current.grant)?;
        if current.context == context {
            return Ok(current.clone());
        }
        if expected_revision >= MAX_SAFE_ID {
            return Err("Agent context revision exhausted".into());
        }
        let mut next = self.state.clone();
        let session = next.sessions.get_mut(id).unwrap();
        session.context = context.clone();
        session.context_revision += 1;
        session.context_history.push(ContextRecord {
            revision: session.context_revision,
            context,
        });
        let result = session.clone();
        for approval in next.approvals.values_mut().filter(|a| a.session_id == id) {
            approval.revoke();
        }
        self.commit(next)?;
        Ok(result)
    }
    /// Renames a thread; the title is what lists and the API's session list show.
    pub fn rename_session(&mut self, id: &str, title: String) -> Result<Session, String> {
        let title = title.trim().to_string();
        if title.is_empty() || title.len() > 512 {
            return Err("A thread title is 1 to 512 bytes".into());
        }
        self.session(id)?;
        let mut next = self.state.clone();
        let session = next.sessions.get_mut(id).unwrap();
        session.title = title;
        let result = session.clone();
        self.commit(next)?;
        Ok(result)
    }
    /// Removes a thread: its metadata, its approvals (which can no longer be used) and
    /// its transcript. The state is committed first, so a failed file removal leaves an
    /// orphaned transcript that no session can read, never a session without its file.
    pub fn delete_session(&mut self, id: &str) -> Result<(), String> {
        self.session(id)?;
        let mut next = self.state.clone();
        next.sessions.remove(id);
        next.approvals
            .retain(|_, approval| approval.session_id != id);
        self.commit(next)?;
        let path = self
            .directory
            .join("transcripts")
            .join(format!("{id}.jsonl"));
        no_symlink(&path)?;
        self.remove_snapshots(id)?;
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    }
    /// Replaces a session's grant within its workspace. Pending and allowed approvals are
    /// revoked: they were decided under the old grant.
    pub fn set_grant(&mut self, id: &str, grant: Grant) -> Result<Session, String> {
        let current = self.session(id)?;
        if grant.workspace_id != current.grant.workspace_id {
            return Err("A session's grant cannot change workspace".into());
        }
        if current.grant == grant {
            return Ok(current.clone());
        }
        let mut next = self.state.clone();
        let session = next.sessions.get_mut(id).unwrap();
        session.grant = grant;
        let result = session.clone();
        for approval in next.approvals.values_mut().filter(|a| a.session_id == id) {
            approval.revoke();
        }
        self.commit(next)?;
        Ok(result)
    }
    pub(crate) fn commit(&mut self, next: State) -> Result<(), String> {
        next.validate()?;
        let bytes = serde_json::to_vec(&next).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_STATE {
            return Err("Agent state exceeds size limit".into());
        }
        let temporary = (0..100)
            .map(|_| {
                self.directory.join(format!(
                    ".state-{}-{}.tmp",
                    std::process::id(),
                    TEMPORARY.fetch_add(1, Ordering::Relaxed)
                ))
            })
            .find(|path| !path.exists())
            .ok_or("Cannot allocate agent state temporary file")?;
        let destination = self.directory.join("sessions.json");
        no_symlink(&destination)?;
        let result = (|| {
            let mut file = private_file(&temporary, true)?;
            file.write_all(&bytes).map_err(|e| e.to_string())?;
            file.sync_all().map_err(|e| e.to_string())?;
            fs::rename(&temporary, &destination).map_err(|e| e.to_string())?;
            // A rename has committed even if directory sync fails. Keep memory aligned
            // with disk before reporting any durability error to the caller.
            self.state = next;
            File::open(&self.directory)
                .and_then(|dir| dir.sync_all())
                .map_err(|e| e.to_string())
        })();
        if temporary.exists() {
            let _ = fs::remove_file(&temporary);
        }
        result
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::tools::View;
    use tempfile::tempdir;
    pub fn context() -> Context {
        Context {
            workspace_id: Some("workspace-a".into()),
            view: View::Library,
            document_kind: None,
            active_resource_id: None,
            selection: None,
            window_id: None,
        }
    }
    pub fn grant() -> Grant {
        Grant {
            workspace_id: "workspace-a".into(),
            actions: ["library.list".into()].into(),
            allow_mutations: false,
        }
    }
    #[test]
    fn sessions_reopen_with_exact_context_history_and_no_provider_execution() {
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        store
            .open_session("session-a".into(), "Research".into(), grant(), context())
            .unwrap();
        let mut next = context();
        next.view = View::Source;
        let session = store.set_context("session-a", 1, next).unwrap();
        assert_eq!(session.context_revision, 2);
        assert_eq!(
            store
                .set_context("session-a", 2, session.context.clone())
                .unwrap()
                .context_revision,
            2
        );
        drop(store);
        let store = Store::open(root.path()).unwrap();
        assert_eq!(store.session("session-a").unwrap(), &session);
        assert_eq!(session.context_history[0].context, context());
    }
    #[test]
    fn sessions_refuse_ids_workspace_changes_stale_updates_and_parallel_writers() {
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        assert!(Store::open(root.path()).is_err());
        assert!(Store::open(Path::new("relative")).is_err());
        for id in ["", "../escape", "a/b", "a.b"] {
            assert!(
                store
                    .open_session(id.into(), "Title".into(), grant(), context())
                    .is_err()
            );
        }
        store
            .open_session("s".into(), "Title".into(), grant(), context())
            .unwrap();
        assert!(
            store
                .open_session("s".into(), "Overwrite".into(), grant(), context())
                .is_err()
        );
        assert!(store.set_context("s", 0, context()).is_err());
        let mut outside = context();
        outside.workspace_id = Some("workspace-b".into());
        assert!(store.set_context("s", 1, outside).is_err());
        let mut aggregate = grant();
        aggregate.workspace_id = "all".into();
        let mut aggregate_context = context();
        aggregate_context.workspace_id = Some("all".into());
        assert!(
            store
                .open_session(
                    "aggregate".into(),
                    "Aggregate".into(),
                    aggregate,
                    aggregate_context
                )
                .is_err()
        );
        assert_eq!(store.session("s").unwrap().context_revision, 1);
    }
    #[test]
    fn sessions_ignore_interrupted_temporary_files_and_preserve_state_on_write_failure() {
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        let expected = store
            .open_session("s".into(), "Title".into(), grant(), context())
            .unwrap();
        let path = root.path().join("key-agent/sessions.json");
        let backup = root.path().join("saved.json");
        fs::rename(&path, &backup).unwrap();
        fs::create_dir(&path).unwrap();
        let mut next = context();
        next.view = View::Source;
        assert!(store.set_context("s", 1, next).is_err());
        assert_eq!(store.session("s").unwrap(), &expected);
        fs::remove_dir(&path).unwrap();
        fs::rename(&backup, &path).unwrap();
        fs::write(
            root.path().join("key-agent/.state-interrupted.tmp"),
            "partial",
        )
        .unwrap();
        drop(store);
        assert_eq!(
            Store::open(root.path()).unwrap().session("s").unwrap(),
            &expected
        );
    }
    #[test]
    fn sessions_rename_and_delete_with_transcript_and_approvals() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path()).unwrap();
        store
            .open_session("s1".into(), "First".into(), grant(), context())
            .unwrap();
        store
            .transcript_append("s1", &[serde_json::json!({"type":"user","text":"hi"})])
            .unwrap();
        assert_eq!(
            store
                .rename_session("s1", "  Renamed ".into())
                .unwrap()
                .title,
            "Renamed"
        );
        assert!(store.rename_session("s1", " ".into()).is_err());
        drop(store);
        let mut store = Store::open(dir.path()).unwrap();
        assert_eq!(store.session("s1").unwrap().title, "Renamed");
        store.delete_session("s1").unwrap();
        assert!(store.session("s1").is_err());
        assert!(store.transcript_read("s1").is_err());
        assert!(
            !std::fs::canonicalize(dir.path())
                .unwrap()
                .join("key-agent/transcripts/s1.jsonl")
                .exists()
        );
        assert!(store.delete_session("s1").is_err());
        drop(store);
        assert!(Store::open(dir.path()).unwrap().list().is_empty());
    }

    #[test]
    fn sessions_grant_changes_stay_in_the_workspace() {
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        store
            .open_session("s".into(), "Title".into(), grant(), context())
            .unwrap();
        let mut wider = grant();
        wider.actions = ["*".into()].into();
        wider.allow_mutations = true;
        assert_eq!(store.set_grant("s", wider.clone()).unwrap().grant, wider);
        let mut elsewhere = wider.clone();
        elsewhere.workspace_id = "workspace-b".into();
        assert!(store.set_grant("s", elsewhere).is_err());
        drop(store);
        assert_eq!(
            Store::open(root.path())
                .unwrap()
                .session("s")
                .unwrap()
                .grant,
            wider
        );
    }
    #[test]
    fn sessions_reject_corrupt_version_history_and_oversize_state() {
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        store
            .open_session("s".into(), "Title".into(), grant(), context())
            .unwrap();
        drop(store);
        let path = root.path().join("key-agent/sessions.json");
        let original = fs::read(&path).unwrap();
        for data in [
            b"partial".to_vec(),
            vec![b' '; MAX_STATE as usize + 1],
            original.to_vec(),
        ] {
            fs::write(&path, &data).unwrap();
            if data == original {
                let mut value: serde_json::Value = serde_json::from_slice(&data).unwrap();
                value["sessions"]["s"]["contextRevision"] = 2.into();
                fs::write(&path, serde_json::to_vec(&value).unwrap()).unwrap();
            }
            assert!(Store::open(root.path()).is_err());
        }
        fs::write(&path, original).unwrap();
        let mut value: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        value["version"] = 99.into();
        fs::write(&path, serde_json::to_vec(&value).unwrap()).unwrap();
        assert!(Store::open(root.path()).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn sessions_private_permissions_and_symlink_boundaries() {
        use std::os::unix::fs::symlink;
        let root = tempdir().unwrap();
        let mut store = Store::open(root.path()).unwrap();
        store
            .open_session("s".into(), "Title".into(), grant(), context())
            .unwrap();
        drop(store);
        let dir = root.path().join("key-agent");
        let path = dir.join("sessions.json");
        assert_eq!(
            fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let external = root.path().join("external.json");
        fs::rename(&path, &external).unwrap();
        symlink(&external, &path).unwrap();
        assert!(Store::open(root.path()).is_err());
        fs::remove_file(&path).unwrap();
        fs::rename(&external, &path).unwrap();
        let external_dir = root.path().join("external");
        fs::rename(&dir, &external_dir).unwrap();
        symlink(&external_dir, &dir).unwrap();
        assert!(Store::open(root.path()).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn sessions_refuse_nonregular_state_before_opening_a_fifo() {
        let root = tempdir().unwrap();
        let directory = root.path().join("key-agent");
        fs::create_dir(&directory).unwrap();
        let fifo = directory.join("sessions.json");
        assert!(
            std::process::Command::new("mkfifo")
                .arg(&fifo)
                .status()
                .unwrap()
                .success()
        );
        assert!(
            Store::open(root.path())
                .err()
                .unwrap()
                .contains("regular files")
        );
        fs::remove_file(&fifo).unwrap();
        fs::remove_file(directory.join(".lock")).unwrap();
        assert!(
            std::process::Command::new("mkfifo")
                .arg(directory.join(".lock"))
                .status()
                .unwrap()
                .success()
        );
        assert!(
            Store::open(root.path())
                .err()
                .unwrap()
                .contains("regular files")
        );
    }
}
