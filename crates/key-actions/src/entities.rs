//! A source's highlights (the reader's annotations, the kernel's: the PDF and web readers and
//! the review read them whatever is on). People, journals, topics and tags as pages, their
//! relation maps and person merges are org.key.library's (plugins/org.key.library).
use crate::desktop::{Definition, input, spec};
use serde_json::json;

input!(Highlights, highlights, "library_annotations", { hash: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    vec![Definition {
        spec: spec(
            "annotation.highlight.list",
            "List a source's highlights",
            "List the highlights and notes on the source an explicit source id or file content hash names, in their stored order. A hash no source has falls back to the existing legacy-library annotations.",
            false,
            json!({"hash":string}),
            &["hash"],
            json!({"type":"array","items":{"type":"object"}}),
        ),
        command: "library_annotations",
        prepare: highlights,
    }]
}
