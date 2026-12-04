// Parse → Key → write → parse on realistic files, the import's duplicate handling and undo,
// and a large file.
use key_biblio::export::{self, ExportOptions, Scope};
use key_biblio::import::{self, DuplicatePolicy, ImportOptions};
use key_biblio::latex::Encoding;
use key_biblio::{Format, Record, parse};
use key_store::Store;
use serde_json::{Value as Json, json};
use std::time::Instant;

const NASTY: &str = include_str!("fixtures/nasty.bib");
const RIS: &str = include_str!("fixtures/sample.ris");
const ENDNOTE_XML: &str = include_str!("fixtures/sample-endnote.xml");
const ENW: &str = include_str!("fixtures/sample.enw");
const NBIB: &str = include_str!("fixtures/sample.nbib");
const MODS: &str = include_str!("fixtures/sample-mods.xml");

fn summary(record: &Record) -> Json {
    let f = &record.source.fields;
    let get = |name: &str| f.get(name).cloned().unwrap_or(Json::Null);
    let mut tags = record.source.tags.clone();
    tags.sort();
    let creators: Vec<Json> = record.source.creators.iter().map(|c| json!([c.family, c.given, c.literal, c.role])).collect();
    json!({
        "itemType": get("itemType"), "title": get("title"), "creators": creators, "date": get("date"), "year": get("year"),
        "container": get("containerTitle"), "volume": get("volume"), "issue": get("issue"), "pages": get("pages"), "doi": get("doi"),
        "isbn": get("isbn"), "issn": get("issn"), "url": get("url"), "arxiv": get("arxivId"), "place": get("place"),
        "publisher": get("publisher"), "institution": get("institution"), "abstract": get("abstract"), "extra": get("extra"),
        "tags": tags, "key": get("citationKey"),
    })
}

fn by_key(records: &[Record]) -> Vec<Json> {
    let mut out: Vec<Json> = records.iter().map(summary).collect();
    out.sort_by_key(|r| r["title"].as_str().unwrap_or("").to_lowercase());
    out
}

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
fn nasty_bibtex_reads_as_expected() {
    let parsed = parse(NASTY, Format::Bibtex, &|_, _| {}).unwrap();
    let find = |key: &str| parsed.records.iter().find(|r| r.citation_key() == Some(key)).unwrap_or_else(|| panic!("{key} missing"));
    let text = |r: &Record, f: &str| r.source.fields.get(f).and_then(Json::as_str).map(String::from);
    // One broken entry is reported with its line; parsing resumes after it.
    assert_eq!(parsed.records.len(), 9, "{:?}", parsed.records.iter().map(|r| r.citation_key()).collect::<Vec<_>>());
    assert_eq!(parsed.warnings.len(), 1, "{:?}", parsed.warnings);
    assert!(parsed.warnings[0].message.starts_with("@article{broken} was left out"), "{:?}", parsed.warnings);
    let s = find("schroedinger1926");
    assert_eq!(text(s, "title").as_deref(), Some("Quantisierung als Eigenwertproblem"));
    assert_eq!(s.source.creators[0].family.as_deref(), Some("Schrödinger"));
    assert_eq!(text(s, "date").as_deref(), Some("1926-01"));
    assert_eq!(text(s, "pages").as_deref(), Some("361-376"));
    assert_eq!(s.source.tags, ["quantum mechanics", "wave equation"]);
    let smith = find("Smith2020a");
    assert_eq!(text(smith, "title").as_deref(), Some("The α-Helix in DNA–Protein Binding: A Nested Brace Study"));
    assert_eq!(text(smith, "containerTitle").as_deref(), Some("Nature"));
    assert_eq!(text(smith, "doi").as_deref(), Some("10.1038/S41586-020-0001-X"));
    assert_eq!(text(smith, "abstract").as_deref(), Some(r"We study $\mathcal{O}(n \log n)$ algorithms and 50% of cases."));
    assert_eq!(smith.source.creators.len(), 3);
    assert_eq!(smith.source.creators[1].family.as_deref(), Some("van der Berg"));
    assert_eq!(smith.source.creators[2].given.as_deref(), Some("Martin Luther, Jr."));
    assert_eq!(smith.source.properties.get("bibtex.etal").and_then(Json::as_str), Some("author"));
    assert_eq!(smith.source.properties.get("bibtex.addendum").and_then(Json::as_str), Some("Corrected version"));
    assert_eq!(smith.files, ["/nonexistent/smith2020.pdf"]);
    assert!(smith.notes[0].starts_with("Read this first.") && smith.notes[0].ends_with("Second paragraph."), "{:?}", smith.notes);
    let who = find("who2019");
    assert_eq!(who.source.creators[0].literal.as_deref(), Some("World Health Organization"));
    assert_eq!(text(who, "place").as_deref(), Some("Genève"));
    let lamport = find("lamport1978");
    assert_eq!(text(lamport, "containerTitle").as_deref(), Some("IEEE Transactions on Software Engineering"));
    // Crossref fills what the child lacks (editor, publisher) without overriding.
    assert_eq!(text(lamport, "publisher").as_deref(), Some("ACM"));
    assert!(lamport.source.creators.iter().any(|c| c.role == "editor"));
    let thesis = find("ozturk2015");
    assert_eq!(text(thesis, "title").as_deref(), Some("Straßenverkehr in Großstädten"));
    assert_eq!(thesis.source.creators[1].family.as_deref(), Some("Ødegård"));
    assert_eq!(text(thesis, "institution").as_deref(), Some("Technische Universität München"));
    assert_eq!(text(find("arxiv2021"), "arxivId").as_deref(), Some("2101.00001"));
    let online = find("biblatex2022");
    assert_eq!(text(online, "title").as_deref(), Some("A BibLaTeX Online Entry: With a Subtitle"));
    assert_eq!(text(online, "itemType").as_deref(), Some("webpage"));
    assert_eq!(text(online, "date").as_deref(), Some("2022-03-14"));
}

// Ported from the renderer's old reference-import tests.
#[test]
fn small_pastes_read_without_fabricating_fields() {
    let parsed = parse("@article{a,title={A {Nested} title},author={Alice and Bob},year={2024},doi={10.1234/test}}", Format::Bibtex, &|_, _| {}).unwrap();
    let r = &parsed.records[0];
    assert_eq!(r.title(), "A Nested title");
    assert_eq!(r.source.creators.iter().map(|c| c.family.clone().unwrap()).collect::<Vec<_>>(), ["Alice", "Bob"]);
    assert_eq!(r.source.fields.get("doi").and_then(Json::as_str), Some("10.1234/test"));
    let parsed = parse("TY  - JOUR\nTI  - Paper\nAU  - Alice\nPY  - 2023/01/01\nER  -\nTY  - BOOK\nTI  - Book\nER  -", Format::Ris, &|_, _| {}).unwrap();
    assert_eq!(parsed.records.len(), 2);
    assert_eq!(parsed.records[0].source.fields.get("year").and_then(Json::as_i64), Some(2023));
    assert!(parsed.records[1].source.fields.get("year").is_none());
    assert_eq!(key_biblio::detect("nothing", None), None);
}

fn roundtrip(text: &str, read: Format, write: Format, encoding: Encoding) {
    let (_dir, store) = store();
    let first = parse(text, read, &|_, _| {}).unwrap();
    let report = import_all(&store, text, read);
    assert_eq!(report.added, first.records.len());
    let options = ExportOptions { notes: false, abstracts: true, files: false, keywords: true, encoding };
    let (written, count) = export::export(&store, &Scope::default(), write, &options).unwrap();
    assert_eq!(count, first.records.len());
    let second = parse(&written, write, &|_, _| {}).unwrap();
    assert!(second.warnings.is_empty(), "{:?}\n{written}", second.warnings);
    let a = by_key(&first.records);
    let b = by_key(&second.records);
    for (x, y) in a.iter().zip(&b) {
        let mut x = x.clone();
        let mut y = y.clone();
        // Keys the file lacked were generated on import.
        if x["key"].is_null() {
            x["key"] = Json::Null;
            y["key"] = Json::Null;
        }
        // CSL-JSON gives an arXiv preprint its abstract page as URL (key-cite's mapping).
        if x["url"].is_null() && y["url"].as_str().is_some_and(|u| u.starts_with("https://arxiv.org/abs/")) {
            y["url"] = Json::Null;
        }
        assert_eq!(x, y, "\n{written}");
    }
    assert_eq!(a.len(), b.len());
}

#[test]
fn bibtex_roundtrips_in_unicode_and_latex() {
    roundtrip(NASTY, Format::Bibtex, Format::Bibtex, Encoding::Unicode);
    roundtrip(NASTY, Format::Bibtex, Format::Bibtex, Encoding::Latex);
    roundtrip(NASTY, Format::Bibtex, Format::Biblatex, Encoding::Unicode);
}

#[test]
fn ris_roundtrips() {
    roundtrip(RIS, Format::Ris, Format::Ris, Encoding::Unicode);
}

#[test]
fn csl_json_roundtrips() {
    roundtrip(NASTY, Format::Bibtex, Format::CslJson, Encoding::Unicode);
}

#[test]
fn sections_versions_and_editors_travel_through_csl_json_and_bibtex() {
    let (_dir, store) = store();
    let csl = r#"[{"id":"a","type":"article-newspaper","title":"Story","container-title":"The Daily","section":"Science"},
      {"id":"b","type":"software","title":"Tool","version":"2.1.0"},
      {"id":"c","type":"chapter","title":"Chapter","container-title":"Handbook","author":[{"family":"Doe","given":"Jane"}],"editor":[{"family":"Roe","given":"Ann"}]}]"#;
    let report = import_all(&store, csl, Format::CslJson);
    assert_eq!(report.added, 3);
    let options = ExportOptions { notes: false, abstracts: true, files: false, keywords: true, encoding: Encoding::Unicode };
    let (written, _) = export::export(&store, &Scope::default(), Format::CslJson, &options).unwrap();
    let items: Json = serde_json::from_str(&written).unwrap();
    let find = |title: &str| items.as_array().unwrap().iter().find(|i| i["title"] == title).unwrap().clone();
    assert_eq!(find("Story")["section"], "Science");
    assert_eq!(find("Tool")["version"], "2.1.0");
    assert_eq!(find("Chapter")["editor"][0]["family"], "Roe");
    let (bib, _) = export::export(&store, &Scope::default(), Format::Biblatex, &options).unwrap();
    assert!(bib.contains("version = {2.1.0}"), "{bib}");
    let parsed = parse(&bib, Format::Biblatex, &|_, _| {}).unwrap();
    let tool = parsed.records.iter().find(|r| r.title() == "Tool").unwrap();
    assert_eq!(tool.source.fields.get("version").and_then(Json::as_str), Some("2.1.0"));
}

#[test]
fn csv_roundtrips() {
    roundtrip(RIS, Format::Ris, Format::Csv, Encoding::Unicode);
}

#[test]
fn endnote_xml_roundtrips() {
    roundtrip(ENDNOTE_XML, Format::EndnoteXml, Format::EndnoteXml, Encoding::Unicode);
    roundtrip(RIS, Format::Ris, Format::EndnoteXml, Encoding::Unicode);
    roundtrip(ENW, Format::EndnoteTagged, Format::EndnoteXml, Encoding::Unicode);
}

#[test]
fn endnote_tagged_roundtrips() {
    roundtrip(ENW, Format::EndnoteTagged, Format::EndnoteTagged, Encoding::Unicode);
    roundtrip(RIS, Format::Ris, Format::EndnoteTagged, Encoding::Unicode);
    roundtrip(ENDNOTE_XML, Format::EndnoteXml, Format::EndnoteTagged, Encoding::Unicode);
}

#[test]
fn endnote_files_read_as_expected() {
    let text = |r: &Record, f: &str| r.source.fields.get(f).and_then(Json::as_str).map(String::from);
    for (file, format) in [(ENDNOTE_XML, Format::EndnoteXml), (ENW, Format::EndnoteTagged)] {
        let parsed = parse(file, format, &|_, _| {}).unwrap();
        assert!(parsed.warnings.is_empty(), "{:?}", parsed.warnings);
        assert_eq!(parsed.records.len(), 4);
        let article = &parsed.records[0];
        assert_eq!(text(article, "itemType").as_deref(), Some("article"));
        assert!(article.title().starts_with("Health information") && article.title().ends_with("dietary choices"), "{}", article.title());
        assert_eq!(article.source.creators.len(), 3);
        assert_eq!(article.source.creators[0].family.as_deref(), Some("Palma"));
        assert_eq!(article.source.creators[2].literal.as_deref(), Some("World Health Organization"));
        assert_eq!(text(article, "containerTitle").as_deref(), Some("Journal of Health Economics"));
        assert_eq!(text(article, "containerShort").as_deref(), Some("J Health Econ"));
        assert_eq!(text(article, "date").as_deref(), Some("2022-03-15"));
        assert_eq!((text(article, "volume").as_deref(), text(article, "issue").as_deref()), (Some("81"), Some("2")));
        assert_eq!(text(article, "issn").as_deref(), Some("0167-6296"));
        assert_eq!(text(article, "isbn"), None);
        assert_eq!(text(article, "doi").as_deref(), Some("10.1016/j.jhealeco.2021.102565"));
        assert_eq!(text(article, "pmid").as_deref(), Some("35000001"));
        assert_eq!(text(article, "pmcid").as_deref(), Some("PMC7654321"));
        assert_eq!(text(article, "citationKey").as_deref(), Some("palma2022"));
        assert_eq!(article.source.tags, ["nutrition", "labels"]);
        assert_eq!(text(&parsed.records[1], "isbn").as_deref(), Some("978-0-201-03801-3"));
        let chapter = &parsed.records[2];
        assert_eq!(text(chapter, "itemType").as_deref(), Some("chapter"));
        assert_eq!(text(chapter, "containerTitle").as_deref(), Some("A Book of Chapters"));
        assert_eq!(text(chapter, "series").as_deref(), Some("A Series"));
        assert!(chapter.source.creators.iter().any(|c| c.role == "editor" && c.family.as_deref() == Some("Editor")));
        let thesis = &parsed.records[3];
        assert_eq!(text(thesis, "institution").as_deref(), Some("Technische Universität München"));
        assert_eq!(text(thesis, "genre").as_deref(), Some("PhD thesis"));
    }
}

#[test]
fn endnote_xml_is_written_the_way_endnote_reads_it() {
    let (_dir, store) = store();
    import_all(&store, ENDNOTE_XML, Format::EndnoteXml);
    let (written, count) = export::export(&store, &Scope::default(), Format::EndnoteXml, &ExportOptions::default()).unwrap();
    assert_eq!(count, 4);
    assert!(written.starts_with("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<xml><records>\n<record>"), "{written}");
    assert!(written.trim_end().ends_with("</records></xml>"));
    assert!(written.contains("<ref-type name=\"Journal Article\">17</ref-type>"));
    assert!(written.contains("<ref-type name=\"Book Section\">5</ref-type>"));
    assert!(written.contains("<author>World Health Organization,</author>"));
    assert!(written.contains("<periodical><full-title>Journal of Health Economics</full-title><abbr-1>J Health Econ</abbr-1></periodical>"));
    assert!(written.contains("<dates><year>2022</year><pub-dates><date>Mar 15</date></pub-dates></dates>"));
    assert!(written.contains("<abstract>An abstract with 5 &lt; 6.</abstract>"));
    assert!(written.contains("<accession-num>35000001</accession-num>") && written.contains("<custom2>PMC7654321</custom2>"));
    // The children of a record come in the DTD's order.
    let record = written.split("</record>").find(|r| r.contains("Journal Article")).unwrap();
    let at = |tag: &str| record.find(&format!("<{tag}")).unwrap_or_else(|| panic!("{tag} missing"));
    let order = ["database", "source-app", "rec-number", "ref-type", "contributors", "titles", "periodical", "pages", "volume", "number", "keywords", "dates", "isbn", "accession-num", "electronic-resource-num", "abstract", "label", "remote-database-provider", "language", "urls", "custom2"];
    assert!(order.windows(2).all(|pair| at(pair[0]) < at(pair[1])), "{record}");
}

#[test]
fn medline_reads_into_the_library() {
    let text = |r: &Record, f: &str| r.source.fields.get(f).and_then(Json::as_str).map(String::from);
    assert_eq!(key_biblio::detect(NBIB, Some("pubmed-set.txt")), Some(Format::Medline));
    assert_eq!(key_biblio::detect("", Some("pubmed.nbib")), Some(Format::Medline));
    let parsed = import::read(NBIB, Some("pubmed.nbib"), None, &|_, _| {}).unwrap();
    assert_eq!(parsed.format, Format::Medline);
    assert_eq!(parsed.records.len(), 2);
    let article = &parsed.records[0];
    assert_eq!(text(article, "title").as_deref(), Some("Health information and dietary choices: evidence from a field experiment."));
    assert_eq!(text(article, "itemType").as_deref(), Some("article"));
    assert_eq!(text(article, "containerTitle").as_deref(), Some("Journal of health economics"));
    assert_eq!(text(article, "containerShort").as_deref(), Some("J Health Econ"));
    assert_eq!(text(article, "date").as_deref(), Some("2022-03-15"));
    assert_eq!(text(article, "doi").as_deref(), Some("10.1016/j.jhealeco.2021.102565"));
    assert_eq!(text(article, "issn").as_deref(), Some("1879-1646"));
    assert_eq!(text(article, "pmid").as_deref(), Some("35000001"));
    assert_eq!(text(article, "pmcid").as_deref(), Some("PMC7654321"));
    assert!(text(article, "abstract").unwrap().ends_with("spans more than one line."));
    assert_eq!(article.source.creators.iter().map(|c| c.family.clone().or(c.literal.clone()).unwrap()).collect::<Vec<_>>(), ["Palma", "Huseynov", "Label Study Group"]);
    assert_eq!(article.source.tags, ["Food Labeling", "Humans", "nutrition"]);
    assert_eq!(article.source.properties.get("medline.PT").and_then(Json::as_str), Some("Journal Article; Randomized Controlled Trial"));
    assert_eq!(text(&parsed.records[1], "itemType").as_deref(), Some("preprint"));
    assert_eq!(text(&parsed.records[1], "date").as_deref(), Some("2021"));
    let (_dir, store) = store();
    assert_eq!(import_all(&store, NBIB, Format::Medline).added, 2);
    // What PubMed gave goes out again in the formats Key writes; MEDLINE itself is read only.
    let (ris, _) = export::export(&store, &Scope::default(), Format::Ris, &ExportOptions::default()).unwrap();
    let back = parse(&ris, Format::Ris, &|_, _| {}).unwrap();
    assert!(back.records.iter().any(|r| text(r, "doi").as_deref() == Some("10.1016/j.jhealeco.2021.102565")));
    let refused = export::export(&store, &Scope::default(), Format::Medline, &ExportOptions::default()).unwrap_err();
    assert_eq!(refused, "PubMed (MEDLINE) can be imported but not exported");
}

#[test]
fn mods_reads_into_the_library() {
    let text = |r: &Record, f: &str| r.source.fields.get(f).and_then(Json::as_str).map(String::from);
    assert_eq!(key_biblio::detect(MODS, Some("export.xml")), Some(Format::Mods));
    assert_eq!(key_biblio::detect(ENDNOTE_XML, Some("export.xml")), Some(Format::EndnoteXml));
    let parsed = import::read(MODS, Some("export.xml"), None, &|_, _| {}).unwrap();
    assert_eq!(parsed.records.len(), 4);
    let article = &parsed.records[0];
    assert_eq!(text(article, "itemType").as_deref(), Some("article"));
    assert_eq!(text(article, "title").as_deref(), Some("Health information and dietary choices"));
    assert_eq!(text(article, "shortTitle").as_deref(), Some("Health information"));
    assert_eq!(text(article, "containerTitle").as_deref(), Some("Journal of Health Economics"));
    assert_eq!(text(article, "containerShort").as_deref(), Some("J Health Econ"));
    assert_eq!((text(article, "volume").as_deref(), text(article, "issue").as_deref(), text(article, "pages").as_deref()), (Some("81"), Some("2"), Some("102565")));
    assert_eq!(text(article, "date").as_deref(), Some("2022-03-15"));
    assert_eq!(text(article, "issn").as_deref(), Some("0167-6296"));
    assert_eq!(text(article, "doi").as_deref(), Some("10.1016/j.jhealeco.2021.102565"));
    assert_eq!(text(article, "url").as_deref(), Some("https://example.org/a"));
    assert_eq!(text(article, "accessed").as_deref(), Some("2022-04-01"));
    assert_eq!(text(article, "citationKey").as_deref(), Some("palma2022"));
    assert_eq!(text(article, "abstract").as_deref(), Some("An abstract with 5 < 6."));
    assert_eq!(article.source.creators[2].literal.as_deref(), Some("World Health Organization"));
    assert_eq!(article.source.tags, ["nutrition", "labels"]);
    assert_eq!(article.notes, ["A reader's note."]);
    let book = &parsed.records[1];
    assert_eq!(text(book, "itemType").as_deref(), Some("book"));
    assert_eq!(text(book, "title").as_deref(), Some("The Art of Computer Programming"));
    assert_eq!((book.source.creators[0].family.as_deref(), book.source.creators[0].given.as_deref()), (Some("Knuth"), Some("Donald E.")));
    assert_eq!(text(book, "place").as_deref(), Some("Reading, MA"));
    assert_eq!(text(book, "citationKey").as_deref(), Some("knuth1968"));
    let chapter = &parsed.records[2];
    assert_eq!(text(chapter, "itemType").as_deref(), Some("chapter"));
    assert_eq!(text(chapter, "containerTitle").as_deref(), Some("A Book of Chapters"));
    assert_eq!(text(chapter, "pages").as_deref(), Some("5-25"));
    assert_eq!(text(chapter, "series").as_deref(), Some("A Series"));
    assert_eq!(text(chapter, "publisher").as_deref(), Some("Press"));
    assert_eq!(text(chapter, "date").as_deref(), Some("2010"));
    assert!(chapter.source.creators.iter().any(|c| c.role == "editor" && c.family.as_deref() == Some("Editor")));
    let thesis = &parsed.records[3];
    assert_eq!(text(thesis, "itemType").as_deref(), Some("thesis"));
    assert_eq!(text(thesis, "institution").as_deref(), Some("Technische Universität München"));
    assert_eq!(text(thesis, "date").as_deref(), Some("2015-06-01"));
    assert_eq!(text(thesis, "genre").as_deref(), Some("Ph.D. thesis"));
    // Into the library and out again as BibTeX with nothing the summary compares lost.
    roundtrip(MODS, Format::Mods, Format::Biblatex, Encoding::Unicode);
}

#[test]
fn formats_are_told_apart() {
    assert_eq!(key_biblio::detect(ENW, None), Some(Format::EndnoteTagged));
    assert_eq!(key_biblio::detect("", Some("scholar.enw")), Some(Format::EndnoteTagged));
    assert_eq!(key_biblio::detect(NBIB, None), Some(Format::Medline));
    assert_eq!(key_biblio::detect(RIS, None), Some(Format::Ris));
    assert_eq!(key_biblio::detect(NASTY, None), Some(Format::Bibtex));
    for format in [Format::Bibtex, Format::Biblatex, Format::Ris, Format::CslJson, Format::Csv, Format::Tsv, Format::EndnoteXml, Format::EndnoteTagged] {
        assert!(format.can_export(), "{format:?}");
    }
    assert!(!Format::Medline.can_export() && !Format::Mods.can_export());
    assert_eq!(serde_json::to_value([Format::EndnoteXml, Format::EndnoteTagged, Format::Medline, Format::Mods]).unwrap(), json!(["endnote-xml", "endnote-tagged", "medline", "mods"]));
}

#[test]
fn duplicates_are_skipped_and_imports_undo() {
    let (_dir, store) = store();
    let first = import_all(&store, NASTY, Format::Bibtex);
    assert_eq!(first.added, 9);
    // Again: the ones with identifiers are exact duplicates, the rest possible ones.
    let second = import_all(&store, NASTY, Format::Bibtex);
    assert_eq!(second.skipped, 4, "{second:?}");
    assert_eq!(second.flagged.len(), 5);
    // Keys stay unique: the second copies got suffixes.
    let keys: Vec<String> = export::sources(&store, &Scope::default()).unwrap().iter().filter_map(|s| s.field("citationKey").map(String::from)).collect();
    let mut unique = keys.clone();
    unique.sort();
    unique.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
    assert_eq!(unique.len(), keys.len());
    assert!(keys.iter().any(|k| k == "Smith2020a"));
    import::undo(&store, &second.id).unwrap();
    assert_eq!(export::sources(&store, &Scope::default()).unwrap().len(), 9);
    // Pinned imported keys survive regeneration of the pattern.
    store.set_citation_key_pattern("auth.lower + year", true).unwrap();
    let source = export::sources(&store, &Scope::default()).unwrap().into_iter().find(|s| s.title().starts_with("Quantisierung")).unwrap();
    assert_eq!(source.field("citationKey"), Some("schroedinger1926"));
    import::undo(&store, &first.id).unwrap();
    assert_eq!(export::sources(&store, &Scope::default()).unwrap().len(), 0);
    assert!(store.property_definitions().unwrap().iter().all(|d| !d["name"].as_str().unwrap().starts_with("bibtex.")));
}

#[test]
fn merge_fills_empty_fields_and_undo_restores() {
    let (_dir, store) = store();
    import_all(&store, "@article{a, title = {Only a title here please}, doi = {10.1/x}}", Format::Bibtex);
    let parsed = parse("@article{b, title = {Only a title here please}, doi = {10.1/X}, volume = {7}, keywords = {merged}}", Format::Bibtex, &|_, _| {}).unwrap();
    let options = ImportOptions { duplicates: DuplicatePolicy::Merge, ..Default::default() };
    let report = import::run(&store, parsed, &options, "merge", &|_| {}, &|_, _| Ok(())).unwrap();
    assert_eq!((report.added, report.merged), (0, 1));
    let source = &export::sources(&store, &Scope::default()).unwrap()[0];
    assert_eq!(source.field("volume"), Some("7"));
    assert_eq!(source.tags, ["merged"]);
    import::undo(&store, &report.id).unwrap();
    let source = &export::sources(&store, &Scope::default()).unwrap()[0];
    assert_eq!(source.field("volume"), None);
    assert!(source.tags.is_empty());
}

#[test]
fn quick_copy_formats() {
    let (_dir, store) = store();
    import_all(&store, NASTY, Format::Bibtex);
    let ids: Vec<String> = export::sources(&store, &Scope::default()).unwrap().iter().filter(|s| s.title().starts_with("Quantisierung") || s.title().starts_with("World")).map(|s| s.id.clone()).collect();
    let pandoc = export::quick_copy(&store, &ids, "pandoc").unwrap();
    assert!(pandoc.starts_with("[@") && pandoc.contains("@who2019") && pandoc.contains("; "), "{pandoc}");
    let latex = export::quick_copy(&store, &ids, "latex").unwrap();
    assert!(latex.starts_with("\\cite{") && latex.contains("schroedinger1926"));
    let bib = export::quick_copy(&store, &ids[..1], "bibtex").unwrap();
    assert!(bib.starts_with('@'));
    let ris = export::quick_copy(&store, &ids[..1], "ris").unwrap();
    assert!(ris.starts_with("TY  - "));
}

#[test]
fn large_files_stay_fast() {
    let mut text = String::new();
    for i in 0..12_000 {
        text.push_str(&format!(
            // Mostly distinct family names, as in a real library (people sharing one are
            // compared for merge suggestions as each source is added).
            "@article{{k{i},\n  author = {{M{{\\\"u}}ller{}, J{i} and Smith, A. and others}},\n  title = {{A study of {{DNA}} number {i} in $\\alpha$ cells}},\n  journal = {{Journal {}}},\n  year = {{{}}},\n  doi = {{10.1000/{i}}},\n  keywords = {{one, two}},\n}}\n\n",
            i % 4000,
            i % 50,
            1990 + i % 30
        ));
    }
    let start = Instant::now();
    let parsed = parse(&text, Format::Bibtex, &|_, _| {}).unwrap();
    let parse_time = start.elapsed();
    assert_eq!(parsed.records.len(), 12_000);
    assert!(parse_time.as_secs_f64() < 5.0, "parse took {parse_time:?}");
    let (_dir, store) = store();
    let start = Instant::now();
    let report = import::run(&store, parsed, &ImportOptions::default(), "large", &|_| {},&|_, _| Ok(())).unwrap();
    let import_time = start.elapsed();
    assert_eq!(report.added, 12_000);
    let start = Instant::now();
    let (written, _) = export::export(&store, &Scope::default(), Format::Bibtex, &ExportOptions::default()).unwrap();
    let export_time = start.elapsed();
    assert!(written.len() > 1_000_000);
    eprintln!("12k entries: parse {parse_time:?}, import {import_time:?}, export {export_time:?}");
    assert!(import_time.as_secs_f64() < 120.0);
}

#[test]
fn an_import_can_take_only_the_entries_with_given_keys() {
    let text = "@article{doe2020, title={Wanted one}, author={Doe, Jane}, year={2020}}\n@book{roe2019, title={Not wanted}, author={Roe, Rick}, year={2019}}\n@misc{poe2021, title={Wanted two}, year={2021}}\n";
    let (_dir, store) = store();
    let options = ImportOptions { keys: vec!["poe2021".into(), "doe2020".into(), "absent".into()], ..Default::default() };
    let parsed = parse(text, Format::Bibtex, &|_, _| {}).unwrap();
    let preview = import::preview(&store, &parsed, &options).unwrap();
    assert_eq!(preview.total, 2);
    let report = import::run(&store, parsed, &options, "keys", &|_| {}, &|_, _| Ok(())).unwrap();
    assert_eq!((report.total, report.added), (2, 2));
    let sources = store.list_sources(&key_store::ListQuery::default()).unwrap().items;
    let mut titles: Vec<&str> = sources.iter().map(|s| s.title()).collect();
    titles.sort();
    assert_eq!(titles, ["Wanted one", "Wanted two"]);
    // The document's keys stay the sources' keys, so its citations resolve now.
    let keys: Vec<&str> = sources.iter().filter_map(|s| s.field("citationKey")).collect();
    assert!(keys.contains(&"doe2020") && keys.contains(&"poe2021"), "{keys:?}");
}
