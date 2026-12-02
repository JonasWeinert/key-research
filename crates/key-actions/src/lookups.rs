//! A source's cached graph. The lookups themselves (`metadata.enrich`, `metadata.metrics.get`)
//! are org.key.metadata's, in its manifest.
use crate::desktop::{Definition, input, spec};
use serde_json::json;

input!(Graph, graph, "store_source_graph", { id: String, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    vec![Definition {
        spec: spec(
            "library.source.graph",
            "Read source graph",
            "Read an explicit source's stored people, topics, references, funding and citation graph, retaining the existing enrichment focus hint.",
            false,
            json!({"id":string}),
            &["id"],
            json!({"type":"object"}),
        ),
        command: "store_source_graph",
        prepare: graph,
    }]
}
