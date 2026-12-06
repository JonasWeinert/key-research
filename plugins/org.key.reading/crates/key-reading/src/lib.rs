// org.key.reading (docs/architecture/plugin-packages.md): the reading list. Each source is
// unread, being read or read; opening it in a reader moves it to "reading" and reaching its last
// page to "read", but never past a status the user chose by hand (`event`, here). What was
// opened, read and seen is kept beside each source.
//
// The data is the library's shared rows, so it stays in the workspace store behind its reading
// seam (key-store `reading.rs`): `sources.read_state` (filters, sorting, formulas, the Status
// column) and `source_reading` (the To read and Recently read views, "last read" filters and
// sorting, the Inbox putting what it adds on the list). Turned off, this plugin's actions and
// commands are refused, readers stop reporting, and the rows stay as they are, dormant.
//
// Reading lists (`lists`, roadmap L3) are this plugin's own records: named lists of sources,
// each in its own order (`reading.list.*`).
pub mod lists;

use key_plugin::{Host, Instance, Store, arg};
use key_store::plugin_store;
use key_store::reading::{Reading, STATUSES};
use rusqlite::{OptionalExtension, params};
use serde_json::Value as Json;
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.reading",
    manifest: "../../../manifest.json",
    // The renderer's and main's existing command names, so the move changes no behaviour.
    commands: ["store_reading", "store_reading_event", "store_set_reading_status", "reading_list_"],
    start: ReadingList::start,
    actions: {
        "library.reading.get" => "store_reading",
        "library.reading.event" => "store_reading_event",
        "library.reading.set" => "store_set_reading_status",
        "reading.list.list" => "reading_list_list",
        "reading.list.get" => "reading_list_get",
        "reading.list.create" => "reading_list_create",
        "reading.list.rename" => "reading_list_rename",
        "reading.list.add" => "reading_list_add",
        "reading.list.remove" => "reading_list_remove",
        "reading.list.reorder" => "reading_list_reorder",
        "reading.list.delete" => "reading_list_delete",
    },
}

/// The reading list in one workspace host.
pub struct ReadingList {
    store: Store,
}

impl ReadingList {
    pub fn new(store: Store) -> Self {
        Self { store }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone())))
    }

    /// A source by its id or a reader's content hash.
    fn source_id(&self, id: &str) -> Result<String, String> {
        match self.store.source_by_hash(id)? {
            Some(source) => Ok(source.id),
            None => Err("Source not found".into()),
        }
    }

    /// What a reader saw: `open` when a source is opened, `page` as its pages change (0-based,
    /// with the document's page count when the reader knows it). Answers the reading state.
    pub fn event(&self, id: &str, kind: &str, page: Option<i64>, page_count: Option<i64>) -> Result<Reading, String> {
        let id = {
            let db = self.store.writer()?;
            let id = plugin_store::resolve_source(&db, id)?;
            let now = key_store::now_ms();
            let (status, stored_count): (Option<String>, Option<i64>) = db
                .query_row("SELECT read_state, page_count FROM sources WHERE id = ?1", [&id], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()
                .map_err(plugin_store::error)?
                .ok_or("Source not found")?;
            db.execute("INSERT OR IGNORE INTO source_reading(source_id) VALUES (?1)", [&id]).map_err(plugin_store::error)?;
            let (manual, seen): (i64, String) = db
                .query_row("SELECT manual, pages_seen FROM source_reading WHERE source_id = ?1", [&id], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(plugin_store::error)?;
            if kind == "open" {
                db.execute("UPDATE source_reading SET opened_at = ?2 WHERE source_id = ?1", params![id, now]).map_err(plugin_store::error)?;
            }
            let count = page_count.filter(|c| *c > 0).or(stored_count.filter(|c| *c > 0));
            let current = status.clone().filter(|s| STATUSES.contains(&s.as_str())).unwrap_or_else(|| "unread".into());
            let mut next = current.clone();
            if let Some(page) = page.filter(|p| *p >= 0) {
                let seen = pages_add(&seen, page);
                db.execute(
                    "UPDATE source_reading SET read_at = ?2, page = ?3, max_page = max(coalesce(max_page, 0), ?3), pages_seen = ?4 WHERE source_id = ?1",
                    params![id, now, page, seen],
                )
                .map_err(plugin_store::error)?;
                if manual == 0 {
                    // The last page reached: read. A document of one page is read once opened.
                    if count.is_some_and(|c| page + 1 >= c) {
                        if next != "read" {
                            db.execute("UPDATE source_reading SET finished_at = ?2 WHERE source_id = ?1", params![id, now]).map_err(plugin_store::error)?;
                        }
                        next = "read".into();
                    } else if next == "unread" {
                        next = "reading".into();
                    }
                }
            } else if manual == 0 && next == "unread" && kind == "open" {
                next = "reading".into();
            }
            if next != current && manual == 0 {
                db.execute("UPDATE sources SET read_state = ?2 WHERE id = ?1", params![id, next]).map_err(plugin_store::error)?;
            }
            id
        };
        self.store.reading(&id)
    }
}

/// Pages seen, as a run-length string of 0-based pages ("0-4,7").
pub fn pages_add(seen: &str, page: i64) -> String {
    let mut pages: Vec<i64> = seen
        .split(',')
        .filter(|p| !p.is_empty())
        .flat_map(|run| {
            let (a, b) = run.split_once('-').unwrap_or((run, run));
            let (a, b) = (a.parse().unwrap_or(0), b.parse().unwrap_or(0));
            a..=b.min(a + 100_000)
        })
        .collect();
    pages.push(page);
    pages.sort_unstable();
    pages.dedup();
    let mut runs: Vec<(i64, i64)> = Vec::new();
    for p in pages {
        match runs.last_mut() {
            Some((_, end)) if *end + 1 == p => *end = p,
            _ => runs.push((p, p)),
        }
    }
    runs.iter().map(|(a, b)| if a == b { a.to_string() } else { format!("{a}-{b}") }).collect::<Vec<_>>().join(",")
}

fn json_output<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl ReadingList {
    /// The reading lists' commands (`reading.list.*`).
    fn list_command(&self, command: &str, args: &Json) -> Result<Json, String> {
        let lists = lists::Lists { store: &self.store };
        let items = || arg::<Option<Vec<String>>>(args, "items").map(Option::unwrap_or_default);
        match command {
            "reading_list_list" => json_output(serde_json::json!({ "lists": lists.summaries()? })),
            "reading_list_get" => json_output(lists.view(&arg::<String>(args, "id")?)?),
            "reading_list_create" => json_output(lists.create(&arg::<String>(args, "name")?, &items()?)?),
            "reading_list_rename" => json_output(lists.rename(&arg::<String>(args, "id")?, &arg::<String>(args, "name")?)?),
            "reading_list_add" => {
                let (added, list) = lists.add(&arg::<String>(args, "id")?, &items()?)?;
                json_output(serde_json::json!({ "added": added, "list": list }))
            }
            "reading_list_remove" => {
                let (removed, list) = lists.remove(&arg::<String>(args, "id")?, &items()?)?;
                json_output(serde_json::json!({ "removed": removed, "list": list }))
            }
            "reading_list_reorder" => {
                let order = arg::<Option<Vec<String>>>(args, "items")?;
                let preset = arg::<Option<String>>(args, "preset")?;
                json_output(lists.reorder(&arg::<String>(args, "id")?, order.as_deref(), preset.as_deref(), arg(args, "descending")?)?)
            }
            "reading_list_delete" => json_output(serde_json::json!({ "deleted": lists.delete(&arg::<String>(args, "id")?)? })),
            _ => Err(format!("Unknown reading list command {command}")),
        }
    }
}

impl Instance for ReadingList {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(match command {
            // By id, or by a reader's content hash.
            "store_reading" => arg::<String>(args, "id").and_then(|id| json_output(self.store.reading(&self.source_id(&id)?)?)),
            "store_reading_event" => (|| {
                let id = self.source_id(&arg::<String>(args, "id")?)?;
                let kind = arg::<Option<String>>(args, "kind")?.unwrap_or_else(|| "page".into());
                json_output(self.event(&id, &kind, arg(args, "page")?, arg(args, "pageCount")?)?)
            })(),
            "store_set_reading_status" => (|| {
                let ids = arg::<Vec<String>>(args, "ids")?.iter().map(|id| self.source_id(id)).collect::<Result<Vec<_>, _>>()?;
                json_output(self.store.set_reading_status(&ids, arg::<Option<String>>(args, "status")?.as_deref())?)
            })(),
            command if command.starts_with("reading_list_") => self.list_command(command, args),
            _ => return None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_runs() {
        assert_eq!(pages_add("0-2,5", 3), "0-3,5");
        assert_eq!(pages_add("", 0), "0");
        assert_eq!(pages_add("0", 0), "0");
    }
}
