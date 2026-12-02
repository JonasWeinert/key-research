// Entries (`library.entries.*`: a link, a quote or a page of notes kept as a source, the library's
// entry tools) and, by content hash, a source's labels and properties and setting one property
// value (`library.source.details`, `library.property.setValue`). A source in the workspace store
// answers first; a hash only the older PDF library knows falls back to its records
// (key-library, the kernel's content store, opened over the same workspace folder).
use crate::{Library, arg, out};
use key_store::Source;
use serde_json::{Map, Value as Json, json};

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let store = &library.store;
    let source = |key: &str| -> Option<Source> { arg::<String>(args, key).ok().and_then(|h| store.source_by_hash(&h).ok().flatten()) };
    let result = match command {
        "workspace_save_entry" => (|| {
            out(library.pages()?.save_source_entry(
                arg::<Option<String>>(args, "id")?.as_deref(),
                &arg::<String>(args, "sourceType")?,
                &arg::<String>(args, "title")?,
                arg::<Option<String>>(args, "url")?.as_deref(),
                &arg::<Option<String>>(args, "content")?.unwrap_or_default(),
                &arg::<Option<Json>>(args, "properties")?.unwrap_or(json!({})),
                arg(args, "expectedRevision")?,
                arg::<Option<String>>(args, "projectId")?.as_deref(),
            )?)
        })(),
        "workspace_entries" => (|| {
            out(library.pages()?.source_entries(
                arg::<Option<String>>(args, "projectId")?.as_deref(),
                arg::<Option<String>>(args, "query")?.as_deref(),
                arg::<Option<usize>>(args, "limit")?.unwrap_or(50),
                arg::<Option<usize>>(args, "offset")?.unwrap_or(0),
            )?)
        })(),
        "workspace_entry" => (|| out(library.pages()?.source_entry(&arg::<String>(args, "id")?)?))(),
        "library_metadata_details" => match source("hash") {
            Some(source) => (|| {
                let names: std::collections::HashMap<String, String> = store.collections().unwrap_or_default().into_iter().map(|c| (c.id, c.name)).collect();
                let collections: Vec<String> = source.collections.iter().filter_map(|id| names.get(id).cloned()).collect();
                out(json!({"tags": source.tags, "collections": collections, "properties": source.properties}))
            })(),
            None => (|| out(library.pages()?.metadata_details(&arg::<String>(args, "hash")?)?))(),
        },
        "library_set_property" => match source("hash") {
            Some(source) => (|| {
                let mut properties = Map::new();
                properties.insert(arg::<String>(args, "name")?, arg::<Json>(args, "value")?);
                let mut patch = Map::new();
                patch.insert("properties".into(), Json::Object(properties));
                store.update_source(&source.id, &patch)?;
                out(())
            })(),
            None => (|| out(library.pages()?.set_property(&arg::<String>(args, "hash")?, &arg::<String>(args, "name")?, &arg::<Json>(args, "value")?)?))(),
        },
        _ => return None,
    };
    Some(result)
}
