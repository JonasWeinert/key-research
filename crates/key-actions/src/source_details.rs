//! A source's details as the search results and library home show them: its tags, the names
//! of its collections and its properties, read by file content hash.
use crate::desktop::{Definition, input, spec};
use serde_json::json;

input!(Details, details, "library_metadata_details", { hash: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let strings = json!({"type":"array","items":{"type":"string"}});
    vec![Definition {
        spec: spec(
            "library.source.details",
            "Read a source's details",
            "Read the tags, collection names and properties of the source an explicit file content hash names. A hash no source has falls back to the existing legacy-library details.",
            false,
            json!({"hash":{"type":"string"}}),
            &["hash"],
            json!({"type":"object","properties":{"tags":strings,"collections":strings,"properties":{"type":"object"}},"required":["tags","collections","properties"]}),
        ),
        command: "library_metadata_details",
        prepare: details,
    }]
}
