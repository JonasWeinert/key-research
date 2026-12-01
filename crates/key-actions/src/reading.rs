//! Related-source targets use the host's existing id resolution. Reading status and its
//! actions (`library.reading.*`) are org.key.reading's manifest's (plugins/org.key.reading).
use crate::{
    desktop::{Definition, input, spec},
    hygiene::operation,
};
use serde_json::json;

input!(Related, related, "store_related", { id: String, });
input!(Link, link, "store_link_related", { a: String, b: String, linked: Option<bool>, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let sources = json!({"type":"array","items":crate::library::source_result()});
    vec![
        Definition {
            spec: spec(
                "library.relation.list",
                "Read related sources",
                "Read an explicit source's manually linked, citing, cited and version sources through the existing store.",
                false,
                json!({"id":string}),
                &["id"],
                json!({"type":"object","properties":{"manual":sources,"cites":sources,"citedBy":sources,"versions":sources},"required":["manual","cites","citedBy","versions"]}),
            ),
            command: "store_related",
            prepare: related,
        },
        Definition {
            spec: spec(
                "library.relation.link",
                "Link related sources",
                "Link two explicit source ids both ways as one journal entry; linked defaults to true, false unlinks them.",
                true,
                json!({"a":string,"b":string,"linked":{"type":["boolean","null"]}}),
                &["a", "b"],
                operation(),
            ),
            command: "store_link_related",
            prepare: link,
        },
    ]
}
