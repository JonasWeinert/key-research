// The operations journal (key-store journal.rs): `store_journal` (`history.list`). Undo and redo
// are backend.rs's (a package that keeps its own side of the journal steps it too). Batch edits,
// duplicates, merges, versions and the duplicate count are org.key.library's
// (plugins/org.key.library/crates/key-library-app/src/hygiene.rs).
use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use serde_json::Value as Json;

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Output, String>> {
    match command {
        "store_journal" => Some((|| json_output(library.store.journal_state(arg::<Option<usize>>(args, "limit")?.unwrap_or(20))?))()),
        _ => None,
    }
}
