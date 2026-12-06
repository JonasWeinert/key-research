//! Tab bookmarks and saved tab sets (roadmap S7), as the workspace's plugin records.
//!
//! - `bookmarks`: `{id, title, ref, created}` plus the stored `order`. `ref` is a TabRef
//!   (shared/tab-ref.ts), kept as it came: an object with a string `type`.
//! - `sets`: `{id, name, tabs, created, updated}`. `tabs` is the shell's SavedTabs
//!   (`{groups, active, tagGroups?}`), kept as it came.

use key_store::plugin_data::{Declaration, NoUpgrader, PluginId, RecordWrite};
use key_store::{Store, new_id, now_ms};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};

const PLUGIN: &str = "org.key.tabs";
const BOOKMARKS: &str = "bookmarks";
const SETS: &str = "sets";

pub const MAX_BOOKMARKS: usize = 500;
pub const MAX_SETS: usize = 100;
pub const MAX_TEXT_CHARS: usize = 200;
pub const MAX_REF_BYTES: usize = 16 * 1024;
pub const MAX_TABS_BYTES: usize = 512 * 1024;
pub const MAX_GROUPS: usize = 6;

/// A bookmark for one tab.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Bookmark {
    pub id: String,
    pub title: String,
    #[serde(rename = "ref")]
    pub tab: Json,
    pub created: i64,
}

/// A bookmark as stored: with its place in the list.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct StoredBookmark {
    #[serde(flatten)]
    bookmark: Bookmark,
    order: i64,
}

/// A saved set of tabs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TabSet {
    pub id: String,
    pub name: String,
    pub tabs: Json,
    pub created: i64,
    pub updated: i64,
}

/// A set without its tabs, for lists.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetSummary {
    pub id: String,
    pub name: String,
    pub tab_count: usize,
    pub created: i64,
    pub updated: i64,
}

fn plugin() -> PluginId {
    PluginId::new(PLUGIN).expect("the tabs plugin id")
}

/// The manifest's `data` section, declared on first use in a workspace.
pub fn declaration() -> Declaration {
    serde_json::from_value(json!({ "version": 1, "collections": [
        { "name": BOOKMARKS, "scope": "plugin", "schema": { "type": "object" } },
        { "name": SETS, "scope": "plugin", "schema": { "type": "object" } },
    ] }))
    .expect("the tabs data declaration")
}

/// A title or name: trimmed, 1 to 200 characters.
fn text(value: &str, what: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() {
        return Err(format!("A {what} cannot be empty"));
    }
    if value.chars().count() > MAX_TEXT_CHARS {
        return Err(format!("A {what} has at most {MAX_TEXT_CHARS} characters"));
    }
    Ok(value.to_string())
}

/// A TabRef: an object with a non-empty string `type`, at most 16 KiB.
fn check_ref(tab: &Json) -> Result<(), String> {
    if !tab.is_object() || tab["type"].as_str().is_none_or(|t| t.trim().is_empty()) {
        return Err("A bookmark's ref is a tab reference: an object with a type".into());
    }
    if tab.to_string().len() > MAX_REF_BYTES {
        return Err(format!("A bookmark's ref takes at most {} KiB", MAX_REF_BYTES / 1024));
    }
    Ok(())
}

/// Saved tabs: an object with a `groups` array of at most six, at most 512 KiB.
fn check_tabs(tabs: &Json) -> Result<(), String> {
    let groups = tabs.as_object().and_then(|o| o.get("groups")).and_then(Json::as_array).ok_or("A tab set's tabs are an object with a groups list")?;
    if groups.len() > MAX_GROUPS {
        return Err(format!("A tab set has at most {MAX_GROUPS} groups"));
    }
    if tabs.to_string().len() > MAX_TABS_BYTES {
        return Err(format!("A tab set takes at most {} KiB", MAX_TABS_BYTES / 1024));
    }
    Ok(())
}

/// How many tabs saved tabs hold: each group's `tabs`, or the group itself when it is a list.
fn tab_count(tabs: &Json) -> usize {
    tabs["groups"]
        .as_array()
        .map(|groups| groups.iter().map(|g| g.get("tabs").and_then(Json::as_array).or_else(|| g.as_array()).map_or(0, Vec::len)).sum())
        .unwrap_or(0)
}

pub struct Tabs<'a>(pub &'a Store);

impl Tabs<'_> {
    fn ensure(&self) -> Result<(), String> {
        let current = self.0.plugin_data_declaration(&plugin())?;
        if current.as_ref().is_none_or(|(state, d)| state != "active" || *d != declaration()) {
            self.0.declare_plugin_data(&plugin(), &declaration())?;
        }
        Ok(())
    }

    fn records<T: serde::de::DeserializeOwned>(&self, collection: &str) -> Result<Vec<T>, String> {
        self.ensure()?;
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.0.list_plugin_records(&plugin(), collection, None, Some(200), cursor.as_deref(), &NoUpgrader)?;
            out.extend(page.records.into_iter().filter_map(|r| serde_json::from_value::<T>(r.data).ok()));
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        Ok(out)
    }

    fn put<T: Serialize>(&self, collection: &str, records: &[(String, T)]) -> Result<(), String> {
        let writes: Vec<RecordWrite> = records
            .iter()
            .map(|(id, data)| RecordWrite { collection: collection.into(), id: Some(id.clone()), item: None, data: serde_json::to_value(data).unwrap_or_default(), expected_revision: None })
            .collect();
        self.0.put_plugin_records(&plugin(), &writes, false)?;
        Ok(())
    }

    fn delete(&self, collection: &str, id: &str) -> Result<bool, String> {
        self.ensure()?;
        Ok(self.0.delete_plugin_record(&plugin(), collection, id, None, false)?)
    }

    // Bookmarks.

    fn stored_bookmarks(&self) -> Result<Vec<StoredBookmark>, String> {
        let mut all: Vec<StoredBookmark> = self.records(BOOKMARKS)?;
        all.sort_by(|a, b| a.order.cmp(&b.order).then_with(|| a.bookmark.created.cmp(&b.bookmark.created)).then_with(|| a.bookmark.id.cmp(&b.bookmark.id)));
        Ok(all)
    }

    /// The bookmarks in their order.
    pub fn bookmarks(&self) -> Result<Vec<Bookmark>, String> {
        Ok(self.stored_bookmarks()?.into_iter().map(|s| s.bookmark).collect())
    }

    /// Adds a bookmark at the end.
    pub fn add_bookmark(&self, title: &str, tab: Json) -> Result<Bookmark, String> {
        let title = text(title, "bookmark's title")?;
        check_ref(&tab)?;
        let all = self.stored_bookmarks()?;
        if all.len() >= MAX_BOOKMARKS {
            return Err(format!("A workspace keeps at most {MAX_BOOKMARKS} tab bookmarks"));
        }
        let order = all.iter().map(|s| s.order + 1).max().unwrap_or(0);
        let bookmark = Bookmark { id: new_id(), title, tab, created: now_ms() };
        self.put(BOOKMARKS, &[(bookmark.id.clone(), StoredBookmark { bookmark: bookmark.clone(), order })])?;
        Ok(bookmark)
    }

    pub fn rename_bookmark(&self, id: &str, title: &str) -> Result<Bookmark, String> {
        let title = text(title, "bookmark's title")?;
        let mut stored = self.stored_bookmarks()?.into_iter().find(|s| s.bookmark.id == id).ok_or("No such tab bookmark")?;
        stored.bookmark.title = title;
        self.put(BOOKMARKS, &[(stored.bookmark.id.clone(), stored.clone())])?;
        Ok(stored.bookmark)
    }

    pub fn remove_bookmark(&self, id: &str) -> Result<bool, String> {
        self.delete(BOOKMARKS, id)
    }

    /// Puts `ids` first in that order; the rest keep their order after them.
    pub fn reorder_bookmarks(&self, ids: &[String]) -> Result<Vec<Bookmark>, String> {
        let mut all = self.stored_bookmarks()?;
        all.sort_by_key(|s| ids.iter().position(|id| *id == s.bookmark.id).unwrap_or(usize::MAX));
        let mut changed = Vec::new();
        for (i, stored) in all.iter_mut().enumerate() {
            if stored.order != i as i64 {
                stored.order = i as i64;
                changed.push((stored.bookmark.id.clone(), stored.clone()));
            }
        }
        self.put(BOOKMARKS, &changed)?;
        Ok(all.into_iter().map(|s| s.bookmark).collect())
    }

    // Sets.

    /// The sets without their tabs, most recently changed first.
    pub fn sets(&self) -> Result<Vec<SetSummary>, String> {
        let mut all: Vec<TabSet> = self.records(SETS)?;
        all.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.name.cmp(&b.name)));
        Ok(all.into_iter().map(|s| SetSummary { tab_count: tab_count(&s.tabs), id: s.id, name: s.name, created: s.created, updated: s.updated }).collect())
    }

    pub fn set(&self, id: &str) -> Result<TabSet, String> {
        self.ensure()?;
        let record = self.0.plugin_record(&plugin(), SETS, id, &NoUpgrader)?.ok_or("No such tab set")?;
        serde_json::from_value(record.data).map_err(|e| e.to_string())
    }

    /// Saves a new set, or with `id` replaces that set's name and tabs (keeping `created`).
    pub fn save_set(&self, name: &str, tabs: Json, id: Option<&str>) -> Result<TabSet, String> {
        let name = text(name, "tab set's name")?;
        check_tabs(&tabs)?;
        let now = now_ms();
        let set = match id {
            Some(id) => TabSet { name, tabs, updated: now, ..self.set(id)? },
            None => {
                if self.records::<TabSet>(SETS)?.len() >= MAX_SETS {
                    return Err(format!("A workspace keeps at most {MAX_SETS} tab sets"));
                }
                TabSet { id: new_id(), name, tabs, created: now, updated: now }
            }
        };
        self.put(SETS, &[(set.id.clone(), set.clone())])?;
        Ok(set)
    }

    pub fn rename_set(&self, id: &str, name: &str) -> Result<TabSet, String> {
        let name = text(name, "tab set's name")?;
        let set = TabSet { name, updated: now_ms(), ..self.set(id)? };
        self.put(SETS, &[(set.id.clone(), set.clone())])?;
        Ok(set)
    }

    pub fn remove_set(&self, id: &str) -> Result<bool, String> {
        self.delete(SETS, id)
    }
}
