// Import and sync against a small library built the way FORMAT.md describes one: the
// tables Key reads in `Name.Data/sdb/sdb.eni`, and a file under `Name.Data/PDF`.
use super::*;
use key_store::{Source, Store};
use rusqlite::{Connection, params};
use serde_json::json;

const SCHEMA: &str = "
CREATE TABLE refs(id INTEGER PRIMARY KEY, trash_state INTEGER NOT NULL DEFAULT 0, text_styles TEXT NOT NULL DEFAULT '',
  reference_type INTEGER NOT NULL DEFAULT 0, author TEXT NOT NULL DEFAULT '', year TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
  pages TEXT NOT NULL DEFAULT '', secondary_title TEXT NOT NULL DEFAULT '', volume TEXT NOT NULL DEFAULT '', number TEXT NOT NULL DEFAULT '',
  secondary_author TEXT NOT NULL DEFAULT '', place_published TEXT NOT NULL DEFAULT '', publisher TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '', date TEXT NOT NULL DEFAULT '', abstract TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', isbn TEXT NOT NULL DEFAULT '', custom_2 TEXT NOT NULL DEFAULT '',
  accession_number TEXT NOT NULL DEFAULT '', call_number TEXT NOT NULL DEFAULT '', electronic_resource_number TEXT NOT NULL DEFAULT '',
  database_provider TEXT NOT NULL DEFAULT '', research_notes TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT '',
  read_status TEXT NOT NULL DEFAULT '', rating TEXT NOT NULL DEFAULT '', record_properties BLOB,
  added_to_library INTEGER NOT NULL DEFAULT 0, record_last_updated INTEGER NOT NULL DEFAULT 0, reserved3 TEXT NOT NULL DEFAULT '');
CREATE TABLE file_res(refs_id INTEGER NOT NULL, file_path TEXT NOT NULL, file_type INTEGER NOT NULL, file_pos INTEGER NOT NULL);
CREATE TABLE groups(group_id INTEGER PRIMARY KEY, spec BLOB, members BLOB);
CREATE TABLE misc(code INTEGER NOT NULL, subcode INTEGER NOT NULL, value BLOB);
CREATE TABLE tag_groups(group_id INTEGER PRIMARY KEY, spec BLOB);
CREATE VIRTUAL TABLE tag_members USING fts5(tag_ids);
INSERT INTO refs(id, reference_type, author, year, date, title, secondary_title, volume, number, pages, keywords, abstract, isbn,
    electronic_resource_number, accession_number, database_provider, custom_2, call_number, notes, research_notes, added_to_library) VALUES
  (1, 0, 'Palma, Marco' || char(13) || 'World Health Organization,', '2022', 'Mar 1', 'Health versus income', 'Social Science & Medicine',
    '296', '3', '114-120', 'covid' || char(13) || 'income', 'Health and income trade off.', '0277-9536', 'https://doi.org/10.1016/j.socscimed.2022.114',
    '35000001', 'NLM', 'PMC9000001', 'HB 71', 'Check the appendix.' || char(13) || 'Second line.', 'Cite in chapter two.', 1700000000);
INSERT INTO refs(id, reference_type, author, year, title, publisher, place_published, isbn, added_to_library) VALUES
  (2, 1, 'Rossi, Anna', '2019', 'A Book', 'Key Press', 'Zurich', '978-3-16-148410-0', 1700000100),
  (3, 10, 'Weber, Max', '2020', 'A Report', 'Institute of Things', '', '', 1700000200);
INSERT INTO refs(id, trash_state, title, added_to_library) VALUES (4, 1, 'Thrown away in EndNote', 1700000300);
INSERT INTO file_res VALUES (1, '0123456789/supplement.docx', 1, 0), (1, 'internal-pdf://0123456789/paper.pdf', 1, 1);
INSERT INTO tag_groups VALUES (10, CAST('<?xml version=\"1.0\" encoding=\"UTF-8\"?><group version=\"1\"><ids><id>TAG-A</id><name>To read</name></ids><rules><rule>TYPE;10</rule><rule>COLOR;de3131</rule></rules></group>' AS BLOB));
INSERT INTO tag_members(rowid, tag_ids) VALUES (2, ' a ');
";

fn group_spec(id: &str, name: &str) -> Vec<u8> {
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?><group version=\"1\"><ids><id>{id}</id><name>{name}</name></ids><times><created format=\"UTC\">1700000000</created></times></group>").into_bytes()
}

fn members(ids: &[u32]) -> Vec<u8> {
    let mut blob = vec![0, 0, 0, 2];
    blob.extend((ids.len() as u32).to_le_bytes());
    blob.extend(ids.iter().flat_map(|id| id.to_le_bytes()));
    blob
}

struct EndNote {
    dir: tempfile::TempDir,
    db: Connection,
}

impl EndNote {
    /// "Thesis.enl" with two groups ("Chapter" in the set "Writing", and "Loose") and a PDF.
    fn new() -> EndNote {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("Thesis.Data/sdb")).unwrap();
        std::fs::create_dir_all(dir.path().join("Thesis.Data/PDF/0123456789")).unwrap();
        // The .enl of older versions is not SQLite; Key reads sdb.eni either way.
        std::fs::write(dir.path().join("Thesis.enl"), b"not a database").unwrap();
        std::fs::write(dir.path().join("Thesis.Data/PDF/0123456789/paper.pdf"), b"%PDF-1.4").unwrap();
        std::fs::write(dir.path().join("Thesis.Data/PDF/0123456789/supplement.docx"), b"PK").unwrap();
        let db = Connection::open(dir.path().join("Thesis.Data/sdb/sdb.eni")).unwrap();
        db.execute_batch(SCHEMA).unwrap();
        let endnote = EndNote { dir, db };
        endnote.group(1, "GROUP-CHAPTER", "Chapter", &[1, 2]);
        endnote.group(2, "GROUP-LOOSE", "Loose", &[3]);
        let set = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><groupset version=\"1\"><ids><id>SET-WRITING</id><name>Writing</name></ids><members><member>GROUP-CHAPTER</member></members></groupset>";
        endnote.db.execute("INSERT INTO misc VALUES (17, 1, ?1)", params![set.as_bytes()]).unwrap();
        endnote
    }
    fn path(&self) -> PathBuf {
        self.dir.path().join("Thesis.enl")
    }
    fn sql(&self, sql: &str) {
        self.db.execute_batch(sql).unwrap();
    }
    fn group(&self, id: i64, uuid: &str, name: &str, ids: &[u32]) {
        self.db.execute("INSERT OR REPLACE INTO groups VALUES (?1, ?2, ?3)", params![id, group_spec(uuid, name), members(ids)]).unwrap();
    }
}

fn workspace() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, store)
}

/// The source that came from record `number`.
fn source(store: &Store, number: i64) -> Source {
    let index = store.origin_index(ORIGIN).unwrap();
    let (_, (id, _)) = index.iter().find(|(key, _)| key.ends_with(&format!(":{number}"))).unwrap_or_else(|| panic!("record {number} is not in Key"));
    store.source(id).unwrap().unwrap()
}

fn sync(store: &Store, endnote: &EndNote) -> ImportReport {
    run(store, &endnote.path(), &ImportOptions::default(), Mode::Sync, &|_| {}).unwrap()
}

#[test]
fn imports_records_files_groups_and_notes() {
    let endnote = EndNote::new();
    let (_dir, store) = workspace();
    let seen = preview(&endnote.path()).unwrap();
    assert_eq!((seen.name.as_str(), seen.references, seen.files), ("Thesis", 3, 1));
    let counts: Vec<(&str, Option<&str>, usize)> = seen.groups.iter().map(|g| (g.name.as_str(), g.parent.as_deref(), g.references)).collect();
    assert_eq!(counts, [("Writing", None, 2), ("Chapter", Some("SET-WRITING"), 2), ("Loose", None, 1)]);

    let report = import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    assert_eq!((report.added, report.updated, report.trashed), (3, 0, 0));
    assert_eq!((report.collections, report.notes, report.linked_files, report.missing_files), (3, 2, 1, 0));

    let article = source(&store, 1);
    assert_eq!(article.kind, "pdf");
    assert_eq!(article.origin.as_deref(), Some("endnote"));
    assert_eq!(article.fields["itemType"], "article");
    assert_eq!(article.fields["title"], "Health versus income");
    assert_eq!(article.fields["year"], 2022);
    assert_eq!(article.fields["date"], "Mar 1 2022");
    assert_eq!(article.fields["containerTitle"], "Social Science & Medicine");
    assert_eq!((&article.fields["volume"], &article.fields["issue"], &article.fields["pages"]), (&json!("296"), &json!("3"), &json!("114-120")));
    assert_eq!(article.fields["doi"], "10.1016/j.socscimed.2022.114");
    assert_eq!(article.fields["issn"], "0277-9536");
    assert_eq!((&article.fields["pmid"], &article.fields["pmcid"]), (&json!("35000001"), &json!("PMC9000001")));
    assert_eq!(article.properties["Call number"], "HB 71");
    assert_eq!(article.tags, ["covid", "income"]);
    assert_eq!(article.added_at, 1_700_000_000_000);
    let names: Vec<(Option<&str>, Option<&str>, Option<&str>)> = article.creators.iter().map(|c| (c.family.as_deref(), c.given.as_deref(), c.literal.as_deref())).collect();
    assert_eq!(names, [(Some("Palma"), Some("Marco"), None), (None, None, Some("World Health Organization"))]);
    // The PDF is linked where EndNote keeps it, ahead of the other attached file.
    let linked = PathBuf::from(article.fields["filePath"].as_str().unwrap());
    assert_eq!(linked, endnote.dir.path().join("Thesis.Data/PDF/0123456789/paper.pdf"));
    assert_eq!(article.fields["mime"], "application/pdf");

    let mut notes: Vec<(String, String)> = store.notes(&article.id).unwrap().into_iter().map(|n| (n.title, n.body)).collect();
    notes.sort();
    assert_eq!(notes, [("Notes".to_string(), "Check the appendix.\n\nSecond line.".to_string()), ("Research notes".to_string(), "Cite in chapter two.".to_string())]);

    let book = source(&store, 2);
    assert_eq!((&book.fields["itemType"], &book.fields["isbn"], &book.fields["place"]), (&json!("book"), &json!("978-3-16-148410-0"), &json!("Zurich")));
    assert_eq!(book.tags, ["To read"]);
    let report_source = source(&store, 3);
    assert_eq!((&report_source.fields["itemType"], &report_source.fields["institution"]), (&json!("report"), &json!("Institute of Things")));
    assert!(store.origin_index(ORIGIN).unwrap().keys().all(|key| !key.ends_with(":4")), "a record in EndNote's trash stays there");

    // Groups became collections, the group set their parent.
    let collections = store.collections().unwrap();
    let named = |name: &str| collections.iter().find(|c| c.name == name).unwrap();
    assert_eq!(named("Chapter").parent_id.as_deref(), Some(named("Writing").id.as_str()));
    assert_eq!(named("Loose").parent_id, None);
    assert_eq!(article.collections, [named("Chapter").id.clone()]);
    assert_eq!(report_source.collections, [named("Loose").id.clone()]);

    let again = import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    assert_eq!((again.added, again.updated, again.unchanged, again.notes, again.collections), (0, 0, 3, 0, 0));
}

#[test]
fn a_later_import_keeps_edits_made_in_key() {
    let endnote = EndNote::new();
    let (_dir, store) = workspace();
    import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    let article = source(&store, 1);
    store.update_source(&article.id, json!({"title": "Health vs. income", "tags": ["covid", "income", "mine"]}).as_object().unwrap()).unwrap();
    let note = store.notes(&article.id).unwrap().into_iter().find(|n| n.title == "Notes").unwrap();
    store.save_note(Some(&note.id), Some(&article.id), "Notes", "My own remark.", note.origin_key.as_deref()).unwrap();

    // EndNote changes the same title and note, another field and a keyword.
    endnote.sql("UPDATE refs SET title = 'Health or income', volume = '297', keywords = 'covid' || char(13) || 'wealth', notes = 'See the appendix.' WHERE id = 1");
    let report = import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    assert_eq!((report.updated, report.added, report.trashed), (1, 0, 0));
    let article = source(&store, 1);
    assert_eq!(article.fields["title"], "Health vs. income", "Key's edit stays");
    assert_eq!(article.fields["volume"], "297", "EndNote's own change arrives");
    assert_eq!(article.tags, ["covid", "mine", "wealth"], "keywords merge as a set");
    let what: Vec<&str> = report.conflicts.iter().map(|c| c.what.as_str()).collect();
    assert_eq!(what, ["title", "note"], "{:?}", report.conflicts);
    let mut notes: Vec<(String, String)> = store.notes(&article.id).unwrap().into_iter().map(|n| (n.title, n.body)).collect();
    notes.sort();
    assert_eq!(notes[0], ("Notes".to_string(), "My own remark.".to_string()));
    assert_eq!(notes[1], ("Notes (EndNote version)".to_string(), "See the appendix.".to_string()));

    // The same state again raises nothing new.
    let quiet = import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    assert_eq!((quiet.updated, quiet.conflict_count), (0, 0), "{:?}", quiet.conflicts);
}

#[test]
fn a_sync_follows_changes_made_in_endnote() {
    let endnote = EndNote::new();
    let (_dir, store) = workspace();
    import(&store, &endnote.path(), &ImportOptions::default()).unwrap();

    endnote.sql(
        "UPDATE refs SET title = 'A Better Book', research_notes = 'Read the preface.' WHERE id = 2;
         UPDATE refs SET research_notes = '' WHERE id = 1;
         INSERT INTO refs(id, title, year, added_to_library) VALUES (5, 'Brand new', '2024', 1700000400);",
    );
    endnote.group(1, "GROUP-CHAPTER", "Chapter one", &[1]);
    endnote.group(2, "GROUP-LOOSE", "Loose", &[3, 2, 5]);
    endnote.group(3, "GROUP-NEW", "Fresh", &[5]);
    let report = sync(&store, &endnote);
    assert_eq!((report.added, report.updated, report.trashed), (1, 1, 0));
    assert_eq!((report.collections, report.notes, report.notes_deleted), (1, 1, 1));

    let collections = store.collections().unwrap();
    let named = |name: &str| collections.iter().find(|c| c.name == name).unwrap_or_else(|| panic!("no collection {name}")).id.clone();
    let book = source(&store, 2);
    assert_eq!(book.fields["title"], "A Better Book");
    assert_eq!(book.collections, [named("Loose")], "moved from one group to another");
    assert_eq!(store.notes(&book.id).unwrap()[0].body, "Read the preface.");
    let mut filed = source(&store, 5).collections;
    filed.sort();
    let mut expected = vec![named("Loose"), named("Fresh")];
    expected.sort();
    assert_eq!(filed, expected);
    assert_eq!(store.notes(&source(&store, 1).id).unwrap().len(), 1, "the emptied note field took its unedited note along");

    // A group deleted in EndNote goes once nothing added in Key is in it.
    endnote.sql("DELETE FROM groups WHERE group_id = 3");
    let report = sync(&store, &endnote);
    assert_eq!(report.collections_deleted, 1);
    assert!(store.collections().unwrap().iter().all(|c| c.name != "Fresh"));
}

#[test]
fn records_deleted_in_endnote_go_to_keys_trash() {
    let endnote = EndNote::new();
    let (_dir, store) = workspace();
    import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    let (book, report_source) = (source(&store, 2), source(&store, 3));

    endnote.sql("UPDATE refs SET trash_state = 1 WHERE id = 2; DELETE FROM refs WHERE id = 3;");
    // An import never trashes.
    let report = import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    assert_eq!(report.trashed, 0);
    assert!(store.source(&book.id).unwrap().unwrap().trashed_at.is_none());

    let report = sync(&store, &endnote);
    assert_eq!(report.trashed, 2);
    assert!(store.source(&book.id).unwrap().unwrap().trashed_at.is_some());
    assert!(store.source(&report_source.id).unwrap().unwrap().trashed_at.is_some());
    assert!(source(&store, 1).trashed_at.is_none());
    assert_eq!(sync(&store, &endnote).trashed, 0);

    // Taken back out of EndNote's trash, it comes back in Key.
    endnote.sql("UPDATE refs SET trash_state = 0 WHERE id = 2");
    let report = sync(&store, &endnote);
    assert_eq!(report.restored, 1);
    assert!(store.source(&book.id).unwrap().unwrap().trashed_at.is_none());

    // Trashed in Key by the user: a sync leaves it there.
    let article = source(&store, 1);
    store.trash(std::slice::from_ref(&article.id), true).unwrap();
    endnote.sql("UPDATE refs SET volume = '300' WHERE id = 1");
    sync(&store, &endnote);
    assert!(store.source(&article.id).unwrap().unwrap().trashed_at.is_some());

    // A library that suddenly reads as empty trashes nothing.
    endnote.sql("DELETE FROM refs");
    let report = sync(&store, &endnote);
    assert_eq!(report.trashed, 0);
    assert_eq!(report.conflicts[0].what, "library");
    assert!(store.source(&book.id).unwrap().unwrap().trashed_at.is_none());
}

#[test]
fn chosen_groups_limit_what_comes_across() {
    let endnote = EndNote::new();
    let (_dir, store) = workspace();
    let options = ImportOptions { groups: Some(vec!["SET-WRITING".into()]), attachments: false, notes: false, ..Default::default() };
    let report = import(&store, &endnote.path(), &options).unwrap();
    assert_eq!((report.added, report.skipped, report.collections, report.notes, report.linked_files), (2, 1, 2, 0, 0));
    let article = source(&store, 1);
    assert_eq!(article.kind, "reference");
    assert!(article.fields.get("filePath").is_none());
    let names: Vec<String> = store.collections().unwrap().into_iter().map(|c| c.name).collect();
    assert!(names.contains(&"Writing".to_string()) && names.contains(&"Chapter".to_string()) && !names.contains(&"Loose".to_string()));
}

#[test]
fn a_timer_sync_runs_only_when_the_library_changed() {
    let endnote = EndNote::new();
    let (_dir, store) = workspace();
    assert!(!status(&store).unwrap().configured);
    assert!(!super::sync(&store, false, 0, &|_| {}).unwrap().ran, "nothing is followed yet");

    import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    let after_import = status(&store).unwrap();
    assert!(after_import.configured && !after_import.enabled, "an import alone does not turn sync on");
    assert_eq!(after_import.name.as_deref(), Some("Thesis"));
    assert!(!super::sync(&store, true, 0, &|_| {}).unwrap().ran);

    let on = configure(&store, Configure { enabled: Some(true), ..Default::default() }).unwrap();
    assert!(on.enabled && on.report.is_some_and(|r| r.added == 3));
    assert!(!super::sync(&store, false, 0, &|_| {}).unwrap().ran, "unchanged since the import");

    endnote.sql("DELETE FROM refs WHERE id = 3");
    // The file has to hold still for the settle time first.
    assert!(!super::sync(&store, false, 3_600_000, &|_| {}).unwrap().ran);
    let outcome = super::sync(&store, false, 0, &|_| {}).unwrap();
    assert!(outcome.ran);
    assert_eq!(outcome.report.unwrap().trashed, 1);
    assert!(status(&store).unwrap().checked_at.is_some());

    // The library's disk is away: Key stays as it is and says why.
    let away = endnote.dir.path().join("Away.Data");
    std::fs::rename(endnote.dir.path().join("Thesis.Data"), &away).unwrap();
    let outcome = super::sync(&store, true, 0, &|_| {}).unwrap();
    assert!(!outcome.ran && outcome.message.is_some());
    assert!(status(&store).unwrap().message.is_some());
    assert!(source(&store, 1).trashed_at.is_none());
    std::fs::rename(&away, endnote.dir.path().join("Thesis.Data")).unwrap();
    assert!(super::sync(&store, true, 0, &|_| {}).unwrap().ran);
    assert!(status(&store).unwrap().message.is_none());

    let off = configure(&store, Configure { remove: true, ..Default::default() }).unwrap();
    assert!(!off.configured && !off.enabled);
    assert!(!super::sync(&store, true, 0, &|_| {}).unwrap().ran);
    assert!(source(&store, 1).trashed_at.is_none(), "what came from EndNote stays");
}

#[test]
fn another_library_at_the_same_place_is_kept_apart() {
    let endnote = EndNote::new();
    let (_dir, store) = workspace();
    import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    let first = source(&store, 1);

    // The file is replaced by a different library whose record numbers start over.
    endnote.sql(
        "DELETE FROM refs; DELETE FROM file_res; DELETE FROM groups; DELETE FROM misc;
         INSERT INTO refs(id, title, added_to_library) VALUES (1, 'Another paper', 1800000000), (2, 'And one more', 1800000001);",
    );
    let report = sync(&store, &endnote);
    assert_eq!((report.added, report.updated, report.trashed), (2, 0, 0));
    let first = store.source(&first.id).unwrap().unwrap();
    assert_eq!(first.fields["title"], "Health versus income");
    assert!(first.trashed_at.is_none());
    assert_eq!(store.origin_index(ORIGIN).unwrap().len(), 5);

    // Moved to another folder, a library is still the same one.
    let moved = endnote.dir.path().join("Moved.enlp");
    std::fs::create_dir_all(&moved).unwrap();
    std::fs::rename(endnote.path(), moved.join("Thesis.enl")).unwrap();
    std::fs::rename(endnote.dir.path().join("Thesis.Data"), moved.join("Thesis.Data")).unwrap();
    let report = run(&store, &moved, &ImportOptions::default(), Mode::Sync, &|_| {}).unwrap();
    assert_eq!((report.added, report.unchanged, report.name.as_str()), (0, 2, "Moved"));
}

#[test]
fn a_record_joins_the_source_the_workspace_already_has() {
    let endnote = EndNote::new();
    let (_dir, store) = workspace();
    let own = store.insert_sources(vec![serde_json::from_value(json!({"kind": "reference", "title": "Health versus income (my copy)", "doi": "10.1016/j.socscimed.2022.114"})).unwrap()]).unwrap();
    let report = import(&store, &endnote.path(), &ImportOptions::default()).unwrap();
    assert_eq!(report.added, 2);
    let joined = source(&store, 1);
    assert_eq!(joined.id, own[0]);
    assert_eq!(joined.fields["title"], "Health versus income (my copy)", "Key's own values stay");
    assert_eq!(joined.fields["volume"], "296", "EndNote fills what was missing");
}

#[test]
fn finds_libraries_as_files_and_packages() {
    let endnote = EndNote::new();
    let library = library::Library::resolve(&endnote.path()).unwrap();
    assert_eq!(library.name, "Thesis");
    assert_eq!(library.database, endnote.dir.path().join("Thesis.Data/sdb/sdb.eni"));
    assert_eq!(library::Library::resolve(&endnote.dir.path().join("Thesis.Data")).unwrap().database, library.database);
    assert!(library::Library::resolve(&endnote.dir.path().join("Missing.enl")).is_err());
    assert!(library::Library::resolve(&endnote.dir.path().join("notes.txt")).is_err());

    // Without sdb.eni, an .enl that is itself a database is read.
    let dir = tempfile::tempdir().unwrap();
    let enl = dir.path().join("Solo.enl");
    Connection::open(&enl).unwrap().execute_batch("CREATE TABLE enl_refs(id INTEGER PRIMARY KEY, trash_state INTEGER, title TEXT); INSERT INTO enl_refs VALUES (7, 0, 'Lonely');").unwrap();
    assert_eq!(library::Library::resolve(&enl).unwrap().database, enl);
    assert_eq!(preview(&enl).unwrap().references, 1);
}

#[test]
fn a_library_whose_enl_is_the_database_syncs_added_changed_and_deleted_records() {
    // EndNote 20 and later: the .enl is SQLite with the refs schema; here without sdb.eni.
    let dir = tempfile::tempdir().unwrap();
    let enl = dir.path().join("Twenty.enl");
    std::fs::create_dir_all(dir.path().join("Twenty.Data/PDF")).unwrap();
    let db = Connection::open(&enl).unwrap();
    db.execute_batch(SCHEMA).unwrap();
    let (_ws, store) = workspace();
    let first = import(&store, &enl, &ImportOptions::default()).unwrap();
    assert_eq!(first.added, 3);
    // Sync needs the stamp to change and settle; force the pass as a "Sync now" does.
    let sync_now = |store: &Store| run(store, &enl, &ImportOptions::default(), Mode::Sync, &|_| {}).unwrap();
    db.execute_batch(
        "UPDATE refs SET title = 'A Book, Second Edition' WHERE id = 2;
         DELETE FROM refs WHERE id = 3;
         INSERT INTO refs(id, title, year, added_to_library) VALUES (9, 'Added in EndNote', '2025', 1700000900);",
    )
    .unwrap();
    let report = sync_now(&store);
    assert_eq!((report.added, report.updated, report.trashed), (1, 1, 1), "{report:?}");
    assert_eq!(source(&store, 2).fields["title"], "A Book, Second Edition");
    assert!(source(&store, 3).trashed_at.is_some());
    assert_eq!(source(&store, 9).fields["title"], "Added in EndNote");
    // Nothing more changed: the next pass leaves Key alone.
    let quiet = sync_now(&store);
    assert_eq!((quiet.added, quiet.updated, quiet.trashed), (0, 0, 0));
}

#[test]
fn maps_types_names_and_identifiers() {
    let fields = |pairs: &[(&str, &str)]| -> Vec<(String, String)> { pairs.iter().map(|(n, v)| (n.to_string(), v.to_string())).collect() };
    let chapter = map_record(
        Some("Book Section"),
        &fields(&[("author", "de Vos, Willem M\rTilg, Herbert, Jr.\rCher"), ("secondary_author", "Jones, Ed"), ("secondary_title", "The  Handbook"), ("tertiary_title", "Series on Things"), ("isbn", "9783161484100"), ("url", "https://a.example\rhttps://b.example"), ("rating", "4"), ("custom_1", "kept")]),
    );
    let input = chapter.input;
    assert_eq!(input.fields["itemType"], "chapter");
    assert_eq!((&input.fields["containerTitle"], &input.fields["series"], &input.fields["isbn"]), (&json!("The Handbook"), &json!("Series on Things"), &json!("9783161484100")));
    assert_eq!((&input.fields["url"], &input.properties["More links"]), (&json!("https://a.example"), &json!("https://b.example")));
    assert_eq!((&input.properties["Rating"], &input.properties["Custom 1"]), (&json!("4"), &json!("kept")));
    let people: Vec<String> = input.creators.iter().map(|c| format!("{}|{}|{}|{}", c.family.as_deref().unwrap_or(""), c.given.as_deref().unwrap_or(""), c.literal.as_deref().unwrap_or(""), c.role)).collect();
    assert_eq!(people, ["de Vos|Willem M||author", "Tilg|Herbert, Jr.||author", "||Cher|author", "Jones|Ed||editor"]);

    let thesis = map_record(Some("Thesis"), &fields(&[("publisher", "ETH Zurich"), ("secondary_title", "Department of Physics"), ("year", "2021")])).input;
    assert_eq!((&thesis.fields["institution"], &thesis.properties["Department"], &thesis.fields["date"]), (&json!("ETH Zurich"), &json!("Department of Physics"), &json!("2021")));
    let own = map_record(Some("My Type"), &fields(&[("title", "X")])).input;
    assert_eq!((&own.fields["itemType"], &own.properties["EndNote type"]), (&json!("document"), &json!("My Type")));
    assert_eq!(map_record(None, &fields(&[("title", "X")])).input.fields["itemType"], "document");

    let table = library::parse_type_table("<RefTypeTable><RefType id=\"2\" name=\"Dissertation\" unused=\"0\"><Field/></RefType><RefType name=\"Unused 1\" id=\"14\"/><RefType name=\"Preprint\" id=\"60\"/></RefTypeTable>");
    assert_eq!(table.get(&2).map(String::as_str), Some("Dissertation"));
    assert_eq!(table.get(&60).map(String::as_str), Some("Preprint"));
    assert!(!table.contains_key(&14));
}

/// Imports a real library twice into a throwaway store:
/// `KEY_ENDNOTE_REAL_LIBRARY=/path/My.enl cargo test -p key-endnote --release -- --ignored real_library --nocapture`.
#[test]
#[ignore]
fn real_library() {
    let Some(path) = std::env::var_os("KEY_ENDNOTE_REAL_LIBRARY").map(PathBuf::from) else { return };
    let (_dir, store) = workspace();
    let started = std::time::Instant::now();
    let seen = preview(&path).unwrap();
    println!("preview in {:?}: {} references, {} with files, {} groups", started.elapsed(), seen.references, seen.files, seen.groups.len());
    for group in &seen.groups {
        println!("  {} ({}){}", group.name, group.references, group.parent.as_ref().map(|p| format!(" in {p}")).unwrap_or_default());
    }
    let started = std::time::Instant::now();
    let report = import(&store, &path, &ImportOptions::default()).unwrap();
    println!("import in {:?}: {}", started.elapsed(), serde_json::to_string(&ImportReport { conflicts: vec![], ..report.clone() }).unwrap());
    assert_eq!(report.added, seen.references);
    // What each kind of reference became, to check the type table against the library.
    let mut types: std::collections::BTreeMap<String, usize> = Default::default();
    for (id, _) in store.origin_index(ORIGIN).unwrap().values() {
        *types.entry(store.source(id).unwrap().unwrap().fields["itemType"].as_str().unwrap_or("").to_string()).or_default() += 1;
    }
    println!("types: {types:?}");
    let started = std::time::Instant::now();
    let report = run(&store, &path, &ImportOptions::default(), Mode::Sync, &|_| {}).unwrap();
    println!("sync in {:?}: {}", started.elapsed(), serde_json::to_string(&report).unwrap());
    assert_eq!((report.added, report.updated, report.trashed, report.conflict_count), (0, 0, 0, 0));
}
