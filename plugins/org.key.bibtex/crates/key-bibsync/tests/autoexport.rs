// Automatic exports (moved from key-biblio's roundtrip tests with auto-export itself).
use key_biblio::export::{self, ExportOptions, Scope};
use key_biblio::import::{self, DuplicatePolicy, ImportOptions};
use key_biblio::{Format, parse};
use key_store::Store;
use serde_json::json;

const RIS: &str = include_str!("../../../../org.key.citations/crates/key-biblio/tests/fixtures/sample.ris");

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, store)
}

fn import_all(store: &Store, text: &str, format: Format) -> import::Report {
    let parsed = parse(text, format, &|_, _| {}).unwrap();
    let options = ImportOptions { notes: true, files: true, groups: true, duplicates: DuplicatePolicy::Skip, ..Default::default() };
    import::run(store, parsed, &options, "test", &|_| {}, &|_, _| Ok(())).unwrap()
}

#[test]
fn auto_export_rewrites_only_on_change() {
    let (dir, store) = store();
    import_all(&store, RIS, Format::Ris);
    let path = dir.path().join("library.bib");
    let target = key_bibsync::autoexport::upsert(
        &store,
        key_bibsync::autoexport::Target {
            id: String::new(),
            collection_id: None,
            format: Format::Bibtex,
            path: path.clone(),
            options: ExportOptions::default(),
            last_written: None,
            last_checked: None,
            last_error: None,
            count: None,
        },
    )
    .unwrap();
    assert!(target.last_error.is_none(), "{target:?}");
    let first = std::fs::read_to_string(&path).unwrap();
    assert_eq!(first.matches("\n@").count() + 1, 3);
    let written = target.last_written;
    std::thread::sleep(std::time::Duration::from_millis(5));
    let again = key_bibsync::autoexport::run(&store, None).unwrap();
    assert_eq!(again[0].last_written, written, "unchanged library, unchanged file");
    let id = export::sources(&store, &Scope::default()).unwrap()[0].id.clone();
    let mut patch = serde_json::Map::new();
    patch.insert("volume".into(), json!("99"));
    store.update_source(&id, &patch).unwrap();
    key_bibsync::autoexport::run(&store, None).unwrap();
    let second = std::fs::read_to_string(&path).unwrap();
    assert!(second.contains("volume = {99}"));
    // Only that entry's lines changed.
    let changed = first.lines().zip(second.lines()).filter(|(a, b)| a != b).count();
    assert!(changed <= 2, "{changed} lines changed");
}
