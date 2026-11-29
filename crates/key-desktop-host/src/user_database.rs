// Shared batch resolution for user-database windows and explicit resolve requests.
use key_store::{ItemRef, LinkEnd, Store, find::PageRecord};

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
}
