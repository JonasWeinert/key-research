//! Shared links must reach full host dispatch: it enriches database-row targets and
//! backlinks with workspace metadata beyond the library store's base implementation.
use crate::desktop::{Definition, input, spec};
use serde_json::json;
input!(Get, get, "store_links", { kind: String, id: String, });
input!(Targets, targets, "store_link_targets", { text: Option<String>, kinds: Option<Vec<String>>, limit: Option<usize>, });
input!(HighlightUses, highlight_uses, "store_highlight_uses", { source_id: String, highlight_id: String, });
pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    vec![
        Definition {
            spec: spec(
                "library.links.get",
                "Read item links",
                "Read an explicit item's outgoing links and backlinks through the full host path, including database-row enrichment and existing own-source-note exclusions.",
                false,
                json!({"kind":string,"id":string}),
                &["kind", "id"],
                json!({"type":"object","properties":{"outgoing":{"type":"array","items":{"type":"object"}},"backlinks":{"type":"array","items":{"type":"object"}}},"required":["outgoing","backlinks"]}),
            ),
            command: "store_links",
            prepare: get,
        },
        Definition {
            spec: spec(
                "library.links.targets",
                "Read link targets",
                "Read shared picker targets, including workspace pages and indexed database rows. text defaults to empty, kinds to all and limit to 8; unknown kind strings retain existing filtering semantics.",
                false,
                json!({"text":{"type":["string","null"]},"kinds":{"type":["array","null"],"items":string},"limit":{"type":["integer","null"],"minimum":0}}),
                &[],
                json!({"type":"array","items":{"type":"object"}}),
            ),
            command: "store_link_targets",
            prepare: targets,
        },
        Definition {
            spec: spec(
                "library.links.highlightUses",
                "Read highlight uses",
                "Read notes and canvases using an explicit source highlight through the existing link and quote matching rules, including the source's own notes.",
                false,
                json!({"sourceId":string,"highlightId":string}),
                &["sourceId", "highlightId"],
                json!({"type":"array","items":{"type":"object"}}),
            ),
            command: "store_highlight_uses",
            prepare: highlight_uses,
        },
    ]
}
