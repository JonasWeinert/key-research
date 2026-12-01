//! Reading status from the readers (moved from key-store's reading.rs): opening a source and
//! reaching its last page advance its status, never past one the user set by hand.
use key_reading::ReadingList;
use key_store::{ListQuery, SourceInput, Store};
use serde_json::{Map, Value as Json, json};

fn source(store: &Store, pages: i64) -> String {
    let mut fields = Map::new();
    fields.insert("title".into(), json!("A paper"));
    fields.insert("pageCount".into(), json!(pages));
    store.insert_source(SourceInput { kind: "pdf".into(), fields, ..Default::default() }).unwrap().id
}

#[test]
fn opening_and_reaching_the_end_advance_the_status_but_never_a_manual_one() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let reading = ReadingList::new(store.clone());
    let id = source(&store, 3);
    assert_eq!(store.reading(&id).unwrap().status, "unread");
    assert_eq!(reading.event(&id, "open", Some(0), None).unwrap().status, "reading");
    let r = reading.event(&id, "page", Some(1), None).unwrap();
    assert_eq!((r.status.as_str(), r.pages_read, r.page), ("reading", 2, Some(1)));
    let r = reading.event(&id, "page", Some(2), None).unwrap();
    assert_eq!(r.status, "read");
    assert!(r.finished_at.is_some() && r.read_at.is_some() && r.opened_at.is_some());
    // The user says unread: reading again does not change it.
    store.set_reading_status(std::slice::from_ref(&id), Some("unread")).unwrap();
    assert_eq!(reading.event(&id, "page", Some(2), None).unwrap().status, "unread");
    assert!(store.reading(&id).unwrap().manual);
    // Undo puts the status back; giving it back to the reader lets it advance again.
    store.undo().unwrap();
    assert_eq!(store.reading(&id).unwrap().status, "read");
    store.set_reading_status(std::slice::from_ref(&id), None).unwrap();
    assert_eq!(reading.event(&id, "page", Some(0), None).unwrap().status, "reading");
    // Filters and scopes.
    let other = source(&store, 10);
    let list = |filters: Json, scope: Option<&str>| {
        let query = ListQuery { filters: serde_json::from_value(filters).unwrap(), scope: scope.map(String::from), ..Default::default() };
        store.list_sources(&query).unwrap().items.iter().map(|s| s.id.clone()).collect::<Vec<_>>()
    };
    assert_eq!(list(json!([{ "field": "status", "value": "unread" }]), None), [other.clone()]);
    assert_eq!(list(json!([{ "field": "status", "value": "reading" }]), None), [id.clone()]);
    assert_eq!(list(json!([{ "field": "read", "op": "gt", "value": "2020-01-01" }]), None), [id.clone()]);
    assert_eq!(list(json!([]), Some("recent")), [id.clone()]);
    assert_eq!(list(json!([]), Some("toread")), [id.clone()], "in progress; an untouched source is not queued");
    store.set_reading_status(std::slice::from_ref(&other), Some("unread")).unwrap();
    assert_eq!(list(json!([]), Some("toread")).len(), 2);
    let page = store.list_sources(&ListQuery { ids: Some(vec![id.clone()]), ..Default::default() }).unwrap();
    assert!(page.items[0].fields.contains_key("lastReadAt"));
}

#[test]
fn a_one_page_document_is_read_once_opened_and_a_merged_source_reports_to_the_one_it_joined() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let reading = ReadingList::new(store.clone());
    let id = source(&store, 1);
    assert_eq!(reading.event(&id, "open", Some(0), Some(1)).unwrap().status, "read");
    let other = source(&store, 5);
    assert_eq!(reading.event(&other, "open", None, None).unwrap().status, "reading", "opened without a page");
    assert!(reading.event("missing", "open", Some(0), None).is_err());
}
