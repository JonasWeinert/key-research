//! Workspace history, persisted presentation state and indexing use existing host paths.
use crate::{
    PreparedCall, WorkspaceId,
    desktop::{Definition, spec, typed},
    library::WorkspaceParams,
};
use serde::{Deserialize, Serialize};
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
                "Read the existing workspace journal; limit defaults to 20 (at most 200; with actor, 1000: an agent thread's entries are kept 30 days or the latest 1000). With actor (\"agent:<threadId>\"), only the entries that agent thread made; with sourceId, only the entries that changed that source. Each entry says its actor (null: the person), its stable id, clock (hlc), device and whether it is pinned.",
                false,
                json!({"limit":{"type":["integer","null"],"minimum":0},"actor":{"type":["string","null"]},"sourceId":{"type":["string","null"]}}),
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
