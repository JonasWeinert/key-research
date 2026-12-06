//! Reading lists (roadmap L3): named lists of sources, each in its own reading order, kept as
//! plugin records in this plugin's `lists` collection (`{id, name, items[], createdAt}`, items
//! being source ids in order). Every change is one journaled write, so Undo takes it back,
//! deleting a list included. A list's order is the person's (drag, move up/down) or a sort
//! preset applied once: date added, year, citations or author/year/title. Sources in the Trash
//! stay on a list but are not shown; a merged source stands for the one merged into it.
//!
//! Reading status (`sources.read_state`) is not touched here: lists and status are separate.
use key_plugin::Store;
use key_store::plugin_data::{Declaration, NoUpgrader, PluginId, RecordWrite};
use key_store::plugin_store;
use key_store::reading::PAGES_READ_SQL;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use std::collections::{HashMap, HashSet};

pub const PLUGIN: &str = "org.key.reading";
pub const LISTS: &str = "lists";
/// The most sources one list holds.
pub const MAX_ITEMS: usize = 5000;
/// The longest list name, in characters.
pub const MAX_NAME: usize = 200;
/// The sort presets `reading.list.reorder` applies.
pub const PRESETS: &[&str] = &["added", "year", "citations", "metadata"];

pub fn plugin_id() -> PluginId {
    PluginId::new(PLUGIN).expect("the reading plugin id")
}

/// The manifest's `data` section, declared on first use in a workspace.
pub fn declaration() -> Declaration {
    serde_json::from_value(json!({ "version": 1, "collections": [
        { "name": LISTS, "scope": "plugin", "schema": {
            "type": "object",
            "required": ["id", "name", "items"],
            "properties": {
                "id": { "type": "string" },
                "name": { "type": "string" },
                "items": { "type": "array", "items": { "type": "string" } },
                "createdAt": { "type": "integer" }
            }
        } }
    ] }))
    .expect("the reading data declaration")
}

/// A list as stored.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct List {
    pub id: String,
    pub name: String,
    pub items: Vec<String>,
    #[serde(default)]
    pub created_at: i64,
}

/// A list in the list of lists: its name and how many sources it shows.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListSummary {
    pub id: String,
    pub name: String,
    pub count: usize,
}

/// One source on a list, as the list shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub title: String,
    pub creators: Json,
    pub year: Option<i64>,
    pub status: String,
    pub page_count: Option<i64>,
    pub pages_read: i64,
    /// Pages seen over the page count, 0 to 1; none without a page count.
    pub progress: Option<f64>,
    pub citations: Option<i64>,
    pub added_at: i64,
}

/// A list with its sources in order.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListView {
    pub id: String,
    pub name: String,
    pub items: Vec<Entry>,
}

fn clean_name(name: &str) -> Result<String, String> {
    let name: String = name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_NAME).collect();
    if name.is_empty() { Err("A reading list needs a name".into()) } else { Ok(name) }
}

/// Progress from pages seen and the page count.
pub fn progress(pages_read: i64, page_count: Option<i64>) -> Option<f64> {
    page_count.filter(|c| *c > 0).map(|c| (pages_read.max(0) as f64 / c as f64).min(1.0))
}

pub struct Lists<'a> {
    pub store: &'a Store,
}

impl Lists<'_> {
    fn ensure_data(&self) -> Result<(), String> {
        let current = self.store.plugin_data_declaration(&plugin_id())?;
        if current.as_ref().is_none_or(|(state, d)| state != "active" || *d != declaration()) {
            self.store.declare_plugin_data(&plugin_id(), &declaration())?;
        }
        Ok(())
    }

    fn all(&self) -> Result<Vec<List>, String> {
        self.ensure_data()?;
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.store.list_plugin_records(&plugin_id(), LISTS, None, Some(500), cursor.as_deref(), &NoUpgrader)?;
            for record in page.records {
                if let Ok(list) = serde_json::from_value::<List>(record.data) {
                    out.push(list);
                }
            }
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        out.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.id.cmp(&b.id)));
        Ok(out)
    }

    pub fn find(&self, id: &str) -> Result<List, String> {
        self.ensure_data()?;
        let record = self.store.plugin_record(&plugin_id(), LISTS, id, &NoUpgrader)?.ok_or("Reading list not found")?;
        serde_json::from_value(record.data).map_err(|e| e.to_string())
    }

    fn put(&self, list: &List) -> Result<(), String> {
        if list.items.len() > MAX_ITEMS {
            return Err(format!("A reading list holds at most {MAX_ITEMS} sources"));
        }
        let data = serde_json::to_value(list).map_err(|e| e.to_string())?;
        self.store.put_plugin_records(&plugin_id(), &[RecordWrite { collection: LISTS.into(), id: Some(list.id.clone()), item: None, data, expected_revision: None }], true)?;
        Ok(())
    }

    /// The sources these ids stand for (merged ones followed), in the library, not in the Trash.
    fn live(&self, ids: &[String]) -> Result<Vec<String>, String> {
        let db = self.store.reader()?;
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for id in ids {
            let Ok(id) = plugin_store::resolve_source(&db, id) else { continue };
            let live: Option<i64> = db.query_row("SELECT 1 FROM sources WHERE id = ?1 AND trashed_at IS NULL", [&id], |r| r.get(0)).optional().map_err(plugin_store::error)?;
            if live.is_some() && seen.insert(id.clone()) {
                out.push(id);
            }
        }
        Ok(out)
    }

    fn entries(&self, ids: &[String]) -> Result<Vec<Entry>, String> {
        let ids = self.live(ids)?;
        let db = self.store.reader()?;
        let sql = format!(
            "SELECT s.id, coalesce(s.title, ''), s.creators, s.year, coalesce(nullif(s.read_state, ''), 'unread'), s.page_count, {PAGES_READ_SQL}, s.cited_by_count, s.added_at FROM sources s WHERE s.id = ?1"
        );
        let mut statement = db.prepare_cached(&sql).map_err(plugin_store::error)?;
        let mut out = Vec::with_capacity(ids.len());
        for id in &ids {
            let entry = statement
                .query_row([id], |r| {
                    let page_count: Option<i64> = r.get::<_, Option<f64>>(5)?.map(|p| p as i64);
                    let pages_read: i64 = r.get::<_, Option<i64>>(6)?.unwrap_or(0);
                    Ok(Entry {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        creators: serde_json::from_str(&r.get::<_, Option<String>>(2)?.unwrap_or_default()).unwrap_or(json!([])),
                        year: r.get::<_, Option<f64>>(3)?.map(|y| y as i64),
                        status: r.get(4)?,
                        page_count,
                        pages_read,
                        progress: progress(pages_read, page_count),
                        citations: r.get::<_, Option<f64>>(7)?.map(|c| c as i64),
                        added_at: r.get(8)?,
                    })
                })
                .optional()
                .map_err(plugin_store::error)?;
            out.extend(entry);
        }
        Ok(out)
    }

    /// Every list, oldest first, with how many sources each shows.
    pub fn summaries(&self) -> Result<Vec<ListSummary>, String> {
        self.all()?.into_iter().map(|l| Ok(ListSummary { count: self.live(&l.items)?.len(), id: l.id, name: l.name })).collect()
    }

    pub fn view(&self, id: &str) -> Result<ListView, String> {
        let list = self.find(id)?;
        Ok(ListView { items: self.entries(&list.items)?, id: list.id, name: list.name })
    }

    pub fn create(&self, name: &str, items: &[String]) -> Result<ListView, String> {
        self.ensure_data()?;
        let id = format!("list-{:x}-{:x}", key_store::now_ms(), std::process::id() as u64 ^ rand_bits());
        let list = List { id: id.clone(), name: clean_name(name)?, items: self.live(items)?, created_at: key_store::now_ms() };
        self.put(&list)?;
        self.view(&id)
    }

    pub fn rename(&self, id: &str, name: &str) -> Result<ListView, String> {
        let mut list = self.find(id)?;
        list.name = clean_name(name)?;
        self.put(&list)?;
        self.view(id)
    }

    /// Adds sources at the end (those already on the list stay where they are). Answers how
    /// many were added.
    pub fn add(&self, id: &str, items: &[String]) -> Result<(usize, ListView), String> {
        let mut list = self.find(id)?;
        let have: HashSet<String> = list.items.iter().cloned().collect();
        let new: Vec<String> = self.live(items)?.into_iter().filter(|i| !have.contains(i)).collect();
        let added = new.len();
        if added > 0 {
            list.items.extend(new);
            self.put(&list)?;
        }
        Ok((added, self.view(id)?))
    }

    pub fn remove(&self, id: &str, items: &[String]) -> Result<(usize, ListView), String> {
        let mut list = self.find(id)?;
        let db = self.store.reader()?;
        let gone: HashSet<String> = items.iter().flat_map(|i| [i.clone(), plugin_store::resolve_source(&db, i).unwrap_or_default()]).collect();
        drop(db);
        let before = list.items.len();
        list.items.retain(|i| !gone.contains(i));
        let removed = before - list.items.len();
        if removed > 0 {
            self.put(&list)?;
        }
        Ok((removed, self.view(id)?))
    }

    /// A new order: `items` the list's sources in the order wanted (any left out keep their
    /// places after them, so a list shown without its trashed sources keeps those), or a preset.
    pub fn reorder(&self, id: &str, items: Option<&[String]>, preset: Option<&str>, descending: Option<bool>) -> Result<ListView, String> {
        let mut list = self.find(id)?;
        let next = match (items, preset) {
            (Some(order), None) => {
                let on: HashSet<&String> = list.items.iter().collect();
                let mut seen = HashSet::new();
                let mut next: Vec<String> = order.iter().filter(|i| on.contains(i) && seen.insert((*i).clone())).cloned().collect();
                next.extend(list.items.iter().filter(|i| !seen.contains(*i)).cloned());
                next
            }
            (None, Some(preset)) => self.sorted(&list.items, preset, descending)?,
            _ => return Err("Give either the new order or a sort preset".into()),
        };
        if next != list.items {
            list.items = next;
            self.put(&list)?;
        }
        self.view(id)
    }

    /// The items sorted by a preset (stable, so ties keep the list's order). Defaults: date
    /// added and year newest first, citations most first, metadata (author, year, title) A to Z.
    pub fn sorted(&self, items: &[String], preset: &str, descending: Option<bool>) -> Result<Vec<String>, String> {
        if !PRESETS.contains(&preset) {
            return Err(format!("Unknown sort “{preset}”: use added, year, citations or metadata"));
        }
        let descending = descending.unwrap_or(preset != "metadata");
        let db = self.store.reader()?;
        let mut keys: HashMap<String, (Option<f64>, String)> = HashMap::new();
        let mut statement = db
            .prepare_cached(
                "SELECT s.added_at, s.year, s.cited_by_count, lower(coalesce(json_extract(s.creators, '$[0].family'), json_extract(s.creators, '$[0].name'), json_extract(s.creators, '$[0].literal'), '')), lower(coalesce(s.title, '')) FROM sources s WHERE s.id = ?1",
            )
            .map_err(plugin_store::error)?;
        for id in items {
            let row = statement
                .query_row(params![id], |r| {
                    Ok((r.get::<_, Option<f64>>(0)?, r.get::<_, Option<f64>>(1)?, r.get::<_, Option<f64>>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?))
                })
                .optional()
                .map_err(plugin_store::error)?;
            let Some((added, year, citations, author, title)) = row else { continue };
            let key = match preset {
                "added" => (added, String::new()),
                "year" => (year, String::new()),
                "citations" => (citations, String::new()),
                // Author, then year, then title: the order of a reference list.
                _ => (None, format!("{author}\u{1f}{:06}\u{1f}{title}", year.map_or(999_999, |y| y as i64))),
            };
            keys.insert(id.clone(), key);
        }
        let mut out = items.to_vec();
        out.sort_by(|a, b| {
            let (ka, kb) = (keys.get(a), keys.get(b));
            // Unknown values go last whichever the direction.
            match (ka, kb) {
                (None, None) => std::cmp::Ordering::Equal,
                (None, _) => std::cmp::Ordering::Greater,
                (_, None) => std::cmp::Ordering::Less,
                (Some((na, ta)), Some((nb, tb))) => {
                    let order = if preset == "metadata" {
                        let empty = |t: &String| t.starts_with('\u{1f}');
                        match (empty(ta), empty(tb)) {
                            (true, false) => return std::cmp::Ordering::Greater,
                            (false, true) => return std::cmp::Ordering::Less,
                            _ => ta.cmp(tb),
                        }
                    } else {
                        match (na, nb) {
                            (None, None) => std::cmp::Ordering::Equal,
                            (None, _) => return std::cmp::Ordering::Greater,
                            (_, None) => return std::cmp::Ordering::Less,
                            (Some(x), Some(y)) => x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal),
                        }
                    };
                    if descending { order.reverse() } else { order }
                }
            }
        });
        Ok(out)
    }

    /// Deletes a list as one journaled write: Undo brings it back.
    pub fn delete(&self, id: &str) -> Result<bool, String> {
        self.ensure_data()?;
        Ok(self.store.delete_plugin_record(&plugin_id(), LISTS, id, None, true)?)
    }
}

/// A few bits that differ between two lists made in the same millisecond.
fn rand_bits() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.subsec_nanos() as u64).unwrap_or(0);
    (NEXT.fetch_add(1, Ordering::Relaxed) << 32) ^ nanos
}
