//! Note bodies are opaque strings. The existing save handler indexes and serializes writes.
use crate::{
    PreparedCall, WorkspaceId,
    desktop::{Definition, spec, typed},
    library::SourceGet,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoteList {
    pub workspace_id: WorkspaceId,
    pub source_id: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoteSave {
    pub workspace_id: WorkspaceId,
    pub id: Option<String>,
    pub source_id: Option<String>,
    pub title: Option<String>,
    pub body: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoteMetadata {
    pub workspace_id: WorkspaceId,
    pub id: String,
    pub patch: Map<String, Value>,
}

pub fn list(p: NoteList) -> PreparedCall {
    let mut args = json!({});
    if let Some(id) = p.source_id {
        args["sourceId"] = json!(id);
    }
    PreparedCall::new(p.workspace_id, "store_notes", args)
}
pub fn get(p: SourceGet) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_note", json!({"id":p.id}))
}
pub fn save(p: NoteSave) -> PreparedCall {
    let mut args = json!({"body":p.body});
    if let Some(id) = p.id {
        args["id"] = json!(id);
    }
    if let Some(id) = p.source_id {
        args["sourceId"] = json!(id);
    }
    if let Some(title) = p.title {
        args["title"] = json!(title);
    }
    PreparedCall::new(p.workspace_id, "store_note_save", args)
}
pub fn metadata(p: NoteMetadata) -> PreparedCall {
    PreparedCall::new(
        p.workspace_id,
        "store_note_meta",
        json!({"id":p.id,"patch":p.patch}),
    )
}
pub fn delete(p: SourceGet) -> PreparedCall {
    PreparedCall::new(p.workspace_id, "store_note_delete", json!({"id":p.id}))
}

pub(crate) fn definitions() -> Vec<Definition> {
    let nullable_string = json!({"type":["string","null"]});
    let note = json!({"type":"object","properties":{"id":{"type":"string"},"sourceId":nullable_string,"title":{"type":"string"},"body":{"type":"string"},"createdAt":{"type":"integer"},"updatedAt":{"type":"integer"}},"required":["id","sourceId","title","body","createdAt","updatedAt"]});
    let mut nullable_note = note.clone();
    nullable_note["type"] = json!(["object", "null"]);
    vec![
        Definition {
            spec: spec(
                "library.note.list",
                "List notes",
                "List notes for a source; omitted or null sourceId lists standalone notes.",
                false,
                json!({"sourceId":nullable_string}),
                &[],
                json!({"type":"array","items":note}),
            ),
            command: "store_notes",
            prepare: |p| typed(p, list),
        },
        Definition {
            spec: spec(
                "library.note.get",
                "Get note",
                "Read an existing note by id; null when absent.",
                false,
                json!({"id":{"type":"string"}}),
                &["id"],
                nullable_note,
            ),
            command: "store_note",
            prepare: |p| typed(p, get),
        },
        Definition {
            spec: spec(
                "library.note.save",
                "Save note",
                "Create or update a note through the existing host save and indexing operation; preserve its body exactly.",
                true,
                json!({"id":nullable_string,"sourceId":nullable_string,"title":nullable_string,"body":{"type":"string"}}),
                &["body"],
                note.clone(),
            ),
            command: "store_note_save",
            prepare: |p| typed(p, save),
        },
        Definition {
            spec: spec(
                "library.note.metadata",
                "Update note metadata",
                "Merge fields, properties and appearance through the existing note metadata operation; null removes a key and body text is untouched.",
                true,
                json!({"id":{"type":"string"},"patch":{"type":"object"}}),
                &["id", "patch"],
                note,
            ),
            command: "store_note_meta",
            prepare: |p| typed(p, metadata),
        },
        Definition {
            spec: spec(
                "library.note.delete",
                "Delete note",
                "Delete a note through the existing undoable library operation.",
                true,
                json!({"id":{"type":"string"}}),
                &["id"],
                json!({"type":"null"}),
            ),
            command: "store_note_delete",
            prepare: |p| typed(p, delete),
        },
    ]
}
