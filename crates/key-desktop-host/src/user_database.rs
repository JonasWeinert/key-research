// Shared batch resolution for user-database windows and explicit resolve requests.
use key_store::{
    ItemRef, LinkEnd, Store,
    databases::{Column, Schema, TableSnapshot},
    find::PageRecord,
};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const SNAPSHOT_BUDGET: usize = 256 * 1024 * 1024;
const SNAPSHOT_IDLE: Duration = Duration::from_secs(5 * 60);
struct CacheEntry {
    snapshot: TableSnapshot,
    last_used: Instant,
    order: u64,
    shown: bool,
}
struct Cache {
    entries: HashMap<String, CacheEntry>,
    budget: usize,
    sequence: u64,
}
impl Cache {
    fn expire(&mut self, now: Instant) {
        self.entries.retain(|_, entry| {
            entry.shown || now.saturating_duration_since(entry.last_used) < SNAPSHOT_IDLE
        });
    }
    fn enforce_budget(&mut self, protected: Option<&str>) {
        let mut total: usize = self
            .entries
            .values()
            .map(|entry| entry.snapshot.estimated_size())
            .sum();
        while total > self.budget {
            let candidate = self
                .entries
                .iter()
                .filter(|(id, entry)| !entry.shown && Some(id.as_str()) != protected)
                .min_by_key(|(_, entry)| entry.order)
                .map(|(id, _)| id.clone());
            let Some(id) = candidate else { break };
            if let Some(entry) = self.entries.remove(&id) {
                total = total.saturating_sub(entry.snapshot.estimated_size());
            }
        }
        if let Some(id) = protected {
            if let Some(entry) = self.entries.get(id) {
                if entry.snapshot.estimated_size() > self.budget {
                    eprintln!(
                        "Key database {id}: snapshot exceeds the {} byte budget",
                        self.budget
                    );
                }
            }
        }
    }
}
/// Serializes the two-file lifecycle operations and owns the host snapshot cache.
pub struct Lifecycle(Arc<Mutex<Cache>>);
impl Default for Lifecycle {
    fn default() -> Self {
        let cache = Arc::new(Mutex::new(Cache {
            entries: HashMap::new(),
            budget: SNAPSHOT_BUDGET,
            sequence: 0,
        }));
        let weak = Arc::downgrade(&cache);
        std::thread::Builder::new()
            .name("database-cache-expiry".into())
            .spawn(move || {
                loop {
                    std::thread::sleep(Duration::from_secs(30));
                    let Some(cache) = weak.upgrade() else { break };
                    if let Ok(mut cache) = cache.lock() {
                        cache.expire(Instant::now());
                    }
                }
            })
            .expect("start database cache expiry");
        Self(cache)
    }
}
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub schema: Schema,
    pub revision: i64,
    pub row_count: usize,
}

fn default_schema() -> Schema {
    Schema {
        columns: vec![Column {
            id: "title".into(),
            name: "Title".into(),
            kind: "title".into(),
            config: serde_json::json!({}),
        }],
        title_column: "title".into(),
        views: vec![
            serde_json::json!({"id":"all","name":"All","layout":"table","filter":null,"sorts":[],"group":null,"columns":[{"id":"title","width":240,"hidden":false,"pinned":false}]}),
        ],
    }
}

impl Lifecycle {
    pub fn sweep(&self, store: &Store, library: &key_library::Library) -> Result<(), String> {
        let mut cache = self
            .0
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        for id in Self::sweep_locked(store, library)? {
            cache.entries.remove(&id);
        }
        Ok(())
    }
    fn sweep_locked(store: &Store, library: &key_library::Library) -> Result<Vec<String>, String> {
        let mut removed = Vec::new();
        for id in store.database_ids()? {
            // workspace_record reads the raw table, unlike records_by_id, which filters trash.
            if library.workspace_record(&id)?.is_none() {
                store.delete_database(&id)?;
                removed.push(id);
            }
        }
        Ok(removed)
    }
    pub fn create(
        &self,
        store: &Store,
        library: &key_library::Library,
        title: &str,
    ) -> Result<key_library::WorkspaceRecord, String> {
        let _guard = self
            .0
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        let record = library.save_record(
            None,
            "database",
            title,
            &serde_json::json!({"table":true}),
            "",
            None,
        )?;
        store.create_database(&record.id, &default_schema())?;
        Ok(record)
    }
    pub fn with_snapshot<T>(
        &self,
        store: &Store,
        library: &key_library::Library,
        id: &str,
        f: impl FnOnce(&mut TableSnapshot) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut cache = self
            .0
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        let now = Instant::now();
        cache.expire(now);
        if !cache.entries.contains_key(id) {
            Self::ensure_schema(store, library, id)?;
            let snapshot = store.database_snapshot_unresolved(id)?;
            cache.entries.insert(
                id.into(),
                CacheEntry {
                    snapshot,
                    last_used: now,
                    order: 0,
                    shown: false,
                },
            );
        }
        cache.sequence = cache.sequence.wrapping_add(1);
        let sequence = cache.sequence;
        let entry = cache.entries.get_mut(id).unwrap();
        entry.order = sequence;
        entry.last_used = now;
        let result = f(&mut entry.snapshot);
        entry.last_used = Instant::now();
        cache.enforce_budget(Some(id));
        result
    }
    pub fn open(
        &self,
        store: &Store,
        library: &key_library::Library,
        id: &str,
    ) -> Result<Opened, String> {
        self.with_snapshot(store, library, id, |snapshot| {
            Ok(Opened {
                schema: snapshot.database.schema.clone(),
                revision: snapshot.database.revision,
                row_count: snapshot.len(),
            })
        })
    }
    fn ensure_schema(
        store: &Store,
        library: &key_library::Library,
        id: &str,
    ) -> Result<(), String> {
        let record = library
            .workspace_record(id)?
            .ok_or("Unknown workspace record")?;
        if record.kind != "database"
            || record.properties.get("table") != Some(&serde_json::json!(true))
        {
            return Err("Not a table database".into());
        }
        if store.database(id)?.is_none() {
            store.create_database(id, &default_schema())?;
        }
        Ok(())
    }
    pub fn row(
        &self,
        store: &Store,
        library: &key_library::Library,
        database_id: &str,
        row_id: &str,
    ) -> Result<Option<key_store::databases::DatabaseRow>, String> {
        let _guard = self
            .0
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        Self::ensure_schema(store, library, database_id)?;
        store.database_row(database_id, row_id)
    }
    pub fn delete(
        &self,
        store: &Store,
        library: &key_library::Library,
        id: &str,
    ) -> Result<bool, String> {
        let mut cache = self
            .0
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        let deleted = library.delete_table_record(id)?;
        for id in Self::sweep_locked(store, library)? {
            cache.entries.remove(&id);
        }
        Ok(deleted)
    }
}

pub fn resolve(
    store: &Store,
    library: &key_library::Library,
    refs: &[ItemRef],
) -> Result<Vec<LinkEnd>, String> {
    let ids: Vec<String> = refs
        .iter()
        .filter(|item| item.kind == "record")
        .map(|item| item.id.clone())
        .collect::<std::collections::HashSet<_>>()
        .into_iter()
        .collect();
    let records = library
        .records_by_id(&ids)?
        .into_iter()
        .map(|record| PageRecord {
            id: record.id,
            kind: record.kind,
            title: record.title,
        })
        .collect::<Vec<_>>();
    store.resolve_item_refs_with_records(refs, &records)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn resolves_store_and_workspace_refs_together() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let record = library
            .save_record(None, "page", "Workspace page", &json!({}), "", None)
            .unwrap();
        let note = store.save_note(None, None, "Store note", "", None).unwrap();
        let refs = vec![
            ItemRef::new("record", &record.id, None),
            ItemRef::new("note", &note.id, None),
            ItemRef::new("record", "missing", None),
        ];
        let ends = resolve(&store, &library, &refs).unwrap();
        assert_eq!(ends.len(), 3);
        assert_eq!(ends[0].title, "Workspace page");
        assert_eq!(ends[0].detail.as_deref(), Some("page"));
        assert!(ends[0].exists);
        assert_eq!(ends[1].title, "Store note");
        assert!(ends[1].exists);
        assert!(!ends[2].exists);
    }

    #[test]
    fn lifecycle_heals_and_sweeps_only_missing_records() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        // Simulate a crash after creating the identity, before creating the schema.
        let marked = library
            .save_record(None, "database", "Table", &json!({"table":true}), "", None)
            .unwrap();
        assert!(store.database(&marked.id).unwrap().is_none());
        let snapshot = lifecycle.open(&store, &library, &marked.id).unwrap();
        assert_eq!(snapshot.schema, default_schema());
        assert_eq!(snapshot.row_count, 0);
        assert_eq!(
            lifecycle
                .open(&store, &library, &marked.id)
                .unwrap()
                .revision,
            1
        );

        // A record of any kind still protects its schema, even if not visible in listings.
        let other = library
            .save_record(None, "page", "Other", &json!({}), "", None)
            .unwrap();
        store.create_database(&other.id, &default_schema()).unwrap();
        store.create_database("orphan", &default_schema()).unwrap();
        lifecycle.sweep(&store, &library).unwrap();
        assert!(store.database("orphan").unwrap().is_none());
        assert!(store.database(&other.id).unwrap().is_some());
        assert!(store.database(&marked.id).unwrap().is_some());

        let legacy = library
            .save_record(None, "database", "Legacy", &json!({}), "", None)
            .unwrap();
        assert!(lifecycle.open(&store, &library, &legacy.id).is_err());
        assert!(!lifecycle.delete(&store, &library, &legacy.id).unwrap());
        assert!(library.workspace_record(&legacy.id).unwrap().is_some());
        assert!(lifecycle.delete(&store, &library, &marked.id).unwrap());
        assert!(library.workspace_record(&marked.id).unwrap().is_none());
        assert!(store.database(&marked.id).unwrap().is_none());
    }

    #[test]
    fn create_row_and_interrupted_delete() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let record = lifecycle.create(&store, &library, "Table").unwrap();
        assert_eq!(record.properties["table"], true);
        let note = store.save_note(None, None, "Subject", "", None).unwrap();
        let subject = ItemRef::new("note", &note.id, None);
        let row = store
            .save_database_row(
                &record.id,
                None,
                "A",
                Some(&subject),
                json!({"title":"Row"}).as_object().unwrap(),
                "Body",
            )
            .unwrap();
        assert_eq!(
            lifecycle
                .row(&store, &library, &record.id, &row.id)
                .unwrap()
                .unwrap()
                .body,
            "Body"
        );
        assert_eq!(
            store.item_links("note", &note.id).unwrap().backlinks.len(),
            1
        );
        // Simulate a crash after the record deletion, before the store deletion.
        assert!(library.delete_table_record(&record.id).unwrap());
        assert!(store.database(&record.id).unwrap().is_some());
        lifecycle.sweep(&store, &library).unwrap();
        assert!(store.database(&record.id).unwrap().is_none());
        assert!(
            store
                .item_links("note", &note.id)
                .unwrap()
                .backlinks
                .is_empty()
        );
    }

    #[test]
    fn snapshot_cache_evicts_and_reloads_the_same_window() {
        use key_store::databases::ViewSpec;
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let first = lifecycle.create(&store, &library, "First").unwrap();
        let second = lifecycle.create(&store, &library, "Second").unwrap();
        let third = lifecycle.create(&store, &library, "Third").unwrap();
        for (record, title) in [(&first, "One"), (&second, "Two"), (&third, "Three")] {
            store
                .save_database_row(
                    &record.id,
                    None,
                    "A",
                    None,
                    json!({"title":title}).as_object().unwrap(),
                    "body",
                )
                .unwrap();
        }
        let window = |id: &str| {
            lifecycle
                .with_snapshot(&store, &library, id, |snapshot| {
                    snapshot.window(&ViewSpec::default(), 0, 10)
                })
                .unwrap()
        };
        let original = serde_json::to_value(window(&first.id)).unwrap();
        window(&second.id);
        window(&third.id);
        {
            let mut cache = lifecycle.0.lock().unwrap();
            let sizes: Vec<_> = cache
                .entries
                .values()
                .map(|entry| entry.snapshot.estimated_size())
                .collect();
            cache.budget = sizes.iter().sum::<usize>() - sizes.iter().min().unwrap() / 2;
            cache.entries.clear();
        }
        window(&first.id);
        window(&second.id);
        window(&third.id);
        {
            let cache = lifecycle.0.lock().unwrap();
            assert!(!cache.entries.contains_key(&first.id));
            assert!(cache.entries.contains_key(&second.id));
            assert!(cache.entries.contains_key(&third.id));
        }
        assert_eq!(serde_json::to_value(window(&first.id)).unwrap(), original);
        let cache = lifecycle.0.lock().unwrap();
        assert!(!cache.entries.contains_key(&second.id));
        assert!(cache.entries.contains_key(&first.id));
        assert!(cache.entries.contains_key(&third.id));
    }

    #[test]
    fn idle_expiry_and_budget_preserve_shown_snapshots() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let lifecycle = Lifecycle::default();
        let shown = lifecycle.create(&store, &library, "Shown").unwrap();
        let hidden = lifecycle.create(&store, &library, "Hidden").unwrap();
        lifecycle.open(&store, &library, &shown.id).unwrap();
        lifecycle.open(&store, &library, &hidden.id).unwrap();
        let mut cache = lifecycle.0.lock().unwrap();
        cache.entries.get_mut(&shown.id).unwrap().shown = true;
        let expiry = Instant::now() + SNAPSHOT_IDLE + Duration::from_secs(1);
        cache.expire(expiry);
        assert!(cache.entries.contains_key(&shown.id));
        assert!(!cache.entries.contains_key(&hidden.id));
        cache.budget = 0;
        cache.enforce_budget(None);
        assert!(cache.entries.contains_key(&shown.id));
    }

    #[test]
    fn sweep_keeps_a_trashed_document_record() {
        let root = tempfile::tempdir().unwrap();
        let store = Store::open(root.path()).unwrap();
        let library = key_library::Library::open(root.path()).unwrap();
        let imports = key_library::Imports::default();
        let bytes = b"test document";
        let upload = imports
            .begin(&library, "Document".into(), bytes.len() as u64)
            .unwrap();
        imports.append(&upload, 0, bytes).unwrap();
        let document = imports.finish(&library, &upload).unwrap();
        let record_id = format!("source:{}", document.hash);
        store
            .create_database(&record_id, &default_schema())
            .unwrap();
        library.set_removed(&document.hash, true).unwrap();
        assert!(
            library
                .records_by_id(std::slice::from_ref(&record_id))
                .unwrap()
                .is_empty()
        );
        Lifecycle::default().sweep(&store, &library).unwrap();
        assert!(store.database(&record_id).unwrap().is_some());
        library.set_removed(&document.hash, false).unwrap();
        assert!(library.records_by_id(&[record_id]).unwrap().len() == 1);
    }
}
