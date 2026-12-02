// The host's change events, through its `library.events` seam: the change generation (views
// compare it to know their snapshot is current), `database-changed` after a commit, and the
// library changed. Without a host (the crate's own tests) a local generation stands in.
use key_plugin::Service;
use serde_json::{Value as Json, json};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};

static SEAM: OnceLock<Service> = OnceLock::new();
static LOCAL: AtomicU64 = AtomicU64::new(1);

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

pub fn database_changed(database_id: &str, revision: i64) {
    if let Some(seam) = SEAM.get() {
        let _ = seam("databaseChanged", &json!({ "databaseId": database_id, "revision": revision }));
    }
}

pub fn library_changed() {
    match SEAM.get() {
        Some(seam) => {
            let _ = seam("changed", &Json::Null);
        }
        None => {
            LOCAL.fetch_add(1, Ordering::AcqRel);
        }
    }
}
