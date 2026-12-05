// Answers that change only when the database does: the library's counts, its vector count, the
// lookup and backfill queues. The status bar asks for them every few seconds, and at 50,000
// sources they cost over 100 ms a round, so an idle library kept a core a few percent busy.
// Each is kept with the database's version it was read at (`PRAGMA data_version` on a
// connection of its own, which moves with every commit from any other connection, this
// process's writer or another process) and read again only once that moved.
//
// The counts follow the source change log instead (changes.rs): a large library's lookups and
// identification backfill write every few seconds for hours, and none of what they write is
// counted, so the counts are kept while the log gains only other kinds of change.
use crate::{Result, changes, e};
use rusqlite::{Connection, params};
use std::any::Any;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

struct Entry {
    version: i64,
    /// The change log's latest sequence number when read (`get_following` only, else -1).
    seq: i64,
    value: Arc<dyn Any + Send + Sync>,
}

/// Changes looked through at most to keep an answer; past this (an import, a paste) it is read again.
const LOOKED_THROUGH: i64 = 20_000;

pub(crate) struct Unchanged {
    /// Only ever reads, so its own version never moves for its own reasons.
    version: Mutex<Connection>,
    kept: Mutex<HashMap<String, Entry>>,
}

impl Unchanged {
    pub(crate) fn open(path: &Path) -> Result<Self> {
        let version = Connection::open(path).map_err(e)?;
        version.execute_batch("PRAGMA query_only=1; PRAGMA busy_timeout=5000;").map_err(e)?;
        Ok(Self { version: Mutex::new(version), kept: Mutex::default() })
    }

    fn connection(&self) -> Result<MutexGuard<'_, Connection>> {
        self.version.lock().map_err(|_| "The database version lock is poisoned".to_string())
    }

    fn kept(&self) -> Result<MutexGuard<'_, HashMap<String, Entry>>> {
        self.kept.lock().map_err(|_| "The kept answers' lock is poisoned".to_string())
    }

    fn version(db: &Connection) -> Result<i64> {
        db.query_row("PRAGMA data_version", [], |r| r.get(0)).map_err(e)
    }

    /// `read()`'s answer as of the database's current version: kept from an earlier call when
    /// nothing was written since, read again otherwise.
    pub(crate) fn get<T: Clone + Send + Sync + 'static>(&self, key: &str, read: impl FnOnce() -> Result<T>) -> Result<T> {
        // The version is taken before reading, so a write that lands meanwhile is read again next time.
        let version = Self::version(&*self.connection()?)?;
        if let Some(entry) = self.kept()?.get(key) {
            if entry.version == version {
                if let Some(value) = entry.value.downcast_ref::<T>() {
                    return Ok(value.clone());
                }
            }
        }
        let value = read()?;
        self.kept()?.insert(key.to_string(), Entry { version, seq: -1, value: Arc::new(value.clone()) });
        Ok(value)
    }

    /// `read()`'s answer, kept while the database changed only in ways the source change log
    /// records under other kinds than `kinds`. The answer must depend on nothing but what the
    /// log records under `kinds`; a gap in the log (pruned rows) or a long run of changes reads
    /// it again.
    pub(crate) fn get_following<T: Clone + Send + Sync + 'static>(&self, key: &str, kinds: &[&str], read: impl FnOnce() -> Result<T>) -> Result<T> {
        // Both are taken before reading, as in `get`.
        let (version, seq, unchanged) = {
            let db = self.connection()?;
            let version = Self::version(&db)?;
            let seq = changes::latest(&db)?;
            let since = self.kept()?.get(key).map(|entry| (entry.version, entry.seq));
            let unchanged = match since {
                Some((at, _)) if at == version => true,
                Some((_, from)) if from >= 0 && from <= seq && seq - from <= LOOKED_THROUGH => only_other_kinds(&db, from, seq, kinds)?,
                _ => false,
            };
            (version, seq, unchanged)
        };
        if unchanged {
            if let Some(entry) = self.kept()?.get_mut(key) {
                if let Some(value) = entry.value.downcast_ref::<T>().cloned() {
                    entry.version = version;
                    entry.seq = seq;
                    return Ok(value);
                }
            }
        }
        let value = read()?;
        self.kept()?.insert(key.to_string(), Entry { version, seq, value: Arc::new(value.clone()) });
        Ok(value)
    }
}

impl Unchanged {
    /// Drops a kept answer, so the next call reads it again.
    pub(crate) fn forget(&self, key: &str) -> Result<()> {
        self.kept()?.remove(key);
        Ok(())
    }
}

/// Whether every change after `from` up to `to` is still in the log and none is one of `kinds`.
fn only_other_kinds(db: &Connection, from: i64, to: i64, kinds: &[&str]) -> Result<bool> {
    if from == to {
        return Ok(true);
    }
    let kinds = serde_json::to_string(kinds).map_err(e)?;
    let (logged, counted): (i64, i64) = db
        .query_row(
            "SELECT count(*), coalesce(sum(kind IN (SELECT value FROM json_each(?3))), 0) FROM source_input_changes WHERE seq > ?1 AND seq <= ?2",
            params![from, to, kinds],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(e)?;
    Ok(logged == to - from && counted == 0)
}
