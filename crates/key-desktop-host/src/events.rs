// Events the host sends without being asked: background work (DOI backfill, OpenAlex
// lookups) marks the library changed and, at most once per `THROTTLE`, Electron gets a
// `library-changed` frame (id 0, see rust-bridge.ts) so open views refresh instead of polling.
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, mpsc};
use std::time::{Duration, Instant};

const THROTTLE: Duration = Duration::from_millis(1500);
static LIBRARY_CHANGED: AtomicBool = AtomicBool::new(false);
static GENERATION: AtomicU64 = AtomicU64::new(1);
static EVENTS: OnceLock<mpsc::Sender<(String, serde_json::Value)>> = OnceLock::new();
/// Wakes those waiting for the next change (`wait_for_change`): the generation, and a count of
/// releases (a package that stops wakes its own waiter so it can end).
static CHANGES: (Mutex<(u64, u64)>, Condvar) = (Mutex::new((1, 0)), Condvar::new());

pub fn generation() -> u64 {
    GENERATION.load(Ordering::Acquire)
}
fn advance_generation() {
    let now = GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
    let (lock, changed) = &CHANGES;
    if let Ok(mut state) = lock.lock() {
        state.0 = state.0.max(now);
    }
    changed.notify_all();
}

/// Blocks until the generation passes `after` (something changed) or `release` is called;
/// answers the generation then. Packages follow changes with it instead of polling
/// (org.key.databases' auto-add asks the scheduler to run its job after each change).
pub fn wait_for_change(after: u64) -> u64 {
    let (lock, changed) = &CHANGES;
    let Ok(mut state) = lock.lock() else { return generation() };
    let released = state.1;
    while state.0 <= after && state.1 == released {
        state = match changed.wait(state) {
            Ok(state) => state,
            Err(_) => return generation(),
        };
    }
    generation()
}

/// Wakes every `wait_for_change` (a package stopping ends its waiter).
pub fn release_waiters() {
    let (lock, changed) = &CHANGES;
    if let Ok(mut state) = lock.lock() {
        state.1 = state.1.wrapping_add(1);
    }
    changed.notify_all();
}

// Default to treating a command as a write: newly added host commands must opt into
// this list when they cannot change data used by database views.
// Packages' commands say so in their manifests (`scheduling.commands`, `keepsGeneration`).
const HOST_READS: &[&str] = &[
    "store_suggest", "store_parse_query", "store_filter_fields", "store_links", "store_link_targets", "store_journal", "store_agent_provenance", "store_history_settings_get", "store_history_stats", "store_page_chunk", "workspace_records", "workspace_record",
    "library_source_info", "library_source_range", "library_save_view_state", "host_priority_table", "store_ui_get", "host_can_suspend", "processing_interaction", "web_search_cancel", "library_prioritize",
];

fn read_only(command: &str) -> bool {
    match crate::priority::package_command(command) {
        Some((_, facts)) => facts.keeps_generation,
        None => HOST_READS.contains(&command),
    }
}
/// Advance after a dispatched write, including failed commands that may have partly changed state.
pub struct CommandGeneration(bool);
impl CommandGeneration {
    pub fn new(command: &str) -> Self {
        Self(!read_only(command))
    }
}
impl Drop for CommandGeneration {
    fn drop(&mut self) {
        if self.0 {
            advance_generation();
        }
    }
}

/// Background work changed sources the user may be looking at.
pub fn library_changed() {
    advance_generation();
    LIBRARY_CHANGED.store(true, Ordering::Relaxed);
}

/// Enqueue an immediate database event. Database apply calls this only after commit.
pub fn database_changed(database_id: &str, revision: i64) {
    database_changed_with(serde_json::json!({"databaseId":database_id, "revision":revision}));
}

/// `database-changed` with what the change did to rows (`rowIds`, `createdRowIds`,
/// `deletedRowIds`, `columns`), as key-databases reports it.
pub fn database_changed_with(payload: serde_json::Value) {
    if let Some(events) = EVENTS.get() {
        let _ = events.send(("database-changed".into(), payload));
    }
}

/// One payload for a burst: the newest revision, and every row and column any of them named.
fn merge(older: &serde_json::Value, mut newer: serde_json::Value) -> serde_json::Value {
    for key in ["rowIds", "createdRowIds", "deletedRowIds", "columns"] {
        let mut all: Vec<serde_json::Value> = older.get(key).and_then(|v| v.as_array()).cloned().unwrap_or_default();
        let had = older.get(key).is_some() || newer.get(key).is_some();
        for v in newer.get(key).and_then(|v| v.as_array()).cloned().unwrap_or_default() {
            if !all.contains(&v) {
                all.push(v);
            }
        }
        if had {
            newer[key] = serde_json::Value::Array(all);
        }
    }
    newer
}

/// Enqueue any event for main (the scheduler's permit requests and reports).
pub fn emit(name: &str, result: serde_json::Value) -> bool {
    EVENTS.get().is_some_and(|events| events.send((name.into(), result)).is_ok())
}

/// The frame of an event (shares the response framing; id 0 is never a request's).
pub fn frame_with_result(name: &str, result: serde_json::Value) -> Vec<u8> {
    let header = serde_json::to_vec(&serde_json::json!({ "id": 0, "ok": true, "event": name, "result": result, "binaryLength": 0 })).unwrap_or_default();
    let mut out = (header.len() as u32).to_le_bytes().to_vec();
    out.extend(header);
    out
}
pub fn frame(name: &str) -> Vec<u8> {
    frame_with_result(name, serde_json::Value::Null)
}

/// At most one `database-changed` per database in this window: the first of a burst goes at
/// once, the last one (its latest revision) when the window ends.
const DATABASE_WINDOW: Duration = Duration::from_millis(150);
const DATABASE_CHANGED: &str = "database-changed";

/// Coalesces `database-changed` per database during bulk work (an import committing batch
/// after batch): leading and trailing, so a single change is still immediate and the last
/// event of a burst, with its payload, always arrives.
#[derive(Default)]
struct Coalesce {
    sent: std::collections::HashMap<String, Instant>,
    waiting: std::collections::HashMap<String, (Instant, serde_json::Value)>,
}
impl Coalesce {
    /// An event to send now, or None while its database's window is open (it waits, newest wins).
    fn offer(&mut self, payload: serde_json::Value, now: Instant) -> Option<serde_json::Value> {
        let id = payload.get("databaseId").and_then(|v| v.as_str()).unwrap_or_default().to_string();
        if let Some((_, waiting)) = self.waiting.get_mut(&id) {
            *waiting = merge(waiting, payload);
            return None;
        }
        match self.sent.get(&id) {
            Some(at) if now.duration_since(*at) < DATABASE_WINDOW => {
                self.waiting.insert(id, (*at + DATABASE_WINDOW, payload));
                None
            }
            _ => {
                self.sent.insert(id, now);
                Some(payload)
            }
        }
    }
    /// Events whose window ended by `now`.
    fn due(&mut self, now: Instant) -> Vec<serde_json::Value> {
        let ids: Vec<String> = self.waiting.iter().filter(|(_, (at, _))| *at <= now).map(|(id, _)| id.clone()).collect();
        let mut out = Vec::new();
        for id in ids {
            if let Some((_, payload)) = self.waiting.remove(&id) {
                self.sent.insert(id, now);
                out.push(payload);
            }
        }
        if self.sent.len() > 256 {
            self.sent.retain(|_, at| now.duration_since(*at) < DATABASE_WINDOW);
        }
        out
    }
    fn next(&self) -> Option<Instant> {
        self.waiting.values().map(|(at, _)| *at).min()
    }
}

/// Starts the event writer; library changes remain throttled and database events are
/// coalesced per database (`Coalesce`).
pub fn start<W: Write + Send + 'static>(out: Arc<Mutex<W>>) {
    let (sender, receiver) = mpsc::channel::<(String, serde_json::Value)>();
    if EVENTS.set(sender).is_err() {
        return;
    }
    std::thread::Builder::new()
        .name("key-host-events".into())
        .spawn(move || {
            let mut deadline = Instant::now() + THROTTLE;
            let mut databases = Coalesce::default();
            let write = |name: &str, result: serde_json::Value| -> bool {
                let Ok(mut out) = out.lock() else { return false };
                out.write_all(&frame_with_result(name, result)).and_then(|()| out.flush()).is_ok()
            };
            loop {
                let wake = databases.next().map_or(deadline, |at| at.min(deadline));
                match receiver.recv_timeout(wake.saturating_duration_since(Instant::now())) {
                    Ok((name, result)) => {
                        let result = if name == DATABASE_CHANGED { databases.offer(result, Instant::now()) } else { Some(result) };
                        if let Some(result) = result {
                            if !write(&name, result) {
                                return;
                            }
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        // The last of each burst still goes out.
                        for result in databases.due(Instant::now() + DATABASE_WINDOW) {
                            write(DATABASE_CHANGED, result);
                        }
                        return;
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                }
                for result in databases.due(Instant::now()) {
                    if !write(DATABASE_CHANGED, result) {
                        return;
                    }
                }
                if Instant::now() >= deadline {
                    if LIBRARY_CHANGED.swap(false, Ordering::Relaxed) {
                        let Ok(mut out) = out.lock() else { return };
                        if out
                            .write_all(&frame("library-changed"))
                            .and_then(|()| out.flush())
                            .is_err()
                        {
                            return;
                        }
                    }
                    deadline = Instant::now() + THROTTLE;
                }
            }
        })
        .ok();
}

#[cfg(test)]
mod tests {
    /// The generation is one counter for the process: tests that read it take turns.
    static GENERATION: std::sync::Mutex<()> = std::sync::Mutex::new(());
    #[test]
    fn packages_say_which_of_their_commands_keep_the_generation() {
        for plugin in crate::backend::plugins::first_party() {
            for command in super::HOST_READS {
                assert!(!plugin.answers(command), "{command} is {}'s: its manifest says keepsGeneration", plugin.id);
            }
        }
        for command in ["store_notes", "store_note", "store_canvas", "store_canvases", "native_render", "native_cancel_render", "db_search_cancel", "db_estimate_cancel", "store_search", "store_find"] {
            assert!(super::read_only(command), "{command}");
        }
        for command in ["store_note_save", "store_canvas_save", "db_run", "review_decide"] {
            assert!(!super::read_only(command), "{command}");
        }
    }
    #[test]
    fn generation_tracks_writes_and_background_changes() {
        let _turn = GENERATION.lock().unwrap_or_else(|e| e.into_inner());
        let before = super::generation();
        drop(super::CommandGeneration::new("store_database_window"));
        drop(super::CommandGeneration::new("store_database_cell_refs"));
        drop(super::CommandGeneration::new("store_database_row_position"));
        drop(super::CommandGeneration::new("store_database_row_ids"));
        drop(super::CommandGeneration::new("store_database_rank_between"));
        drop(super::CommandGeneration::new("store_database_operators"));
        drop(super::CommandGeneration::new("store_database_formula_preview"));
        drop(super::CommandGeneration::new("store_database_rollup_fields"));
        assert_eq!(super::generation(), before);
        drop(super::CommandGeneration::new("store_update"));
        let after_write = super::generation();
        assert!(after_write > before);
        super::library_changed();
        assert!(super::generation() > after_write);
    }
    #[test]
    fn a_burst_of_database_changes_keeps_every_row_it_named() {
        let mut coalesce = super::Coalesce::default();
        let now = std::time::Instant::now();
        assert!(coalesce.offer(serde_json::json!({"databaseId": "d", "revision": 1, "rowIds": ["a"], "columns": ["x"]}), now).is_some());
        assert!(coalesce.offer(serde_json::json!({"databaseId": "d", "revision": 2, "rowIds": ["b"], "columns": ["x"]}), now).is_none());
        assert!(coalesce.offer(serde_json::json!({"databaseId": "d", "revision": 3, "rowIds": ["c"], "createdRowIds": ["c"], "columns": ["y"]}), now).is_none());
        let last = coalesce.due(now + super::DATABASE_WINDOW).remove(0);
        assert_eq!(last, serde_json::json!({"databaseId": "d", "revision": 3, "rowIds": ["b", "c"], "createdRowIds": ["c"], "columns": ["x", "y"]}));
    }
    #[test]
    fn a_waiter_wakes_on_a_change_and_on_a_release() {
        let _turn = GENERATION.lock().unwrap_or_else(|e| e.into_inner());
        let now = super::generation();
        let waiter = std::thread::spawn(move || super::wait_for_change(now));
        super::library_changed();
        assert!(waiter.join().unwrap() > now);
        let now = super::generation();
        let waiter = std::thread::spawn(move || super::wait_for_change(now + 1_000_000));
        std::thread::sleep(std::time::Duration::from_millis(50));
        super::release_waiters();
        assert!(waiter.join().unwrap() < now + 1_000_000);
    }
    #[test]
    fn database_event_is_delivered_without_waiting_for_library_throttle() {
        struct Writer(std::sync::mpsc::Sender<Vec<u8>>);
        impl std::io::Write for Writer {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
                self.0.send(bytes.to_vec()).map_err(std::io::Error::other)?;
                Ok(bytes.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let (sender, receiver) = std::sync::mpsc::channel();
        super::start(std::sync::Arc::new(std::sync::Mutex::new(Writer(sender))));
        super::database_changed("db", 42);
        let frame = receiver
            .recv_timeout(std::time::Duration::from_secs(1))
            .unwrap();
        let header: serde_json::Value = serde_json::from_slice(&frame[4..]).unwrap();
        assert_eq!(header["event"], "database-changed");
        assert_eq!(
            header["result"],
            serde_json::json!({"databaseId":"db", "revision":42})
        );
    }
    #[test]
    fn database_events_are_coalesced_per_database_leading_and_trailing() {
        use super::{Coalesce, DATABASE_WINDOW};
        let change = |id: &str, revision: i64| serde_json::json!({"databaseId": id, "revision": revision});
        let mut c = Coalesce::default();
        let t0 = std::time::Instant::now();
        // The first goes at once; a bulk import's next hundred commits wait as one.
        assert_eq!(c.offer(change("a", 1), t0), Some(change("a", 1)));
        for revision in 2..=100 {
            assert_eq!(c.offer(change("a", revision), t0 + std::time::Duration::from_millis(revision as u64)), None);
        }
        // Another database has its own window.
        assert_eq!(c.offer(change("b", 7), t0 + std::time::Duration::from_millis(5)), Some(change("b", 7)));
        assert!(c.due(t0 + DATABASE_WINDOW / 2).is_empty());
        assert_eq!(c.next(), Some(t0 + DATABASE_WINDOW));
        // When the window ends: one event, the last revision.
        assert_eq!(c.due(t0 + DATABASE_WINDOW), vec![change("a", 100)]);
        assert!(c.due(t0 + DATABASE_WINDOW * 3).is_empty());
        // Quiet for a window: the next change is immediate again.
        assert_eq!(c.offer(change("a", 101), t0 + DATABASE_WINDOW * 3), Some(change("a", 101)));
    }
    #[test]
    fn database_event_frame_carries_id_and_revision() {
        let frame = super::frame_with_result(
            "database-changed",
            serde_json::json!({"databaseId":"db", "revision":42}),
        );
        let length = u32::from_le_bytes(frame[..4].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&frame[4..]).unwrap();
        assert_eq!(length, frame.len() - 4);
        assert_eq!(header["event"], "database-changed");
        assert_eq!(
            header["result"],
            serde_json::json!({"databaseId":"db", "revision":42})
        );
    }
    #[test]
    fn frames_like_a_response() {
        let frame = super::frame("library-changed");
        let length = u32::from_le_bytes(frame[..4].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&frame[4..]).unwrap();
        assert_eq!(length, frame.len() - 4);
        assert_eq!(header["event"], "library-changed");
        assert_eq!(header["id"], 0);
    }
}
