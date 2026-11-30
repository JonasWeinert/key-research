// Events the host sends without being asked: background work (DOI backfill, OpenAlex
// lookups) marks the library changed and, at most once per `THROTTLE`, Electron gets a
// `library-changed` frame (id 0, see rust-bridge.ts) so open views refresh instead of polling.
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::time::{Duration, Instant};

const THROTTLE: Duration = Duration::from_millis(1500);
static LIBRARY_CHANGED: AtomicBool = AtomicBool::new(false);
static GENERATION: AtomicU64 = AtomicU64::new(1);
static EVENTS: OnceLock<mpsc::Sender<(String, serde_json::Value)>> = OnceLock::new();

pub fn generation() -> u64 {
    GENERATION.load(Ordering::Acquire)
}
fn advance_generation() {
    GENERATION.fetch_add(1, Ordering::AcqRel);
}

// Default to treating a command as a write: newly added commands must opt into
// this list when they cannot change data used by database views.
fn read_only(command: &str) -> bool {
    matches!(
        command,
        "store_database_cell_refs"
            | "store_item_view"
            | "store_database_add_choices"
            | "store_database_auto_add_rules"
            | "store_database_open"
            | "store_database_window"
            | "store_database_row_position"
            | "store_database_row_ids"
            | "store_database_row"
            | "store_database_resolve"
            | "store_database_residency"
            | "store_database_rank_between"
            | "store_database_operators"
            | "store_database_formula_check"
            | "store_database_formula_preview"
            | "store_database_rollup_fields"
            | "store_source"
            | "store_sources"
            | "store_search"
            | "store_suggest"
            | "store_find"
            | "store_parse_query"
            | "store_filter_fields"
            | "store_facets"
            | "store_tag_index"
            | "store_collections"
            | "store_notes"
            | "store_note"
            | "store_canvas"
            | "store_canvases"
            | "store_links"
            | "store_link_targets"
            | "store_highlight_uses"
            | "store_journal"
            | "store_property_options"
            | "store_page_chunk"
            | "workspace_records"
            | "workspace_record"
            | "library_source_info"
            | "library_source_range"
            | "host_priority_table"
            | "native_render"
            | "native_text"
            | "native_search"
            | "native_open_buffer"
            | "native_close"
            | "native_hibernate"
            | "store_ui_get"
            | "host_can_suspend"
            | "native_cancel_render"
            | "processing_interaction"
            | "web_search_cancel"
            | "db_search_cancel"
            | "db_estimate_cancel"
            | "library_prioritize"
    )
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
    if let Some(events) = EVENTS.get() {
        let _ = events.send((
            "database-changed".into(),
            serde_json::json!({"databaseId":database_id, "revision":revision}),
        ));
    }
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

/// Starts the event writer; library changes remain throttled and database events are immediate.
pub fn start<W: Write + Send + 'static>(out: Arc<Mutex<W>>) {
    let (sender, receiver) = mpsc::channel::<(String, serde_json::Value)>();
    if EVENTS.set(sender).is_err() {
        return;
    }
    std::thread::Builder::new()
        .name("key-host-events".into())
        .spawn(move || {
            let mut deadline = Instant::now() + THROTTLE;
            loop {
                match receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                    Ok((name, result)) => {
                        let Ok(mut out) = out.lock() else { return };
                        if out
                            .write_all(&frame_with_result(&name, result))
                            .and_then(|()| out.flush())
                            .is_err()
                        {
                            return;
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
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
    #[test]
    fn generation_tracks_writes_and_background_changes() {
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
