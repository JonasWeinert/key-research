//! Small, explicit adapters to library_store.rs. Existing commands retain all domain logic.
use crate::desktop::{Definition, PreparedCall, WorkspaceId, spec, typed};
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

pub fn source_get(input: SourceGet) -> PreparedCall {
    PreparedCall::new(input.workspace_id, "store_source", json!({"id":input.id}))
}
pub fn summary(input: WorkspaceParams) -> PreparedCall {
    PreparedCall::new(input.workspace_id, "store_summary", json!({}))
}
pub fn source_selection(input: SourceSelection) -> PreparedCall {
    PreparedCall::new(
        input.workspace_id,
        "store_selection_overview",
        json!({"ids":input.ids}),
    )
}

pub(crate) fn source_result() -> Value {
    // Source metadata includes open user-defined fields; the envelope has stable identity.
    json!({"type":"object", "properties":{"id":{"type":"string"},"kind":{"type":"string"}}, "required":["id","kind"], "description":"The existing key-store Source, including metadata and user properties"})
}
pub(crate) fn definitions() -> Vec<Definition> {
    let mut nullable_source = source_result();
    nullable_source["type"] = json!(["object", "null"]);
    vec![
        Definition {
            spec: spec(
                "library.source.get",
                "Get source",
                "Read a source by id, following merge aliases; null when absent.",
                false,
                json!({"id":{"type":"string"}}),
                &["id"],
                nullable_source,
            ),
            command: "store_source",
            prepare: |p| typed(p, source_get),
        },
        Definition {
            spec: spec(
                "library.summary.get",
                "Library summary",
                "Read the existing source and note counts for one workspace.",
                false,
                json!({}),
                &[],
                json!({"type":"object","properties":{"sources":{"type":"integer"},"notes":{"type":"integer"}},"required":["sources","notes"]}),
            ),
            command: "store_summary",
            prepare: |p| typed(p, summary),
        },
        Definition {
            spec: spec(
                "library.source.selection",
                "Describe source selection",
                "Read counts, shared values and duplicates for explicit source ids.",
                false,
                json!({"ids":{"type":"array","items":{"type":"string"}}}),
                &["ids"],
                json!({"type":"object","description":"The existing key-store SelectionOverview"}),
            ),
            command: "store_selection_overview",
            prepare: |p| typed(p, source_selection),
        },
    ]
}
