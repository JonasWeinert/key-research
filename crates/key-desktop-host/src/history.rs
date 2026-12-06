// The operations journal (key-store journal.rs): `store_journal` (`history.list`),
// `store_agent_provenance` (`library.source.provenance`), and history v2's pins, settings and
// size (`history.pin`, `history.settings.get/set`, `history.stats`; journal/history.rs). Undo, redo,
// one entry undone or reverted and roll back (`history.rollback`) are backend.rs's (a package that keeps its own side of the journal steps it too). Batch edits,
// duplicates, merges, versions and the duplicate count are org.key.library's
// (plugins/org.key.library/crates/key-library-app/src/hygiene.rs).
use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use serde_json::Value as Json;

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Output, String>> {
    match command {
        // `actor`: only the entries that actor made ("agent:<threadId>"); the undo/redo pair stays the workspace's.
        // `sourceId` (before `actor`): only that source's. `before`: the page after the one whose `next` it is.
        "store_journal" => Some((|| {
            let (actor, source) = (arg::<Option<String>>(args, "actor")?, arg::<Option<String>>(args, "sourceId")?);
            json_output(library.store.history_page(&key_store::journal::HistoryQuery {
                limit: arg::<Option<usize>>(args, "limit")?.unwrap_or(20),
                actor: actor.as_deref(),
                source: source.as_deref(),
                before: arg::<Option<i64>>(args, "before")?,
            })?)
        })()),
        "store_history_pin" => Some((|| json_output(library.store.pin_entry(arg::<i64>(args, "seq")?, arg::<bool>(args, "pinned")?)?))()),
        "store_history_settings_get" => Some((|| json_output(library.store.history_settings()?))()),
        // Applied at once: entries past the new limits go (pinned ones stay).
        "store_history_settings_set" => Some((|| {
            let settings = key_store::journal::HistorySettings {
                keep_days: arg::<Option<u32>>(args, "keepDays")?,
                max_bytes: arg::<Option<u64>>(args, "maxBytes")?,
                compact_after_days: arg::<u32>(args, "compactAfterDays")?,
            };
            json_output(library.store.set_history_settings(&settings)?)
        })()),
        "store_history_stats" => Some((|| json_output(library.store.history_stats()?))()),
        // Agent-made tags and fields of one source, until the person touches them.
        "store_agent_provenance" => Some(arg::<String>(args, "id").and_then(|id| json_output(library.store.agent_provenance(&id)?))),
        _ => None,
    }
}
