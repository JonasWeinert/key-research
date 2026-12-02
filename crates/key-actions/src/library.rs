//! Parameter shapes the library's actions share, and a source's result schema. The library's own
//! actions (library.source.get, .summary.get, .source.selection, .source.trash/delete/tag, the
//! collection actions, link.highlightUses) are the org.key.library package's manifest actions
//! (plugins/org.key.library), with their schemas and handlers.
use crate::desktop::WorkspaceId;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceParams {
    pub workspace_id: WorkspaceId,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceGet {
    pub workspace_id: WorkspaceId,
    pub id: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceSelection {
    pub workspace_id: WorkspaceId,
    pub ids: Vec<String>,
}

pub(crate) fn source_result() -> Value {
    // Source metadata includes open user-defined fields; the envelope has stable identity.
    json!({"type":"object", "properties":{"id":{"type":"string"},"kind":{"type":"string"}}, "required":["id","kind"], "description":"The existing key-store Source, including metadata and user properties"})
}
