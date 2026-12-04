//! The scholarly lookup of one resource: the lookup's cache, single flight and background
//! refresh. Search everywhere (`library.find`) is org.key.search's (its manifest).
use crate::desktop::{Definition, input};
use crate::files::def;
use serde_json::json;

input!(Lookup, lookup, "scholarly_lookup_resource", { resource: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let s = json!({"type":"string"});
    vec![
        def(
            "library.scholarly.lookup",
            "Look up a work's metadata",
            "Look up the scholarly metadata of an explicit resource (a DOI, a DOI link, an ISBN or a title) through the workspace's lookup cache; a stale answer shows at once and refreshes in the background. An ISBN is looked up in Open Library and its answer adds isbn, publisher, place and itemType.",
            false,
            json!({"resource":s}),
            &["resource"],
            json!({"type":"object"}),
            "scholarly_lookup_resource",
            lookup,
        ),
    ]
}
