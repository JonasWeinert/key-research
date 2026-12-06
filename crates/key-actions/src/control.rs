//! Workspace history, persisted presentation state and indexing use existing host paths.
use crate::{
    PreparedCall, WorkspaceId,
    desktop::{Definition, spec, typed},
    library::WorkspaceParams,
};
use serde::{Deserialize, Serialize};
use std::num::{NonZeroU32, NonZeroU64};
use serde_json::{Value, json};
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Journal {
    pub workspace_id: WorkspaceId,
    pub limit: Option<usize>,
    #[serde(default)]
    pub actor: Option<String>,
    #[serde(default)]
    pub source_id: Option<String>,
    /// Only entries older than this seq (the previous page's `next`).
    #[serde(default)]
    pub before: Option<i64>,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rollback {
    pub workspace_id: WorkspaceId,
    pub seq: i64,
    #[serde(default)]
    pub source_id: Option<String>,
    #[serde(default)]
    pub force: Option<bool>,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Revert {
    pub workspace_id: WorkspaceId,
    pub seq: i64,
    #[serde(default)]
    pub fields: Option<Vec<String>>,
    #[serde(default)]
    pub force: Option<bool>,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UndoEntry {
    pub workspace_id: WorkspaceId,
    pub seq: i64,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Pin {
    pub workspace_id: WorkspaceId,
    pub seq: i64,
    pub pinned: bool,
}
/// How long the history is kept (key-store `HistorySettings`): `null` keeps forever / has no limit.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsSet {
    pub workspace_id: WorkspaceId,
    #[serde(deserialize_with = "present")]
    pub keep_days: Option<NonZeroU32>,
    #[serde(deserialize_with = "present")]
    pub max_bytes: Option<NonZeroU64>,
    pub compact_after_days: NonZeroU32,
}
/// A nullable field that must still be given: serde would otherwise read a missing one as `null`.
fn present<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    Option::<T>::deserialize(d)
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UndoActor {
    pub workspace_id: WorkspaceId,
    pub actor: String,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Provenance {
    pub workspace_id: WorkspaceId,
    pub id: String,
}
pub fn provenance(p: Provenance) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_agent_provenance", json!({"id":p.id}))
}
pub fn undo_entry(p: UndoEntry) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_undo_entry", json!({"seq":p.seq}))
}
pub fn revert(p: Revert) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_history_revert", json!({"seq":p.seq,"fields":p.fields,"force":p.force.unwrap_or(false)}))
}
pub fn rollback(p: Rollback) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_history_rollback", json!({"seq":p.seq,"sourceId":p.source_id,"force":p.force.unwrap_or(false)}))
}
pub fn pin(p: Pin) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_history_pin", json!({"seq":p.seq,"pinned":p.pinned}))
}
pub fn settings_get(p: WorkspaceParams) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_history_settings_get", json!({}))
}
pub fn settings_set(p: SettingsSet) -> PreparedCall {
    PreparedCall::new(
        p.workspace_id,
        "store_history_settings_set",
        json!({"keepDays":p.keep_days,"maxBytes":p.max_bytes,"compactAfterDays":p.compact_after_days}),
    )
}
pub fn stats(p: WorkspaceParams) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_history_stats", json!({}))
}
pub fn undo_actor(p: UndoActor) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_undo_actor", json!({"actor":p.actor}))
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UiGet {
    pub workspace_id: WorkspaceId,
    pub key: String,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UiSet {
    pub workspace_id: WorkspaceId,
    pub key: String,
    pub value: Value,
}
pub fn undo(p: WorkspaceParams) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_undo", json!({}))
}
pub fn redo(p: WorkspaceParams) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_redo", json!({}))
}
pub fn journal(p: Journal) -> PreparedCall {
    let mut args = json!({});
    if let Some(limit) = p.limit {
        args["limit"] = json!(limit);
    }
    if let Some(actor) = p.actor {
        args["actor"] = json!(actor);
    }
    if let Some(source_id) = p.source_id {
        args["sourceId"] = json!(source_id);
    }
    if let Some(before) = p.before {
        args["before"] = json!(before);
    }
    PreparedCall::new(p.workspace_id, "store_journal", args)
}
pub fn ui_get(p: UiGet) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_ui_get", json!({"key":p.key}))
}
pub fn ui_set(p: UiSet) -> PreparedCall {
    PreparedCall::new(
        p.workspace_id,
        "store_ui_set",
        json!({"key":p.key,"value":p.value}),
    )
}
pub fn status(p: WorkspaceParams) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_status", json!({}))
}
fn settings_schema() -> Value {
    json!({"type":"object","properties":{"keepDays":{"type":["integer","null"]},"maxBytes":{"type":["integer","null"]},"compactAfterDays":{"type":"integer"}},"required":["keepDays","maxBytes","compactAfterDays"]})
}
pub(crate) fn definitions() -> Vec<Definition> {
    let step = json!({"type":"object","properties":{"entry":{"type":["object","null"]},"state":{"type":"object"}},"required":["entry","state"]});
    vec![
        Definition {
            spec: spec(
                "history.undo",
                "Undo library edit",
                "Undo the latest workspace library edit through the existing journal and linked-review synchronization.",
                true,
                json!({}),
                &[],
                step.clone(),
            ),
            command: "store_undo",
            prepare: |p| typed(p, undo),
        },
        Definition {
            spec: spec(
                "history.redo",
                "Redo library edit",
                "Redo the latest undone workspace library edit through the existing journal and linked-review synchronization.",
                true,
                json!({}),
                &[],
                step,
            ),
            command: "store_redo",
            prepare: |p| typed(p, redo),
        },
        Definition {
            spec: spec(
                "history.list",
                "Library edit history",
                "Read the existing workspace journal, newest first; limit defaults to 20 (at most 200 a page; with actor, 1000: an agent thread's entries are kept 30 days or the latest 1000). With actor (\"agent:<threadId>\"), only the entries that agent thread made; with sourceId, only the entries that changed that source; with before, only entries older than that seq. next is the before of the following page (null at the end). Each entry says its actor (null: the person), its stable id, clock (hlc), device, whether it is pinned, and changes: the values it changed ({sourceId or table, field, label, before, after, truncated when shortened}; at most 30, moreChanges counts the rest).",
                false,
                json!({"limit":{"type":["integer","null"],"minimum":0},"actor":{"type":["string","null"]},"sourceId":{"type":["string","null"]},"before":{"type":["integer","null"]}}),
                &[],
                json!({"type":"object"}),
            ),
            command: "store_journal",
            prepare: |p| typed(p, journal),
        },
        Definition {
            spec: spec(
                "history.undoEntry",
                "Undo one library edit",
                "Undo one journal entry out of order (by seq); later edits keep theirs.",
                true,
                json!({"seq":{"type":"integer"}}),
                &["seq"],
                json!({"type":"object","properties":{"entry":{"type":["object","null"]},"state":{"type":"object"}},"required":["entry","state"]}),
            ),
            command: "store_undo_entry",
            prepare: |p| typed(p, undo_entry),
        },
        Definition {
            spec: spec(
                "history.revert",
                "Revert a library edit",
                "Write the reverse of one journal entry (by seq) as a new entry: a live entry's earlier values come back, an undone entry is re-applied. With fields, only those fields. Values changed since the entry come back as conflicts and nothing is written, unless force is true.",
                true,
                json!({"seq":{"type":"integer"},"fields":{"type":["array","null"],"items":{"type":"string"}},"force":{"type":["boolean","null"]}}),
                &["seq"],
                json!({"type":"object","properties":{"entry":{"type":["object","null"]},"conflicts":{"type":"array"},"state":{"type":"object"}},"required":["entry","conflicts","state"]}),
            ),
            command: "store_history_revert",
            prepare: |p| typed(p, revert),
        },
        Definition {
            spec: spec(
                "history.rollback",
                "Roll back library edits",
                "Roll back to one journal entry (by seq): every later entry still in effect is undone as a whole, newest first, in one step that one Undo reverses; with sourceId, only the later entries that changed that source (with all their changes). Values changed since those entries come back as conflicts and nothing is written, unless force is true. undone lists the entries rolled back; outside, those whose changes outside the library stay.",
                true,
                json!({"seq":{"type":"integer"},"sourceId":{"type":["string","null"]},"force":{"type":["boolean","null"]}}),
                &["seq"],
                json!({"type":"object","properties":{"entry":{"type":["object","null"]},"conflicts":{"type":"array"},"undone":{"type":"array"},"outside":{"type":"array"},"state":{"type":"object"}},"required":["entry","conflicts","undone","outside","state"]}),
            ),
            command: "store_history_rollback",
            prepare: |p| typed(p, rollback),
        },
        Definition {
            spec: spec(
                "history.pin",
                "Pin a library edit",
                "Pin one journal entry (by seq) so retention and compaction keep it however old it gets, or unpin it. Returns whether the entry exists.",
                true,
                json!({"seq":{"type":"integer"},"pinned":{"type":"boolean"}}),
                &["seq", "pinned"],
                json!({"type":"boolean"}),
            ),
            command: "store_history_pin",
            prepare: |p| typed(p, pin),
        },
        Definition {
            spec: spec(
                "history.settings.get",
                "History settings",
                "How long the workspace's journal is kept: keepDays (null: forever), maxBytes (null: no limit) and compactAfterDays (one actor's plain edits of a day are combined after that many days). Pinned entries and checkpoints are always kept.",
                false,
                json!({}),
                &[],
                settings_schema(),
            ),
            command: "store_history_settings_get",
            prepare: |p| typed(p, settings_get),
        },
        Definition {
            spec: spec(
                "history.settings.set",
                "Change history settings",
                "Set how long the workspace's journal is kept and apply it at once: entries older than keepDays (null: forever), or past maxBytes (null: no limit), are removed for good; after compactAfterDays one actor's plain edits of a day become one entry. Pinned entries and checkpoints are always kept. Returns the settings.",
                true,
                json!({"keepDays":{"type":["integer","null"],"minimum":1},"maxBytes":{"type":["integer","null"],"minimum":1},"compactAfterDays":{"type":"integer","minimum":1}}),
                &["keepDays", "maxBytes", "compactAfterDays"],
                settings_schema(),
            ),
            command: "store_history_settings_set",
            prepare: |p| typed(p, settings_set),
        },
        Definition {
            spec: spec(
                "history.stats",
                "History size",
                "The workspace journal's size: its entries, how many are pinned, the bytes they take and when the oldest was made (milliseconds, null when empty).",
                false,
                json!({}),
                &[],
                json!({"type":"object","properties":{"entries":{"type":"integer"},"pinned":{"type":"integer"},"bytes":{"type":"integer"},"oldest":{"type":["integer","null"]}},"required":["entries","pinned","bytes","oldest"]}),
            ),
            command: "store_history_stats",
            prepare: |p| typed(p, stats),
        },
        Definition {
            spec: spec(
                "history.undoActor",
                "Undo an agent's library edits",
                "Undo every journal entry an actor (\"agent:<threadId>\") made that is not undone, newest first. Entries with changes outside the library are skipped and listed.",
                true,
                json!({"actor":{"type":"string","pattern":"^agent:[A-Za-z0-9_.:-]{1,122}$"}}),
                &["actor"],
                json!({"type":"object","properties":{"undone":{"type":"array"},"skipped":{"type":"array"},"state":{"type":"object"}},"required":["undone","skipped","state"]}),
            ),
            command: "store_undo_actor",
            prepare: |p| typed(p, undo_actor),
        },
        Definition {
            spec: spec(
                "library.source.provenance",
                "Agent provenance of a source",
                "Which of a source's tags and fields an agent thread set and the person has not touched since: fields and tags map to {actor, seq, at}; changes lists each actor's live journal entries on the source (seqs newest first, for history.undoEntry).",
                false,
                json!({"id":{"type":"string"}}),
                &["id"],
                json!({"type":"object","properties":{"fields":{"type":"object"},"tags":{"type":"object"},"changes":{"type":"array"}},"required":["fields","tags","changes"]}),
            ),
            command: "store_agent_provenance",
            prepare: |p| typed(p, provenance),
        },
        Definition {
            spec: spec(
                "workspace.uiState.get",
                "Read workspace presentation state",
                "Read a named persisted workspace UI value; missing values return null.",
                false,
                json!({"key":{"type":"string"}}),
                &["key"],
                json!({}),
            ),
            command: "store_ui_get",
            prepare: |p| typed(p, ui_get),
        },
        Definition {
            spec: spec(
                "workspace.uiState.set",
                "Save workspace presentation state",
                "Persist an explicit JSON value for a named workspace UI key.",
                true,
                json!({"key":{"type":"string"},"value":{}}),
                &["key", "value"],
                json!({"type":"boolean","const":true}),
            ),
            command: "store_ui_set",
            prepare: |p| {
                if p.get("value").is_none() {
                    return Err("value is required (null is an explicit value)".into());
                }
                typed(p, ui_set)
            },
        },
        Definition {
            spec: spec(
                "library.status.get",
                "Library status",
                "Read the workspace's status for the status bar, Home and Settings: source counts, reference and lookup activity, the older PDFs' backfill, the power policy, every on-device model and, while Search is on, indexing's model, queue and activity.",
                false,
                json!({}),
                &[],
                json!({"type":"object"}),
            ),
            command: "store_status",
            prepare: |p| typed(p, status),
        },
    ]
}
