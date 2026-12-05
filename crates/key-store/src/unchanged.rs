// Answers that change only when the database does: the library's counts, its vector count, the
// lookup and backfill queues. The status bar asks for them every few seconds, and at 50,000
// sources they cost over 100 ms a round, so an idle library kept a core a few percent busy.
// Each is kept with the database's version it was read at (`PRAGMA data_version` on a
// connection of its own, which moves with every commit from any other connection, this
// process's writer or another process) and read again only once that moved.
use crate::{Result, e};
use rusqlite::Connection;
use std::any::Any;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};

type Kept = HashMap<String, (i64, Arc<dyn Any + Send + Sync>)>;

pub(crate) struct Unchanged {
    /// Only ever reads `data_version`, so its own version never moves for its own reasons.
    version: Mutex<Connection>,
    kept: Mutex<Kept>,
}

impl Unchanged {
    pub(crate) fn open(path: &Path) -> Result<Self> {
        let version = Connection::open(path).map_err(e)?;
        version.execute_batch("PRAGMA query_only=1; PRAGMA busy_timeout=5000;").map_err(e)?;
        Ok(Self { version: Mutex::new(version), kept: Mutex::default() })
    }

    fn version(&self) -> Result<i64> {
        let db = self.version.lock().map_err(|_| "The database version lock is poisoned".to_string())?;
        db.query_row("PRAGMA data_version", [], |r| r.get(0)).map_err(e)
    }

    /// `read()`'s answer as of the database's current version: kept from an earlier call when
    /// nothing was written since, read again otherwise.
    pub(crate) fn get<T: Clone + Send + Sync + 'static>(&self, key: &str, read: impl FnOnce() -> Result<T>) -> Result<T> {
        // The version is taken before reading, so a write that lands meanwhile is read again next time.
        let version = self.version()?;
        if let Some((at, value)) = self.kept.lock().map_err(|_| "The kept answers' lock is poisoned".to_string())?.get(key) {
            if *at == version {
                if let Some(value) = value.downcast_ref::<T>() {
                    return Ok(value.clone());
                }
            }
        }
        let value = read()?;
        self.kept.lock().map_err(|_| "The kept answers' lock is poisoned".to_string())?.insert(key.to_string(), (version, Arc::new(value.clone())));
        Ok(value)
    }
}
