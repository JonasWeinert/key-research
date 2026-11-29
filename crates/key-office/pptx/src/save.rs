//! Writing decks off the command thread: Key's autosave (`doc.autosave`, answered once written)
//! and crash recovery copies (DeckCraft's AutoRecover records: `<uid>.deckcraft` + `<uid>.json`
//! in `<KEY_DOCX_RECOVERY_DIR>/pptx`, which `deckcraft_engine::recovery` reads). The command
//! thread only takes the deck's `Arc` (DeckCraft's documents are immutable snapshots); encoding
//! and writing happen here, in request order.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::mpsc;

use deckcraft_engine::model::Presentation;
use key_office_kit::ipc::{Reply, Sink, encode_response};
use serde_json::{Value, json};

/// Formats an autosave writes (DeckCraft writes these fully; others go through `doc.save`).
pub const AUTOSAVE_FORMATS: [&str; 4] = ["pptx", "potx", "ppsx", "deckcraft"];

/// A file's modification time in whole milliseconds (as Key compares it) and size.
pub fn file_stamp(path: &Path) -> Option<(i64, u64)> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64;
    Some((mtime, meta.len()))
}

/// The format a path saves as.
pub fn format_of(path: &str) -> String {
    Path::new(path).extension().and_then(|e| e.to_str()).unwrap_or("pptx").to_ascii_lowercase()
}

/// Writes beside the file, then renames over it: a failed write leaves the old file.
pub fn write_atomic(path: &str, bytes: &[u8]) -> Result<(), String> {
    let tmp = format!("{path}.key-tmp");
    std::fs::write(&tmp, bytes).map_err(|e| format!("{path}: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("{path}: {e}")
    })
}

/// The deck's bytes in the format of `path`'s extension.
pub fn encode(p: &Presentation, format: &str) -> Result<Vec<u8>, String> {
    deckcraft_engine::cmd::file::save_bytes(p, format).map_err(|e| e.to_string())
}

pub struct SaveJob {
    pub id: u64,
    pub path: String,
    pub pres: Arc<Presentation>,
    pub revision: u64,
    pub expect: Option<(i64, u64)>,
}

/// The writer's half of `doc.autosave`: encode, check the file is still the one Key saw, write.
pub fn write_autosave(job: &SaveJob) -> Result<Value, String> {
    let bytes = encode(&job.pres, &format_of(&job.path))?;
    let target = Path::new(&job.path);
    if let Some((mtime, size)) = job.expect {
        match file_stamp(target) {
            None => return Err(format!("MISSING_ON_DISK: {} is not there any more", job.path)),
            Some((m, z)) if m != mtime || z != size => return Err(format!("CHANGED_ON_DISK: {} was changed by another app", job.path)),
            Some(_) => {}
        }
    }
    write_atomic(&job.path, &bytes)?;
    let (mtime, size) = file_stamp(target).ok_or_else(|| format!("{}: saved, but it can't be read back", job.path))?;
    Ok(json!({"saved": true, "path": job.path, "revision": job.revision, "mtime": mtime, "size": size}))
}

/// The autosave writer: jobs in order, each answers its request.
pub struct Saver {
    tx: Option<mpsc::Sender<SaveJob>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Saver {
    pub fn start(sink: Arc<dyn Sink>) -> Saver {
        let (tx, rx) = mpsc::channel::<SaveJob>();
        let thread = std::thread::Builder::new()
            .name("key-pptx-autosave".into())
            .spawn(move || {
                while let Ok(job) = rx.recv() {
                    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| write_autosave(&job)))
                        .unwrap_or_else(|_| Err("the autosave failed inside the presentation editor".into()));
                    sink.send(encode_response(job.id, r.map(Reply::json)));
                }
            })
            .ok();
        Saver { tx: Some(tx), thread }
    }

    /// Queues a job; when the writer is gone the job is written here.
    pub fn send(&self, job: SaveJob) -> Option<Result<Value, String>> {
        match &self.tx {
            Some(tx) => match tx.send(job) {
                Ok(()) => None,
                Err(mpsc::SendError(job)) => Some(write_autosave(&job)),
            },
            None => Some(write_autosave(&job)),
        }
    }

    /// Writes what is queued, then stops.
    pub fn finish(&mut self) {
        self.tx.take();
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

// ── Recovery ─────────────────────────────────────────────────────────────────

/// How often a dirty deck's copy is written at most.
pub const RECOVERY_EVERY: std::time::Duration = std::time::Duration::from_secs(10);

enum RecoveryJob {
    Write { uid: u64, pres: Arc<Presentation>, path: Option<String>, title: String },
    Discard { uid: u64 },
    Flush(mpsc::Sender<()>),
}

/// Recovery copies in their own folder (`<dir>/pptx`: the DOCX engine keeps its records in the
/// folder itself), written on a worker.
pub struct Recovery {
    pub dir: PathBuf,
    tx: Option<mpsc::Sender<RecoveryJob>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn files(dir: &Path, uid: u64) -> (PathBuf, PathBuf) {
    (dir.join(format!("{uid}.deckcraft")), dir.join(format!("{uid}.json")))
}

fn write_copy(dir: &Path, uid: u64, pres: &Presentation, path: Option<&str>, title: &str) -> Result<(), String> {
    let bytes = deckcraft_format::save(pres).map_err(|e| e.to_string())?;
    let (d, m) = files(dir, uid);
    let dp = d.to_string_lossy().to_string();
    write_atomic(&dp, &bytes)?;
    let meta = json!({"path": path, "title": title, "saved": now_secs(), "owner": deckcraft_engine::recovery::instance_id()});
    write_atomic(&m.to_string_lossy(), meta.to_string().as_bytes())
}

impl Recovery {
    pub fn start(root: &Path) -> Recovery {
        let dir = root.join("pptx");
        let _ = std::fs::create_dir_all(&dir);
        // Holds this process's lock in the folder (DeckCraft's recovery leaves the records of a
        // running instance alone), writing nothing.
        let _ = deckcraft_engine::recovery::save(&deckcraft_engine::Session::new(), &dir);
        let (tx, rx) = mpsc::channel::<RecoveryJob>();
        let at = dir.clone();
        let thread = std::thread::Builder::new()
            .name("key-pptx-recovery".into())
            .spawn(move || {
                while let Ok(job) = rx.recv() {
                    match job {
                        RecoveryJob::Write { uid, pres, path, title } => {
                            let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| write_copy(&at, uid, &pres, path.as_deref(), &title)));
                            if let Ok(Err(e)) = r {
                                eprintln!("key-office-host: recovery copy: {e}");
                            }
                        }
                        RecoveryJob::Discard { uid } => deckcraft_engine::recovery::discard(&at, uid),
                        RecoveryJob::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            })
            .ok();
        Recovery { dir, tx: Some(tx), thread }
    }

    pub fn write(&self, uid: u64, pres: Arc<Presentation>, path: Option<String>, title: String) {
        if let Some(tx) = &self.tx {
            let _ = tx.send(RecoveryJob::Write { uid, pres, path, title });
        }
    }

    pub fn discard(&self, uid: u64) {
        if let Some(tx) = &self.tx {
            let _ = tx.send(RecoveryJob::Discard { uid });
        }
    }

    /// Waits until everything queued is written.
    pub fn flush(&self) {
        let (done, wait) = mpsc::channel();
        if let Some(tx) = &self.tx
            && tx.send(RecoveryJob::Flush(done)).is_ok()
        {
            let _ = wait.recv_timeout(std::time::Duration::from_secs(60));
        }
    }

    /// Copies an earlier run left (or this one's, of decks it no longer has open): `{id, name,
    /// savedAt, path?}`, newest first. `open` are the uids open here.
    pub fn list(&self, open: &[u64]) -> Vec<Value> {
        self.flush();
        let mut v: Vec<(u64, Value)> = deckcraft_engine::recovery::list(&self.dir).into_iter().filter(|(uid, _)| !open.contains(uid)).collect();
        v.sort_by_key(|(uid, m)| std::cmp::Reverse((m.get("saved").and_then(Value::as_u64).unwrap_or(0), *uid)));
        v.into_iter()
            .map(|(uid, m)| {
                let saved = m.get("saved").and_then(Value::as_i64).unwrap_or(0);
                let at = chrono::DateTime::from_timestamp(saved, 0).map(|d| d.to_rfc3339_opts(chrono::SecondsFormat::Secs, true)).unwrap_or_default();
                let name = m.get("title").and_then(Value::as_str).filter(|t| !t.is_empty()).unwrap_or("Untitled presentation");
                let mut r = json!({"id": uid.to_string(), "name": name, "savedAt": at});
                if let Some(p) = m.get("path").and_then(Value::as_str) {
                    r["path"] = json!(p);
                }
                r
            })
            .collect()
    }

    /// A record's deck, read back: (deck, its file, its title).
    pub fn load(&self, uid: u64) -> Result<(Presentation, Option<String>, String), String> {
        self.flush();
        let (d, m) = files(&self.dir, uid);
        let bytes = std::fs::read(&d).map_err(|_| "no such recovery copy".to_string())?;
        let mut p = deckcraft_format::load(&bytes).map_err(|e| e.to_string())?;
        deckcraft_format::repair(&mut p);
        let meta: Value = std::fs::read(&m).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
        let path = meta.get("path").and_then(Value::as_str).map(str::to_string);
        let title = meta.get("title").and_then(Value::as_str).filter(|t| !t.is_empty()).unwrap_or("Presentation").to_string();
        Ok((p, path, title))
    }

    pub fn finish(&mut self) {
        self.tx.take();
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}
