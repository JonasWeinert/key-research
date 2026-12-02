// The library's typed actions, moved with their commands from key-actions (whose tests these
// were): each is prepared against this package's manifest.
mod common;
use common::{exact, rejected};
use serde_json::json;

#[test]
fn entry_and_move_actions_prepare_exact_existing_commands() {
    exact(&[
        ("library.source.ingest", "source_ingest", json!({"candidate":{"title":"T"},"origin":{"kind":"web"},"target":{"to":"inbox"},"match":"auto","inboxWork":{"id":"w"}})),
        ("library.source.origins", "source_origins", json!({"id":"s"})),
        ("library.source.conflicts", "source_conflicts", json!({"id":"s"})),
        ("library.source.conflictCounts", "source_conflict_counts", json!({"ids":[]})),
        ("library.source.resolveConflicts", "source_conflicts_resolve", json!({"id":"s","apply":{"title":"New"},"dismiss":["year"]})),
        ("library.entries.list", "workspace_entries", json!({"projectId":null,"query":"q","offset":0,"limit":50})),
        ("library.entries.get", "workspace_entry", json!({"id":"e"})),
        ("library.entries.save", "workspace_save_entry", json!({"id":"e","sourceType":"web","title":"T","url":"","content":"","properties":{"a":false},"expectedRevision":2})),
    ]);
}

#[test]
fn entry_and_move_actions_reject_open_inputs() {
    rejected(&[
        ("library.source.ingest", json!({"origin":{}})),
        ("library.source.ingest", json!({"candidate":{},"matching":"auto"})),
        ("library.source.resolveConflicts", json!({"id":"s","apply":[]})),
        ("library.entries.list", json!({"limit":-1})),
        ("library.entries.save", json!({"title":"T"})),
    ]);
}
