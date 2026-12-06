// The host's change events, through its `library.events` seam: the change generation (views
// compare it to know their snapshot is current), `database-changed` after a commit, the library
// changed, and waiting for the next change (auto-add follows changes without polling). Without a
// host (the crate's own tests) a local generation stands in.
use key_plugin::Service;
use serde_json::{Value as Json, json};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};

static SEAM: OnceLock<Service> = OnceLock::new();
static LOCAL: AtomicU64 = AtomicU64::new(1);
/// The local stand-in's waiters: the generation seen and a count of releases.
static LOCAL_CHANGES: (Mutex<(u64, u64)>, Condvar) = (Mutex::new((1, 0)), Condvar::new());

/// Binds the host's events (once per host process; every workspace host has its own process).
pub fn bind(seam: Service) {
    let _ = SEAM.set(seam);
}

pub fn generation() -> u64 {
    match SEAM.get() {
        Some(seam) => seam("generation", &Json::Null).ok().and_then(|v| v.as_u64()).unwrap_or(0),
        None => LOCAL.load(Ordering::Acquire),
    }
}

/// A database committed a change; `change` names its rows and columns when known
/// (`key_store::databases::change_summary`), for `database.changed`.
pub fn database_changed(database_id: &str, revision: i64, change: Option<Json>) {
    if let Some(seam) = SEAM.get() {
        let mut payload = json!({ "databaseId": database_id, "revision": revision });
        if let Some(Json::Object(change)) = change {
            payload.as_object_mut().map(|p| p.extend(change));
        }
        let _ = seam("databaseChanged", &payload);
    }
}

pub fn library_changed() {
    match SEAM.get() {
        Some(seam) => {
            let _ = seam("changed", &Json::Null);
        }
        None => {
            let now = LOCAL.fetch_add(1, Ordering::AcqRel) + 1;
            let (lock, changed) = &LOCAL_CHANGES;
            if let Ok(mut state) = lock.lock() {
                state.0 = state.0.max(now);
            }
            changed.notify_all();
        }
    }
}

/// Blocks until something changes after `after` or `release` is called; answers the generation.
pub fn wait(after: u64) -> u64 {
    if let Some(seam) = SEAM.get() {
        return seam("wait", &json!({ "after": after })).ok().and_then(|v| v.as_u64()).unwrap_or(after);
    }
    let (lock, changed) = &LOCAL_CHANGES;
    let Ok(mut state) = lock.lock() else { return generation() };
    let released = state.1;
    while state.0 <= after && state.1 == released {
        state = match changed.wait(state) {
            Ok(state) => state,
            Err(_) => break,
        };
    }
    generation()
}

/// Wakes every `wait` (the plugin stopping ends its waiter).
pub fn release() {
    match SEAM.get() {
        Some(seam) => {
            let _ = seam("release", &Json::Null);
        }
        None => {
            let (lock, changed) = &LOCAL_CHANGES;
            if let Ok(mut state) = lock.lock() {
                state.1 = state.1.wrapping_add(1);
            }
            changed.notify_all();
        }
    }
}
