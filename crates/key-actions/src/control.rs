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
#[derive(Debug, Deserialize, Serialize)]
pub enum IndexOperation {
    #[serde(rename = "pause")]
    Pause,
    #[serde(rename = "resume")]
    Resume,
    #[serde(rename = "retry_failed")]
    RetryFailed,
    #[serde(rename = "retry")]
    Retry,
    #[serde(rename = "reindex")]
    Reindex,
}
#[derive(Debug, Deserialize, Serialize)]
pub enum IndexReason {
    #[serde(rename = "visible")]
    Visible,
    #[serde(rename = "selected")]
    Selected,
    #[serde(rename = "opened")]
    Opened,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IndexControl {
    pub workspace_id: WorkspaceId,
    pub action: IndexOperation,
    pub ids: Option<Vec<String>>,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IndexPriority {
    pub workspace_id: WorkspaceId,
    pub ids: Vec<String>,
    pub reason: IndexReason,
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
pub fn index_control(p: IndexControl) -> PreparedCall {
    let mut args = json!({"action":p.action});
    if let Some(ids) = p.ids {
        args["ids"] = json!(ids);
    }
    PreparedCall::new(p.workspace_id, "store_index_control", args)
}
pub fn index_priority(p: IndexPriority) -> PreparedCall {
    PreparedCall::new(
        p.workspace_id,
        "store_index_priority",
        json!({"ids":p.ids,"reason":p.reason}),
    )
}
pub(crate) fn definitions() -> Vec<Definition> {
    let step = json!({"type":"object","properties":{"entry":{"type":["object","null"]},"state":{"type":"object"}},"required":["entry","state"]});
    vec![
        Definition {
            spec: spec(
                "library.history.undo",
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
                "library.history.redo",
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
                "library.history.list",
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
                "library.ui.get",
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
                "library.ui.set",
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
                "library.index.status",
                "Library indexing status",
                "Read the workspace's existing model, queue, reference and source indexing activity.",
                false,
                json!({}),
                &[],
                json!({"type":"object"}),
            ),
            command: "store_status",
            prepare: |p| typed(p, status),
        },
        Definition {
            spec: spec(
                "library.index.control",
                "Control library indexing",
                "Pause, resume, retry failed work or queue explicit sources for retry/reindex using the existing indexer.",
                true,
                json!({"action":{"type":"string","enum":["pause","resume","retry_failed","retry","reindex"]},"ids":{"type":["array","null"],"items":{"type":"string"}}}),
                &["action"],
                json!({"type":["boolean","integer"]}),
            ),
            command: "store_index_control",
            prepare: |p| typed(p, index_control),
        },
        Definition {
            spec: spec(
                "library.index.prioritize",
                "Prioritize sources for indexing",
                "Report explicit visible, selected or opened source ids through the existing indexer.",
                true,
                json!({"ids":{"type":"array","items":{"type":"string"}},"reason":{"type":"string","enum":["visible","selected","opened"]}}),
                &["ids", "reason"],
                json!({"type":"boolean","const":true}),
            ),
            command: "store_index_priority",
            prepare: |p| typed(p, index_priority),
        },
    ]
}
