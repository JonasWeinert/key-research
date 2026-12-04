// Linked .bib files: what goes each way, what is reported, and that the file is only ever
// changed where Key changed something.
use key_bibsync::bibsync::{self, Link, Options, Report};
use key_biblio::export::{self, Scope};
use key_store::{Source, Store};
use serde_json::{Value as Json, json};
use std::path::{Path, PathBuf};

const NASTY: &str = include_str!("../../../../org.key.citations/crates/key-biblio/tests/fixtures/nasty.bib");
const JABREF: &str = include_str!("fixtures/jabref.bib");
const BIBDESK: &str = include_str!("fixtures/bibdesk.bib");
const SMALL: &str = "@article{doe2001,\n  author = {Doe, Jane},\n  title = {Tea and sleep},\n  journal = {Journal of Tests},\n  year = {2001},\n  volume = {1},\n  doi = {10.1000/tea},\n  keywords = {tea, sleep},\n}\n\n@book{roe2002,\n  author = {Roe, Richard},\n  title = {A book about coffee},\n  publisher = {Beans},\n  year = {2002},\n}\n";

struct Bench {
    _dir: tempfile::TempDir,
    store: Store,
    path: PathBuf,
}

fn bench(text: &[u8]) -> Bench {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("library")).unwrap();
    let path = dir.path().join("refs.bib");
    std::fs::write(&path, text).unwrap();
    Bench { _dir: dir, store, path }
}

impl Bench {
    fn link(&self, collection: Option<&str>, options: Options) -> Link {
        let link = bibsync::link(&self.store, &self.path, collection.map(String::from), Some(options), &|_, _| Ok(())).unwrap();
        assert_eq!(link.message, None);
        link
    }
    fn sync(&self) -> Report {
        let outcome = bibsync::sync(&self.store, None, true, &|_, _| Ok(())).unwrap();
        assert_eq!(outcome.links[0].message, None);
        outcome.links[0].report.clone().unwrap()
    }
    fn text(&self) -> String {
        String::from_utf8(std::fs::read(&self.path).unwrap()).unwrap()
    }
    fn write(&self, text: &str) {
        std::fs::write(&self.path, text).unwrap();
    }
    fn source(&self, title: &str) -> Source {
        self.sources().into_iter().find(|s| s.title().starts_with(title)).unwrap_or_else(|| panic!("no source “{title}”"))
    }
    fn sources(&self) -> Vec<Source> {
        export::sources(&self.store, &Scope::default()).unwrap()
    }
    /// An edit made by the person, as the app makes it.
    fn edit(&self, title: &str, patch: Json) -> Source {
        let id = self.source(title).id;
        let edit = key_store::BatchEdit { patch: patch.as_object().unwrap().clone(), by_hand: true, ..Default::default() };
        self.store.edit_sources(std::slice::from_ref(&id), &edit, None).unwrap();
        self.store.source(&id).unwrap().unwrap()
    }
    fn modified(&self) -> std::time::SystemTime {
        std::fs::metadata(&self.path).unwrap().modified().unwrap()
    }
}

fn counts(report: &Report) -> (usize, usize, usize, usize, usize, usize) {
    (report.added, report.updated, report.trashed, report.restored, report.written, report.conflict_count)
}

#[test]
fn an_untouched_file_stays_byte_identical() {
    let b = bench(NASTY.as_bytes());
    let before = b.modified();
    let link = b.link(None, Options::default());
    assert_eq!(counts(link.report.as_ref().unwrap()), (9, 0, 0, 0, 0, 0));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
    assert_eq!(b.text(), NASTY);
    assert_eq!(b.modified(), before, "the file was not written at all");
    // Nothing changed anywhere: the timer's call does no work.
    let idle = bibsync::sync(&b.store, None, false, &|_, _| Ok(())).unwrap();
    assert!(!idle.ran && idle.links[0].report.is_none());
    assert_eq!(bibsync::links(&b.store).unwrap()[0].name, "refs.bib");
}

#[test]
fn a_file_edit_reaches_key() {
    let b = bench(SMALL.as_bytes());
    b.link(None, Options::default());
    let edited = SMALL.replace("volume = {1}", "volume = {12}").replace("{Tea and sleep}", "{Tea and deep sleep}").replace("{tea, sleep}", "{tea, rest}");
    b.write(&edited);
    assert_eq!(counts(&b.sync()), (0, 1, 0, 0, 0, 0));
    let source = b.source("Tea and deep sleep");
    assert_eq!(source.field("volume"), Some("12"));
    assert_eq!(source.tags, ["tea", "rest"]);
    assert_eq!(b.text(), edited);
    // A field removed from the entry is cleared in Key; one added is filled.
    let edited = edited.replace("  volume = {12},\n", "  pages = {1--9},\n");
    b.write(&edited);
    b.sync();
    let source = b.source("Tea and deep sleep");
    assert_eq!((source.field("volume"), source.field("pages")), (None, Some("1-9")));
    assert_eq!(b.text(), edited);
}

#[test]
fn a_key_edit_rewrites_only_that_field() {
    let b = bench(NASTY.as_bytes());
    b.link(None, Options::default());
    b.edit("Quantisierung", json!({ "volume": "385" }));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 1, 0));
    assert_eq!(b.text(), NASTY.replace("volume = {384}", "volume = {385}"));
    // A value written through a @string macro, a new field, and a cleared one.
    b.edit("The α-Helix", json!({ "containerTitle": "Science", "volume": "7", "extra": null }));
    b.sync();
    let expected = NASTY
        .replace("volume = {384}", "volume = {385}")
        .replace("journal = nat,", "journal = {Science},")
        .replace("  note = {In press},\n", "")
        .replace("  addendum = {Corrected version},\n}", "  addendum = {Corrected version},\n  volume = {7},\n}");
    assert_eq!(b.text(), expected);
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
    // Switched off, Key's edits stay in Key.
    let link = &bibsync::links(&b.store).unwrap()[0];
    bibsync::update(&b.store, &link.id, None, Some(Options { write_back: false, ..Default::default() }), None).unwrap();
    b.edit("Quantisierung", json!({ "volume": "400" }));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
    assert_eq!(b.text(), expected);
}

#[test]
fn edited_on_both_sides_is_a_conflict_and_nothing_is_overwritten() {
    let b = bench(SMALL.as_bytes());
    b.link(None, Options::default());
    let edited = SMALL.replace("volume = {1}", "volume = {12}");
    b.write(&edited);
    b.edit("Tea and sleep", json!({ "volume": "99", "pages": "5-6" }));
    let report = b.sync();
    // The page range was changed in Key alone and is written; the volume is left on both sides.
    assert_eq!(counts(&report), (0, 0, 0, 0, 1, 1));
    assert_eq!((report.conflicts[0].title.as_str(), report.conflicts[0].what.as_str()), ("Tea and sleep", "volume"));
    assert!(report.conflicts[0].detail.contains("“99”") && report.conflicts[0].detail.contains("“12”"), "{}", report.conflicts[0].detail);
    assert_eq!(b.source("Tea and sleep").field("volume"), Some("99"));
    let with_pages = edited.replace("  keywords = {tea, sleep},\n", "  keywords = {tea, sleep},\n  pages = {5--6},\n");
    assert_eq!(b.text(), with_pages);
    // It stays listed until one side is edited again; that edit then goes across.
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 1));
    b.edit("Tea and sleep", json!({ "volume": "100" }));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 1, 0));
    assert_eq!(b.text(), with_pages.replace("volume = {12}", "volume = {100}"));
    // The same change on both sides is no conflict.
    b.write(&b.text().replace("{2001}", "{2003}"));
    b.edit("Tea and sleep", json!({ "date": "2003", "year": 2003 }));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
}

#[test]
fn entries_are_added_from_each_side() {
    let b = bench(SMALL.as_bytes());
    let collection = b.store.create_collection("Thesis", None, None).unwrap();
    let mine = b.store.insert_source(serde_json::from_value(json!({ "kind": "reference", "itemType": "article", "title": "Already in the collection", "year": 1999, "date": "1999", "creators": [{ "family": "Poe", "given": "Edgar" }], "collections": [collection.id] })).unwrap()).unwrap();
    let outside = b.store.insert_source(serde_json::from_value(json!({ "kind": "reference", "itemType": "book", "title": "Not in the collection" })).unwrap()).unwrap();
    let link = b.link(Some(&collection.id), Options::default());
    // The file's two entries came into the collection; the collection's source went to the file.
    assert_eq!(counts(link.report.as_ref().unwrap()), (2, 0, 0, 0, 1, 0));
    assert!(b.source("Tea and sleep").collections.contains(&collection.id));
    let key = b.store.citation_key(&mine.id).unwrap().key.unwrap();
    let text = b.text();
    assert_eq!(text, format!("{}\n\n@article{{{key},\n  author = {{Poe, Edgar}},\n  title = {{Already in the collection}},\n  year = {{1999}}\n}}\n", SMALL.trim_end()));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
    assert_eq!(b.text(), text);
    // One more on each side.
    b.write(&format!("{text}\n@misc{{new2020,\n  title = {{Added in JabRef}},\n  year = {{2020}},\n}}\n"));
    b.store.set_membership(&collection.id, std::slice::from_ref(&outside.id), true).unwrap();
    assert_eq!(counts(&b.sync()), (1, 0, 0, 0, 1, 0));
    assert!(b.source("Added in JabRef").collections.contains(&collection.id));
    assert_eq!(b.store.citation_key(&b.source("Added in JabRef").id).unwrap().key.as_deref(), Some("new2020"));
    assert!(b.text().contains("title = {Not in the collection}"));
    assert_eq!(key_biblio::bibtex::parse(&b.text(), &|_, _| {}).0.len(), 5);
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
}

#[test]
fn without_a_collection_new_sources_go_to_the_file_only_when_asked() {
    let b = bench(SMALL.as_bytes());
    let add = |title: &str| b.store.insert_source(serde_json::from_value(json!({ "kind": "reference", "itemType": "book", "title": title })).unwrap()).unwrap();
    add("Here before the link");
    let link = b.link(None, Options::default());
    add("Added while the option is off");
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
    assert_eq!(b.text(), SMALL);
    std::thread::sleep(std::time::Duration::from_millis(5));
    bibsync::update(&b.store, &link.id, None, Some(Options { add_new: true, ..Default::default() }), None).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    add("Added while the option is on");
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 1, 0));
    let text = b.text();
    assert!(text.contains("option is on") && !text.contains("option is off") && !text.contains("Here before"), "{text}");
}

#[test]
fn an_entry_removed_from_the_file_goes_to_the_trash_and_comes_back() {
    let b = bench(SMALL.as_bytes());
    b.link(None, Options::default());
    let id = b.source("A book about coffee").id;
    let without = &SMALL[..SMALL.find("@book").unwrap()];
    b.write(without);
    assert_eq!(counts(&b.sync()), (0, 0, 1, 0, 0, 0));
    assert!(b.store.source(&id).unwrap().unwrap().trashed_at.is_some(), "in the Trash, not deleted");
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
    b.write(SMALL);
    assert_eq!(counts(&b.sync()), (0, 0, 0, 1, 0, 0));
    assert!(b.store.source(&id).unwrap().unwrap().trashed_at.is_none());
    assert_eq!(b.sources().len(), 2);
}

#[test]
fn a_source_trashed_in_key_leaves_the_file_unless_asked() {
    let b = bench(SMALL.as_bytes());
    let link = b.link(None, Options::default());
    let id = b.source("A book about coffee").id;
    b.store.trash(std::slice::from_ref(&id), true).unwrap();
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
    assert_eq!(b.text(), SMALL);
    assert!(b.store.source(&id).unwrap().unwrap().trashed_at.is_some(), "not brought back either");
    bibsync::update(&b.store, &link.id, None, Some(Options { remove_deleted: true, ..Default::default() }), None).unwrap();
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 1, 0));
    assert_eq!(b.text(), &SMALL[..SMALL.find("@book").unwrap()]);
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
}

#[test]
fn a_key_renamed_in_the_file_is_the_same_entry() {
    let b = bench(SMALL.as_bytes());
    b.link(None, Options::default());
    let id = b.source("Tea and sleep").id;
    b.write(&SMALL.replace("doe2001", "Doe:2001tea").replace("volume = {1}", "volume = {3}"));
    assert_eq!(counts(&b.sync()), (0, 1, 0, 0, 0, 0));
    let source = b.store.source(&id).unwrap().unwrap();
    assert!(source.trashed_at.is_none());
    assert_eq!((source.field("volume"), source.field("citationKey")), (Some("3"), Some("Doe:2001tea")));
    assert_eq!(b.sources().len(), 2);
}

#[test]
fn a_duplicate_of_a_library_source_is_linked_not_added_twice() {
    let b = bench(SMALL.as_bytes());
    let existing = b.store.insert_source(serde_json::from_value(json!({ "kind": "reference", "itemType": "article", "title": "Tea and sleep", "doi": "10.1000/TEA", "volume": "1" })).unwrap()).unwrap();
    let link = b.link(None, Options::default());
    assert_eq!(counts(link.report.as_ref().unwrap()), (1, 0, 0, 0, 0, 0));
    assert_eq!(b.sources().len(), 2);
    assert_eq!(b.text(), SMALL, "Key's different values are not pushed into the file");
    // From then on the two follow each other.
    b.write(&SMALL.replace("volume = {1}", "volume = {8}"));
    b.sync();
    assert_eq!(b.store.source(&existing.id).unwrap().unwrap().field("volume"), Some("8"));
}

#[test]
fn what_a_lookup_fills_in_key_is_not_pushed_into_the_file() {
    let b = bench(SMALL.as_bytes());
    b.link(None, Options::default());
    // An automatic writer (a metadata lookup) fills fields the entry lacks and corrects one it has.
    let id = b.source("Tea and sleep").id;
    b.store.update_source(&id, json!({ "abstract": "Fetched.", "issn": "1234-5678", "volume": "2" }).as_object().unwrap()).unwrap();
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 1, 0));
    assert_eq!(b.text(), SMALL.replace("volume = {1}", "volume = {2}"));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
    // The same field typed by the person is written.
    b.edit("Tea and sleep", json!({ "issn": "8765-4321" }));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 1, 0));
    assert!(b.text().contains("  issn = {8765-4321},\n") && !b.text().contains("abstract"), "{}", b.text());
}

#[test]
fn tags_merge_as_sets() {
    let b = bench(SMALL.as_bytes());
    b.link(None, Options::default());
    b.write(&SMALL.replace("{tea, sleep}", "{tea, sleep, caffeine}"));
    b.edit("Tea and sleep", json!({ "tags": ["sleep", "to read"] }));
    assert_eq!(counts(&b.sync()), (0, 1, 0, 0, 1, 0));
    assert_eq!(b.source("Tea and sleep").tags, ["sleep", "to read", "caffeine"]);
    assert_eq!(b.text(), SMALL.replace("{tea, sleep}", "{sleep, caffeine, to read}"));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
}

/// Everything outside the values Key changed, byte for byte.
fn assert_only(before: &str, after: &str, changes: &[(&str, &str)]) {
    let mut expected = before.to_string();
    for (from, to) in changes {
        assert!(expected.contains(from), "fixture lacks {from:?}");
        expected = expected.replacen(from, to, 1);
    }
    assert_eq!(after, expected);
}

#[test]
fn a_jabref_library_survives_a_write() {
    let b = bench(JABREF.as_bytes());
    let link = b.link(None, Options::default());
    assert_eq!(counts(link.report.as_ref().unwrap()), (2, 0, 0, 0, 0, 0));
    // Its groups became collections.
    let collections: Vec<String> = b.store.collections().unwrap().into_iter().map(|c| c.name).collect();
    assert!(collections.contains(&"Relativity".to_string()) && collections.contains(&"Computing".to_string()), "{collections:?}");
    assert_eq!(b.source("Zur Elektrodynamik").properties.get("bibtex.owner").and_then(Json::as_str), Some("jonas"));
    b.edit("Zur Elektrodynamik", json!({ "doi": "10.1002/andp.19053221004", "title": "Zur Elektrodynamik bewegter Körper (On the Electrodynamics of Moving Bodies)" }));
    b.edit("The TeXbook", json!({ "place": "Boston", "tags": ["typesetting"] }));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 2, 0));
    assert_only(
        JABREF,
        &b.text(),
        &[
            ("{Zur Elektrodynamik bewegter Körper}", "{Zur Elektrodynamik bewegter Körper (On the Electrodynamics of Moving Bodies)}"),
            ("  timestamp = {2020-01-01},\n", "  timestamp = {2020-01-01},\n  doi       = {10.1002/andp.19053221004},\n"),
            ("{Reading, MA}", "{Boston}"),
            ("  groups    = {Computing},\n", "  groups    = {Computing},\n  keywords  = {typesetting},\n"),
        ],
    );
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
}

#[test]
fn a_bibdesk_library_survives_a_write() {
    let b = bench(BIBDESK.as_bytes());
    b.link(None, Options::default());
    assert!(b.source("The Nature of the Chemical Bond").properties.contains_key("bibtex.bdsk-file-1"));
    assert_eq!(b.source("The Nature of the Chemical Bond").field("containerTitle"), Some("Journal of the American Chemical Society"));
    b.edit("The Nature of the Chemical Bond", json!({ "volume": "54", "doi": "10.1021/ja01355a027" }));
    b.edit("Traité de radioactivité", json!({ "publisher": "Gauthier-Villars et Cie", "place": "Paris" }));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 2, 0));
    assert_only(
        BIBDESK,
        &b.text(),
        &[
            ("volume = {53}", "volume = {54}"),
            ("ja01355a027}}", "ja01355a027},\n\tdoi = {10.1021/ja01355a027}}"),
            ("{Gauthier-Villars}", "{Gauthier-Villars et Cie}"),
            ("\tyear = {1910}}", "\tyear = {1910},\n\taddress = {Paris}}"),
        ],
    );
    // An ASCII file stays ASCII: accents are written as LaTeX.
    b.edit("Traité de radioactivité", json!({ "place": "Orléans" }));
    b.sync();
    assert!(b.text().is_ascii() && b.text().contains("address = {Orl{\\'e}ans}"), "{}", b.text());
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
}

#[test]
fn a_crlf_file_stays_crlf() {
    let crlf = SMALL.replace('\n', "\r\n");
    let b = bench(crlf.as_bytes());
    let collection = b.store.create_collection("Thesis", None, None).unwrap();
    b.link(Some(&collection.id), Options::default());
    assert_eq!(b.text(), crlf);
    b.edit("Tea and sleep", json!({ "volume": "2", "pages": "3-4", "abstract": "Two\nlines." }));
    b.store.insert_source(serde_json::from_value(json!({ "kind": "reference", "itemType": "book", "title": "Appended", "collections": [collection.id] })).unwrap()).unwrap();
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 2, 0));
    let text = b.text();
    assert!(text.contains("pages = {3--4},\r\n") && text.contains("title = {Appended}"), "{text}");
    assert_eq!(text.matches('\n').count(), text.matches("\r\n").count(), "{text:?}");
}

#[test]
fn a_latin1_file_stays_latin1() {
    let mut bytes = b"@book{a,\n  title = {Caf".to_vec();
    bytes.push(0xE9);
    bytes.extend_from_slice(b" society},\n  year = {1990},\n}\n");
    let b = bench(&bytes);
    b.link(None, Options::default());
    assert_eq!(b.source("Café society").title(), "Café society");
    b.edit("Café society", json!({ "publisher": "Éditions du Seuil" }));
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 1, 0));
    let after = std::fs::read(&b.path).unwrap();
    let expected: Vec<u8> = [&bytes[..bytes.len() - 3], b"\n  publisher = {{\\'E}ditions du Seuil},\n}\n".as_slice()].concat();
    assert_eq!(String::from_utf8_lossy(&after), String::from_utf8_lossy(&expected));
    assert_eq!(after, expected);
}

#[test]
fn links_are_listed_paused_and_removed() {
    let b = bench(SMALL.as_bytes());
    assert!(bibsync::links(&b.store).unwrap().is_empty());
    assert!(!b.store.root().join("bib-sync.sqlite").exists(), "asking creates nothing");
    let link = b.link(None, Options::default());
    assert!(link.exists && link.synced_at.is_some() && link.options.write_back && !link.options.add_new && !link.options.remove_deleted);
    assert!(bibsync::link(&b.store, &b.path, None, None, &|_, _| Ok(())).is_err(), "one link per file");
    bibsync::update(&b.store, &link.id, None, None, Some(true)).unwrap();
    b.write(&SMALL.replace("volume = {1}", "volume = {5}"));
    assert!(bibsync::sync(&b.store, None, true, &|_, _| Ok(())).unwrap().links.is_empty(), "paused");
    bibsync::update(&b.store, &link.id, None, None, Some(false)).unwrap();
    std::fs::remove_file(&b.path).unwrap();
    let missing = bibsync::sync(&b.store, None, false, &|_, _| Ok(())).unwrap();
    assert!(missing.links[0].message.as_deref().is_some_and(|m| m.contains("missing")));
    assert!(!bibsync::links(&b.store).unwrap()[0].exists);
    assert_eq!(b.sources().len(), 2, "a missing file trashes nothing");
    bibsync::unlink(&b.store, &link.id).unwrap();
    assert!(bibsync::links(&b.store).unwrap().is_empty());
    assert_eq!(b.sources().len(), 2);
    // A new, empty file can be linked to a collection and is filled from it.
    let collection = b.store.create_collection("Paper", None, None).unwrap();
    b.store.set_membership(&collection.id, &[b.source("Tea and sleep").id], true).unwrap();
    let fresh: &Path = &b.path.with_file_name("paper.bib");
    let link = bibsync::link(&b.store, fresh, Some(collection.id), None, &|_, _| Ok(())).unwrap();
    assert_eq!(link.report.unwrap().written, 1);
    assert!(std::fs::read_to_string(fresh).unwrap().starts_with("@article{doe2001,\n"));
}

#[test]
fn a_large_file_stays_fast() {
    let mut text = String::new();
    for i in 0..4000 {
        text.push_str(&format!("@article{{k{i},\n  author = {{Author{i}, A. and Smith, B.}},\n  title = {{A study of thing number {i}}},\n  journal = {{Journal {}}},\n  year = {{{}}},\n  doi = {{10.1000/{i}}},\n  keywords = {{one, two}},\n}}\n\n", i % 50, 1990 + i % 30));
    }
    let b = bench(text.as_bytes());
    let start = std::time::Instant::now();
    b.link(None, Options::default());
    let linked = start.elapsed();
    b.edit("A study of thing number 1234", json!({ "volume": "7" }));
    let start = std::time::Instant::now();
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 1, 0));
    let synced = start.elapsed();
    let start = std::time::Instant::now();
    assert!(!bibsync::sync(&b.store, None, false, &|_, _| Ok(())).unwrap().ran);
    let idle = start.elapsed();
    eprintln!("4k entries: link {linked:?}, sync after one edit {synced:?}, idle check {idle:?}");
    assert_eq!(b.text(), text.replace("  doi = {10.1000/1234},\n  keywords = {one, two},\n", "  doi = {10.1000/1234},\n  keywords = {one, two},\n  volume = {7},\n"));
    assert!(synced.as_secs_f64() < 10.0 && idle.as_millis() < 200, "sync {synced:?}, idle {idle:?}");
}

/// The names of the collections a source is in.
fn groups_of(b: &Bench, title: &str) -> Vec<String> {
    let all = b.store.collections().unwrap();
    let mut names: Vec<String> = b.source(title).collections.iter().filter_map(|id| all.iter().find(|c| &c.id == id).map(|c| c.name.clone())).collect();
    names.sort();
    names
}

#[test]
fn group_membership_syncs_both_ways_after_the_link() {
    let b = bench(JABREF.as_bytes());
    b.link(None, Options::default());
    assert_eq!(groups_of(&b, "Zur Elektrodynamik"), ["Relativity"]);
    // JabRef puts the TeXbook in Relativity too and takes Einstein out of it.
    let edited = JABREF.replace("  groups    = {Computing},", "  groups    = {Computing, Relativity},").replace("  groups    = {Relativity},\n", "");
    b.write(&edited);
    b.sync();
    assert_eq!(groups_of(&b, "The TeXbook"), ["Computing", "Relativity"]);
    assert!(groups_of(&b, "Zur Elektrodynamik").is_empty());
    // Key puts Einstein in Computing and takes the TeXbook out of Relativity: the fields follow.
    let all = b.store.collections().unwrap();
    let id = |name: &str| all.iter().find(|c| c.name == name).unwrap().id.clone();
    b.store.set_membership(&id("Computing"), &[b.source("Zur Elektrodynamik").id], true).unwrap();
    b.store.set_membership(&id("Relativity"), &[b.source("The TeXbook").id], false).unwrap();
    assert_eq!(b.sync().written, 2);
    assert_only(
        &edited,
        &b.text(),
        &[
            ("  timestamp = {2020-01-01},\n", "  timestamp = {2020-01-01},\n  groups    = {Computing},\n"),
            ("{Computing, Relativity}", "{Computing}"),
        ],
    );
    assert_eq!(counts(&b.sync()), (0, 0, 0, 0, 0, 0));
    assert_eq!(groups_of(&b, "Zur Elektrodynamik"), ["Computing"]);
    assert_eq!(groups_of(&b, "The TeXbook"), ["Computing"]);
}

#[test]
fn bibdesk_static_groups_come_in_and_follow_the_file() {
    let b = bench(BIBDESK.as_bytes());
    b.link(None, Options::default());
    assert_eq!(groups_of(&b, "The Nature of the Chemical Bond"), ["Chemistry"]);
    assert_eq!(groups_of(&b, "Traité de radioactivité"), ["Chemistry"]);
    // BibDesk takes Curie out of the group; Key never rewrites the static groups block.
    let edited = BIBDESK.replace("Pauling:1931aa,Curie:1910aa", "Pauling:1931aa");
    b.write(&edited);
    b.sync();
    assert!(groups_of(&b, "Traité de radioactivité").is_empty());
    assert_eq!(groups_of(&b, "The Nature of the Chemical Bond"), ["Chemistry"]);
    assert_eq!(b.text(), edited);
}
