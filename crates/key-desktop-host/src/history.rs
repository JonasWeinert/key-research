// The operations journal (key-store journal.rs): `store_journal` (`history.list`) and
// `store_agent_provenance` (`library.source.provenance`). Undo and redo
// are backend.rs's (a package that keeps its own side of the journal steps it too). Batch edits,
// duplicates, merges, versions and the duplicate count are org.key.library's
// (plugins/org.key.library/crates/key-library-app/src/hygiene.rs).
use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use serde_json::Value as Json;

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Output, String>> {
    match command {
        // `actor`: only the entries that actor made ("agent:<threadId>"); the undo/redo pair stays the workspace's.
        "store_journal" => Some((|| {
            let limit = arg::<Option<usize>>(args, "limit")?.unwrap_or(20);
            if let Some(source) = arg::<Option<String>>(args, "sourceId")? {
                let mut state = library.store.journal_state(0)?;
                state.entries = library.store.source_history(&source, limit.min(key_store::journal::MAX_ENTRIES as usize))?;
                return json_output(state);
            }
            json_output(library.store.journal_state_for(limit, arg::<Option<String>>(args, "actor")?.as_deref())?)
        })()),
        // Agent-made tags and fields of one source, until the person touches them.
        "store_agent_provenance" => Some(arg::<String>(args, "id").and_then(|id| json_output(library.store.agent_provenance(&id)?))),
        _ => None,
    }
}
