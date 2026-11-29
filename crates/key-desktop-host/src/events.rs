// Events the host sends without being asked: background work (DOI backfill, OpenAlex
// lookups) marks the library changed and, at most once per `THROTTLE`, Electron gets a
// `library-changed` frame (id 0, see rust-bridge.ts) so open views refresh instead of polling.
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const THROTTLE: Duration = Duration::from_millis(1500);
static LIBRARY_CHANGED: AtomicBool = AtomicBool::new(false);
static GENERATION: AtomicU64 = AtomicU64::new(1);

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
        "store_database_open"
            | "store_database_window"
            | "store_database_row"
            | "store_database_resolve"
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

/// The frame of an event (shares the response framing; id 0 is never a request's).
pub fn frame(name: &str) -> Vec<u8> {
    let header = serde_json::to_vec(
        &serde_json::json!({ "id": 0, "ok": true, "event": name, "binaryLength": 0 }),
    )
    .unwrap_or_default();
    let mut out = (header.len() as u32).to_le_bytes().to_vec();
    out.extend(header);
    out
}

/// Starts the thread that sends the throttled events on `out`.
pub fn start<W: Write + Send + 'static>(out: Arc<Mutex<W>>) {
    std::thread::Builder::new()
        .name("key-host-events".into())
        .spawn(move || {
            loop {
                std::thread::sleep(THROTTLE);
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
        assert_eq!(super::generation(), before);
        drop(super::CommandGeneration::new("store_update"));
        let after_write = super::generation();
        assert!(after_write > before);
        super::library_changed();
        assert!(super::generation() > after_write);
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
