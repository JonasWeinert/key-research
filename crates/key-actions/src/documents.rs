//! The semantic library's documents (LibraryHome): pages, labels, metadata, removal and
//! processing by explicit document hash. Each action keeps its existing host handler: a hash
//! that names a key-store source uses key-store where the handler supports it, others the
//! semantic library.
use crate::desktop::{Definition, input, spec};
use serde_json::{Value, json};

input!(Page, page, "semantic_library_page", {
    filter: Option<Value>, project_id: Option<String>, removed: Option<bool>, sort: Option<String>,
    statuses: Option<Vec<String>>, document_hashes: Option<Vec<String>>, limit: Option<u32>, offset: Option<u32>,
});
input!(Processing, processing, "library_processing_control", { hash: String, action: String, });
input!(Purge, purge, "library_purge", { hash: String, });
input!(Removed, removed, "library_set_removed", { hash: String, removed: bool, });
input!(Labels, labels, "library_set_labels", { hash: String, tags: Vec<String>, collections: Vec<String>, });
input!(Metadata, metadata, "library_update_metadata", { hash: String, title: String, year: Option<i64>, authors: Vec<String>, });
input!(Property, property, "library_set_property", { hash: String, name: String, value: Value, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let strings = json!({"type":"array","items":string});
    let nullable_strings = json!({"type":["array","null"],"items":string});
    let hash = json!({"hash":string});
    let with_hash = |extra: Value| {
        let mut properties = hash.as_object().unwrap().clone();
        properties.extend(extra.as_object().unwrap().clone());
        Value::Object(properties)
    };
    let done = json!({"type":"null"});
    vec![
        Definition {
            spec: spec(
                "library.document.list",
                "List library documents",
                "Read a page of the semantic library's documents with status counts. filter is the existing document filter; projectId, removed, sort, statuses and documentHashes override its fields when given. limit defaults to 100 (1–500), offset to 0; nextOffset is null on the last page.",
                false,
                json!({"filter":{"type":["object","null"]},"projectId":{"type":["string","null"]},"removed":{"type":["boolean","null"]},"sort":{"type":["string","null"]},"statuses":nullable_strings,"documentHashes":nullable_strings,"limit":{"type":["integer","null"],"minimum":0},"offset":{"type":["integer","null"],"minimum":0}}),
                &[],
                json!({"type":"object","properties":{"documents":{"type":"array"},"total":{"type":"integer"},"counts":{"type":"object"},"nextOffset":{"type":["integer","null"]}},"required":["documents","total","counts","nextOffset"]}),
            ),
            command: "semantic_library_page",
            prepare: page,
        },
        Definition {
            spec: spec(
                "library.document.setProcessing",
                "Pause, resume or retry a document",
                "Control processing of the document an explicit hash names: pause, resume, or anything else to retry. A key-store source maps to the indexer's pause, resume or retry for that source.",
                true,
                with_hash(json!({"action":string})),
                &["hash", "action"],
                json!({}),
            ),
            command: "library_processing_control",
            prepare: processing,
        },
        Definition {
            spec: spec(
                "library.document.delete",
                "Delete a document permanently",
                "Permanently delete the removed document an explicit hash names, with its stored analysis.",
                true,
                hash.clone(),
                &["hash"],
                json!({}),
            ),
            command: "library_purge",
            prepare: purge,
        },
        Definition {
            spec: spec(
                "library.document.setRemoved",
                "Remove or restore a document",
                "Move the document an explicit hash names to Removed (true) or back to the library (false).",
                true,
                with_hash(json!({"removed":{"type":"boolean"}})),
                &["hash", "removed"],
                done.clone(),
            ),
            command: "library_set_removed",
            prepare: removed,
        },
        Definition {
            spec: spec(
                "library.document.setLabels",
                "Set a document's tags and collections",
                "Replace the tags and collection names of the document an explicit hash names.",
                true,
                with_hash(json!({"tags":strings.clone(),"collections":strings.clone()})),
                &["hash", "tags", "collections"],
                done.clone(),
            ),
            command: "library_set_labels",
            prepare: labels,
        },
        Definition {
            spec: spec(
                "library.document.update",
                "Edit a document's title, year and authors",
                "Replace the title, year (null clears it) and ordered authors of the document an explicit hash names.",
                true,
                with_hash(
                    json!({"title":string,"year":{"type":["integer","null"]},"authors":strings}),
                ),
                &["hash", "title", "authors"],
                done.clone(),
            ),
            command: "library_update_metadata",
            prepare: metadata,
        },
        Definition {
            spec: spec(
                "library.property.setValue",
                "Set a document property",
                "Set one named workspace property value on the source or document an explicit source id or hash names. A key-store source saves it as a source edit; other values go to the semantic library.",
                true,
                with_hash(json!({"name":string,"value":{}})),
                &["hash", "name", "value"],
                done,
            ),
            command: "library_set_property",
            prepare: property,
        },
    ]
}
