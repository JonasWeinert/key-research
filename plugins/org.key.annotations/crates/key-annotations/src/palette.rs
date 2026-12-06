//! The workspace's highlight palette (roadmap §2.1, F3): the `palette` collection of plugin
//! records. Each entry is `{id, name, meaning, token | hex, shortcut, order}`; annotations store
//! the entry's id as their `color`.
//!
//! - A new workspace starts with Key's entries, whose ids are the colour names the readers
//!   already wrote (so older annotations need no rewrite) and which point at the theme's
//!   `--annotation-<name>` tokens, with the colour each draws as their `hex`.
//! - A colour someone picks is kept exactly as picked (`hex`), with no limit on entries.
//! - A removed entry is kept, marked `deleted`, so its annotations keep their last colour.

use key_store::Store;
use key_store::plugin_data::{Declaration, NoUpgrader, PluginId, RecordWrite};
use serde::{Deserialize, Serialize};
use serde_json::json;

const PLUGIN: &str = "org.key.annotations";
const COLLECTION: &str = "palette";

/// One palette entry.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meaning: Option<String>,
    /// A theme token (`--annotation-orange`): the colour follows the theme's definition.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    /// The colour as picked (`#rrggbb` or `#rrggbbaa`), or the token's colour when it was set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hex: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shortcut: Option<String>,
    pub order: i64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub deleted: bool,
}

/// An entry as `annotation.palette.set` takes it: a new one has no id.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub meaning: Option<String>,
    #[serde(default)]
    pub token: Option<String>,
    #[serde(default)]
    pub hex: Option<String>,
    #[serde(default)]
    pub shortcut: Option<String>,
    #[serde(default)]
    pub order: Option<i64>,
}

/// Key's entries: the readers' colours, with the colour each draws on the page.
pub const DEFAULTS: &[(&str, &str, &str)] = &[
    ("orange", "Orange", "#ffb93c"),
    ("green", "Green", "#5ed281"),
    ("blue", "Blue", "#509eff"),
    ("pink", "Pink", "#f468ac"),
    ("purple", "Purple", "#a46ef4"),
];

pub fn defaults() -> Vec<Entry> {
    DEFAULTS
        .iter()
        .enumerate()
        .map(|(i, (id, name, hex))| Entry {
            id: (*id).into(),
            name: (*name).into(),
            meaning: None,
            token: Some(format!("--annotation-{id}")),
            hex: Some((*hex).into()),
            shortcut: None,
            order: i as i64,
            deleted: false,
        })
        .collect()
}

fn plugin() -> PluginId {
    PluginId::new(PLUGIN).expect("the annotations plugin id")
}

/// The manifest's `data` section, declared on first use in a workspace.
pub fn declaration() -> Declaration {
    serde_json::from_value(json!({ "version": 1, "collections": [{ "name": COLLECTION, "scope": "plugin", "schema": { "type": "object" } }] }))
        .expect("the annotations data declaration")
}

fn valid_hex(hex: &str) -> bool {
    let digits = hex.strip_prefix('#').unwrap_or("");
    matches!(digits.len(), 6 | 8) && digits.bytes().all(|b| b.is_ascii_hexdigit())
}

fn valid_token(token: &str) -> bool {
    token.starts_with("--") && token.len() <= 64 && token[2..].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn clean(text: Option<String>) -> Option<String> {
    text.map(|t| t.trim().to_string()).filter(|t| !t.is_empty())
}

fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-').chars().take(40).collect::<String>();
    if out.is_empty() { "colour".into() } else { out }
}

pub struct Palette<'a>(pub &'a Store);

impl Palette<'_> {
    fn ensure(&self) -> Result<(), String> {
        let current = self.0.plugin_data_declaration(&plugin())?;
        if current.as_ref().is_none_or(|(state, d)| state != "active" || *d != declaration()) {
            self.0.declare_plugin_data(&plugin(), &declaration())?;
        }
        Ok(())
    }

    fn stored(&self) -> Result<Vec<Entry>, String> {
        self.ensure()?;
        let mut out = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let page = self.0.list_plugin_records(&plugin(), COLLECTION, None, Some(200), cursor.as_deref(), &NoUpgrader)?;
            out.extend(page.records.into_iter().filter_map(|r| serde_json::from_value::<Entry>(r.data).ok()));
            match page.cursor {
                Some(next) => cursor = Some(next),
                None => break,
            }
        }
        if out.is_empty() {
            // A new workspace starts with Key's entries.
            let entries = defaults();
            self.save(&entries)?;
            return Ok(entries);
        }
        out.sort_by(|a, b| a.order.cmp(&b.order).then_with(|| a.id.cmp(&b.id)));
        Ok(out)
    }

    fn save(&self, entries: &[Entry]) -> Result<(), String> {
        let writes: Vec<RecordWrite> = entries
            .iter()
            .map(|entry| RecordWrite { collection: COLLECTION.into(), id: Some(entry.id.clone()), item: None, data: serde_json::to_value(entry).unwrap_or_default(), expected_revision: None })
            .collect();
        self.0.put_plugin_records(&plugin(), &writes, false)?;
        Ok(())
    }

    /// The palette in order (removed entries only when asked).
    pub fn list(&self, include_deleted: bool) -> Result<Vec<Entry>, String> {
        Ok(self.stored()?.into_iter().filter(|e| include_deleted || !e.deleted).collect())
    }

    /// Adds entries (no id) and changes existing ones by id; answers the palette.
    pub fn set(&self, inputs: Vec<EntryInput>) -> Result<Vec<Entry>, String> {
        let mut all = self.stored()?;
        let mut changed = Vec::new();
        for input in inputs {
            let token = clean(input.token);
            let hex = clean(input.hex).map(|h| h.to_ascii_lowercase());
            if token.as_deref().is_some_and(|t| !valid_token(t)) {
                return Err("A palette token is a CSS custom property such as --annotation-orange".into());
            }
            if hex.as_deref().is_some_and(|h| !valid_hex(h)) {
                return Err("A palette colour is #rrggbb or #rrggbbaa".into());
            }
            let existing = input.id.as_deref().and_then(|id| all.iter().position(|e| e.id == id));
            let mut entry = match existing {
                Some(index) => all[index].clone(),
                None => {
                    let name = clean(input.name.clone()).ok_or("A new palette entry needs a name")?;
                    if token.is_none() && hex.is_none() {
                        return Err("A new palette entry needs a colour".into());
                    }
                    let base = clean(input.id.clone()).unwrap_or_else(|| slug(&name));
                    let mut id = base.clone();
                    let mut n = 2;
                    while all.iter().any(|e| e.id == id) {
                        id = format!("{base}-{n}");
                        n += 1;
                    }
                    let order = all.iter().map(|e| e.order + 1).max().unwrap_or(0);
                    Entry { id, name, meaning: None, token: None, hex: None, shortcut: None, order, deleted: false }
                }
            };
            if let Some(name) = clean(input.name) {
                entry.name = name;
            }
            if input.meaning.is_some() {
                entry.meaning = clean(input.meaning);
            }
            if input.shortcut.is_some() {
                entry.shortcut = clean(input.shortcut);
            }
            // A picked colour replaces the token: it is kept exactly as picked.
            match (token, hex) {
                (Some(token), hex) => {
                    entry.token = Some(token);
                    if hex.is_some() {
                        entry.hex = hex;
                    }
                }
                (None, Some(hex)) => {
                    entry.token = None;
                    entry.hex = Some(hex);
                }
                (None, None) => {}
            }
            if let Some(order) = input.order {
                entry.order = order;
            }
            entry.deleted = false;
            if entry.shortcut.is_some() {
                for other in all.iter_mut().filter(|e| e.id != entry.id && e.shortcut == entry.shortcut) {
                    other.shortcut = None;
                    changed.push(other.id.clone());
                }
            }
            changed.push(entry.id.clone());
            match existing {
                Some(index) => all[index] = entry,
                None => all.push(entry),
            }
        }
        let save: Vec<Entry> = all.iter().filter(|e| changed.contains(&e.id)).cloned().collect();
        self.save(&save)?;
        self.list(false)
    }

    /// Removes entries; their annotations keep the last colour.
    pub fn remove(&self, ids: &[String]) -> Result<Vec<Entry>, String> {
        let mut all = self.stored()?;
        let mut removed = Vec::new();
        for entry in all.iter_mut().filter(|e| ids.contains(&e.id) && !e.deleted) {
            entry.deleted = true;
            entry.shortcut = None;
            removed.push(entry.clone());
        }
        self.save(&removed)?;
        self.list(false)
    }

    /// Puts `ids` first in that order; the rest keep their order after them.
    pub fn reorder(&self, ids: &[String]) -> Result<Vec<Entry>, String> {
        let mut all = self.stored()?;
        all.sort_by_key(|e| (ids.iter().position(|id| *id == e.id).unwrap_or(usize::MAX), e.order));
        for (i, entry) in all.iter_mut().enumerate() {
            entry.order = i as i64;
        }
        self.save(&all)?;
        self.list(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(v: serde_json::Value) -> EntryInput {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn a_workspace_palette_starts_with_keys_entries_and_keeps_picked_colours_and_removed_ones() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let palette = Palette(&store);
        let first = palette.list(false).unwrap();
        assert_eq!(first, defaults());
        assert_eq!(first[0].token.as_deref(), Some("--annotation-orange"));

        let after = palette.set(vec![input(json!({"name": "Key claim", "hex": "#AbCdEf", "shortcut": "1"})), input(json!({"id": "green", "meaning": "Methods"}))]).unwrap();
        let claim = after.iter().find(|e| e.name == "Key claim").unwrap();
        assert_eq!((claim.id.as_str(), claim.hex.as_deref(), claim.token.as_deref(), claim.order), ("key-claim", Some("#abcdef"), None, 5));
        assert_eq!(after.iter().find(|e| e.id == "green").unwrap().meaning.as_deref(), Some("Methods"));
        // One shortcut, one entry.
        let moved = palette.set(vec![input(json!({"id": "blue", "shortcut": "1"}))]).unwrap();
        assert_eq!(moved.iter().filter(|e| e.shortcut.as_deref() == Some("1")).map(|e| e.id.as_str()).collect::<Vec<_>>(), ["blue"]);
        assert!(palette.set(vec![input(json!({"name": "Bad", "hex": "red"}))]).is_err());
        assert!(palette.set(vec![input(json!({"name": "No colour"}))]).is_err());

        let reordered = palette.reorder(&["key-claim".into(), "purple".into()]).unwrap();
        assert_eq!(reordered.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["key-claim", "purple", "orange", "green", "blue", "pink"]);

        let left = palette.remove(&["pink".into()]).unwrap();
        assert!(!left.iter().any(|e| e.id == "pink"));
        let pink = palette.list(true).unwrap().into_iter().find(|e| e.id == "pink").unwrap();
        assert!(pink.deleted);
        assert_eq!(pink.hex.as_deref(), Some("#f468ac"), "a removed entry keeps its last colour");
        // Adding it back by id brings it back.
        assert!(palette.set(vec![input(json!({"id": "pink"}))]).unwrap().iter().any(|e| e.id == "pink"));
    }
}
