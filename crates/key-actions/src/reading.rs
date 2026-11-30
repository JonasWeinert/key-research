//! Explicit reading and related-source targets use the host's existing hash/id resolution.
use crate::{
    desktop::{Definition, input, spec},
    hygiene::{operation, strings},
};
use serde::Deserialize;
use serde_json::json;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Unread,
    Reading,
    Read,
}

input!(Get, get, "store_reading", { id: String, });
input!(Event, event, "store_reading_event", { id: String, kind: Option<String>, page: Option<i64>, page_count: Option<i64>, });
input!(SetStatus, set_status, "store_set_reading_status", { ids: Vec<String>, status: Option<Status>, });
input!(Related, related, "store_related", { id: String, });
input!(Link, link, "store_link_related", { a: String, b: String, linked: Option<bool>, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let nullable_integer = json!({"type":["integer","null"]});
    let reading = json!({"type":"object","properties":{"status":{"type":"string","enum":["unread","reading","read"]},"manual":{"type":"boolean"},"openedAt":nullable_integer,"readAt":nullable_integer,"finishedAt":nullable_integer,"page":nullable_integer,"maxPage":nullable_integer,"pagesRead":{"type":"integer"},"pageCount":nullable_integer},"required":["status","manual","openedAt","readAt","finishedAt","page","maxPage","pagesRead","pageCount"]});
    let sources = json!({"type":"array","items":crate::library::source_result()});
    vec![
        Definition {
            spec: spec(
                "library.reading.get",
                "Read source reading state",
                "Read the existing reading state for an explicit source id or reader content hash.",
                false,
                json!({"id":string}),
                &["id"],
                reading.clone(),
            ),
            command: "store_reading",
            prepare: get,
        },
        Definition {
            spec: spec(
                "library.reading.event",
                "Report source reading",
                "Report an explicit reader event through existing automatic/manual status rules. kind defaults to page; open records opening. Pages are zero-based; negative pages are ignored by the store.",
                true,
                json!({"id":string,"kind":{"type":["string","null"]},"page":nullable_integer,"pageCount":nullable_integer}),
                &["id"],
                reading,
            ),
            command: "store_reading_event",
            prepare: event,
        },
        Definition {
            spec: spec(
                "library.reading.set",
                "Set source reading status",
                "Set an explicit status on source ids or content hashes as one existing journal edit; omitted or null status restores automatic reading.",
                true,
                json!({"ids":strings(),"status":{"type":["string","null"],"enum":["unread","reading","read",null]}}),
                &["ids"],
                operation(),
            ),
            command: "store_set_reading_status",
            prepare: set_status,
        },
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
