// Shared batch resolution for user-database windows and explicit resolve requests.
use key_store::{
    ItemRef, LinkEnd, Store,
    databases::{Column, Schema},
    find::PageRecord,
};
use std::sync::Mutex;

/// Serializes the two-file lifecycle operations within this host.
#[derive(Default)]
pub struct Lifecycle(Mutex<()>);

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
        let _guard = self
            .0
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        Self::sweep_locked(store, library)
    }
    fn sweep_locked(store: &Store, library: &key_library::Library) -> Result<(), String> {
        for id in store.database_ids()? {
            // workspace_record reads the raw table, unlike records_by_id, which filters trash.
            if library.workspace_record(&id)?.is_none() {
                store.delete_database(&id)?;
            }
        }
        Ok(())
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
    pub fn open(
        &self,
        store: &Store,
        library: &key_library::Library,
        id: &str,
    ) -> Result<key_store::databases::TableSnapshot, String> {
        let _guard = self
            .0
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        Self::ensure_schema(store, library, id)?;
        store.database_snapshot_unresolved(id)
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
        let _guard = self
            .0
            .lock()
            .map_err(|_| "Database lifecycle lock poisoned")?;
        let deleted = library.delete_table_record(id)?;
        Self::sweep_locked(store, library)?;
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
        assert_eq!(snapshot.database.schema, default_schema());
        assert_eq!(snapshot.len(), 0);
        assert_eq!(
            lifecycle
                .open(&store, &library, &marked.id)
                .unwrap()
                .database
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
