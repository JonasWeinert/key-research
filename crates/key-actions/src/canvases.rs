//! Canvases: list, read, create, save and delete. Each action names its canvas explicitly and
//! keeps the existing store handlers, which rewrite the links a canvas's cards and connectors
//! make and mend links to a canvas that comes back.
use crate::desktop::{Definition, input, spec};
use serde_json::{Value, json};

input!(List, list, "store_canvases", {});
input!(Get, get, "store_canvas", { id: String, });
input!(Save, save, "store_canvas_save", { id: Option<String>, title: Option<String>, doc: Option<Value>, });
input!(Delete, delete, "store_canvas_delete", { id: String, });
input!(Create, create_input, "store_canvas_save", { title: Option<String>, });

/// The document every new canvas starts from (one place, for the sidebar, Home and ⌘K).
pub fn blank_doc() -> Value {
    json!({"version":1,"nodes":[],"edges":[]})
}
/// A new, empty canvas: the existing save with no id, the given title (or none) and the blank document.
pub fn create(params: Value) -> Result<crate::PreparedCall, String> {
    let mut call = create_input(params)?;
    let title = call
        .args
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    call.args = json!({"id":null,"title":title,"doc":blank_doc()});
    Ok(call)
}

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let nullable_string = json!({"type":["string","null"]});
    let summary = json!({"type":"object","properties":{"id":string,"title":string,"createdAt":{"type":"integer"},"updatedAt":{"type":"integer"}},"required":["id","title","createdAt","updatedAt"]});
    let canvas = json!({"type":"object","properties":{"id":string,"title":string,"doc":{},"createdAt":{"type":"integer"},"updatedAt":{"type":"integer"}},"required":["id","title","doc","createdAt","updatedAt"]});
    let mut nullable_canvas = canvas.clone();
    nullable_canvas["type"] = json!(["object", "null"]);
    vec![
        Definition {
            spec: spec(
                "library.canvas.list",
                "List canvases",
                "List the workspace's canvases, most recently changed first, without their documents.",
                false,
                json!({}),
                &[],
                json!({"type":"array","items":summary}),
            ),
            command: "store_canvases",
            prepare: list,
        },
        Definition {
            spec: spec(
                "library.canvas.get",
                "Read a canvas",
                "Read an explicit canvas with its title and document; null when there is none.",
                false,
                json!({"id":string}),
                &["id"],
                nullable_canvas,
            ),
            command: "store_canvas",
            prepare: get,
        },
        Definition {
            spec: spec(
                "library.canvas.create",
                "Create a canvas",
                "Create an empty canvas (version 1, no cards or connectors) with the given title, or none.",
                true,
                json!({"title":nullable_string}),
                &[],
                canvas.clone(),
            ),
            command: "store_canvas_save",
            prepare: create,
        },
        Definition {
            spec: spec(
                "library.canvas.save",
                "Save a canvas",
                "Create (no id) or replace a canvas. A title or document left out or null keeps what is stored; a saved document rewrites the links its cards and connectors make.",
                true,
                json!({"id":nullable_string,"title":nullable_string,"doc":{"type":["object","null"]}}),
                &[],
                canvas,
            ),
            command: "store_canvas_save",
            prepare: save,
        },
        Definition {
            spec: spec(
                "library.canvas.delete",
                "Delete a canvas",
                "Delete an explicit canvas and the links it makes; links to it are kept to mend if it comes back.",
                true,
                json!({"id":string}),
                &["id"],
                json!({"type":"null"}),
            ),
            command: "store_canvas_delete",
            prepare: delete,
        },
    ]
}
