//! Search everywhere (key-store find.rs) and the scholarly lookup of one resource. Both keep
//! the existing handlers: the find's ranking, merging and workspace pages, and the lookup's
//! cache, single flight and background refresh.
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::{Value, json};

input!(Find, find, "store_find", {
    text: Option<String>, kinds: Option<Vec<String>>, titles_only: Option<bool>, limit: Option<u64>,
    filters: Option<Vec<Value>>, item: Option<Value>, show: Option<Vec<String>>, counted: Option<bool>,
    phase: Option<String>,
});
input!(Lookup, lookup, "scholarly_lookup_resource", { resource: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    let opt_s = json!({"type":["string","null"]});
    let opt_b = json!({"type":["boolean","null"]});
    let opt_strings = json!({"type":["array","null"],"items":s});
    let found = json!({"type":"array","items":{"type":"object"}});
    vec![
        def(
            "library.find",
            "Search everywhere",
            "Find notes, sources, highlights, canvases and workspace pages for text: titles and details, passages in the text and by meaning, merged without repeats. kinds narrows what is searched, titlesOnly leaves out the text, filters are the library's filter tokens, item searches one item, show and counted give the search tab's kind counts, and phase \"titles\" answers before the full-text search.",
            false,
            json!({"text":opt_s,"kinds":opt_strings,"titlesOnly":opt_b,"limit":{"type":["integer","null"],"minimum":0},"filters":{"type":["array","null"],"items":{"type":"object"}},"item":{"type":["object","null"]},"show":opt_strings,"counted":opt_b,"phase":opt_s}),
            &[],
            json!({"type":"object","properties":{"titles":found,"text":found,"meaning":found,"pending":{"type":"boolean"},"semantic":{"type":"boolean"},"counts":{"type":"object"},"all":{"type":"integer"}},"required":["titles","text","meaning","pending","semantic"]}),
            "store_find",
            find,
        ),
        def(
            "library.scholarly.lookup",
            "Look up a work's metadata",
            "Look up the scholarly metadata of an explicit resource (a DOI, a DOI link or a title) through the workspace's lookup cache; a stale answer shows at once and refreshes in the background.",
            false,
            json!({"resource":s}),
            &["resource"],
            json!({"type":"object"}),
            "scholarly_lookup_resource",
            lookup,
        ),
    ]
}
