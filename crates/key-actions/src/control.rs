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
                "Read the existing workspace journal; limit defaults to 20.",
                false,
                json!({"limit":{"type":["integer","null"],"minimum":0}}),
                &[],
                json!({"type":"object"}),
            ),
            command: "store_journal",
            prepare: |p| typed(p, journal),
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
