//! Cached source graphs and explicit metadata lookups keep the existing worker paths.
use crate::desktop::{Definition, input, spec};
use serde_json::{Value, json};

input!(Graph, graph, "store_source_graph", { id: String, });
input!(Enrich, enrich, "store_enrich", { ids: Vec<String>, });
input!(Refresh, refresh_input, "store_refresh", { id: String, force: Option<bool>, });
pub fn refresh(params: Value) -> Result<crate::PreparedCall, String> {
    let mut call = refresh_input(params)?;
    call.args["kind"] = json!("source");
    Ok(call)
}

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    vec![
        Definition {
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
        },
        Definition {
            spec: spec(
                "library.source.enrich",
                "Look up source metadata",
                "Request OpenAlex enrichment for ordered explicit source ids and wake the existing worker; the result counts queued source updates, including repeated ids.",
                true,
                json!({"ids":{"type":"array","items":string}}),
                &["ids"],
                json!({"type":"integer","minimum":0}),
            ),
            command: "store_enrich",
            prepare: enrich,
        },
        Definition {
            spec: spec(
                "library.source.refresh",
                "Refresh cached source metrics",
                "Read an explicit source and its cached metrics, letting the existing worker refresh stale metrics when allowed. force defaults to false; source kind is explicit in this adapter.",
                true,
                json!({"id":string,"force":{"type":["boolean","null"]}}),
                &["id"],
                json!({"type":["object","null"]}),
            ),
            command: "store_refresh",
            prepare: refresh,
        },
    ]
}
