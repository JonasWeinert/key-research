//! org.key.epub over a tiny book built here (a zip written in code): its package, spine and
//! table of contents; its chapters made safe; its text kept for search; and highlights' CFI and
//! quote anchors, stored and found again.
use key_epub::archive::Archive;
use key_epub::book::Book;
use key_epub::{Epub, Opened};
use key_plugin::Instance;
use key_store::Store;
use serde_json::{Value, json};
use std::io::Write;
use zip::write::SimpleFileOptions;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89";

fn epub(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, bytes) in files {
        zip.start_file(*name, stored).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

const CONTAINER: &str = r#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#;

const OPF: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>A Small Book</dc:title>
    <dc:creator>Austen, Jane</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="id">urn:isbn:9780000000002</dc:identifier>
    <dc:date>2001-05-01</dc:date>
    <dc:publisher>Key Press</dc:publisher>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="pic" href="img/pic.png" media-type="image/png"/>
  </manifest>
  <spine toc="ncx"><itemref idref="ch1"/><itemref idref="ch2"/></spine>
</package>"#;

const NAV: &str = r#"<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">Chapter One</a><ol><li><a href="text/ch1.xhtml#fox">The fox</a></li></ol></li><li><a href="text/ch2.xhtml#n1">Notes</a></li></ol></nav></body></html>"#;

const NCX: &str = r#"<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>
<navPoint id="a"><navLabel><text>From the NCX</text></navLabel><content src="text/ch1.xhtml"/></navPoint></navMap></ncx>"#;

const CH1: &str = r#"<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en"><head><title>One</title><link rel="stylesheet" href="https://evil.example/s.css"/><style>p{color:red}</style></head>
<body><h1 id="start">Chapter One</h1>
<p id="fox" onclick="steal()" style="background:url(https://evil.example/x)">The <em>quick</em> brown fox &amp; the dog.</p>
<script>alert(1)</script>
<p><img src="../img/pic.png" alt="A picture"/><img src="https://evil.example/track.png"/> <a href="ch2.xhtml#n1">to the note</a> <a href="javascript:alert(1)">bad</a> <a href="https://example.org/">out</a></p>
<iframe src="https://evil.example/"></iframe><form action="https://evil.example/"><input name="x"/></form>
</body></html>"#;

const CH2: &str = r#"<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h2 id="n1">Notes</h2><p>Second chapter text about lighthouses.</p></body></html>"#;

fn fixture() -> Vec<u8> {
    epub(&[
        ("mimetype", b"application/epub+zip"),
        ("META-INF/container.xml", CONTAINER.as_bytes()),
        ("OEBPS/content.opf", OPF.as_bytes()),
        ("OEBPS/nav.xhtml", NAV.as_bytes()),
        ("OEBPS/toc.ncx", NCX.as_bytes()),
        ("OEBPS/text/ch1.xhtml", CH1.as_bytes()),
        ("OEBPS/text/ch2.xhtml", CH2.as_bytes()),
        ("OEBPS/img/pic.png", PNG),
        ("../escape.txt", b"outside"),
    ])
}

#[test]
fn reads_the_package_spine_and_table_of_contents() {
    let book = Book::from_bytes(fixture()).unwrap();
    assert_eq!(book.metadata.title, "A Small Book");
    assert_eq!(book.metadata.creators, ["Austen, Jane"]);
    assert_eq!(book.metadata.isbn.as_deref(), Some("9780000000002"));
    assert_eq!(book.chapters.iter().map(|c| (c.idref.as_str(), c.path.as_str())).collect::<Vec<_>>(), [("ch1", "OEBPS/text/ch1.xhtml"), ("ch2", "OEBPS/text/ch2.xhtml")]);
    // The EPUB 3 navigation document wins over the NCX; entries know their place on the page.
    let toc: Vec<_> = book.toc.iter().map(|e| (e.title.as_str(), e.depth, e.chapter, e.target.as_str())).collect();
    assert_eq!(toc, [("Chapter One", 0, 0, "c0"), ("The fox", 1, 0, "c0-fox"), ("Notes", 0, 1, "c1-n1")]);
    let text = book.text();
    let fox = text.encode_utf16().count() - text[text.find("The quick").unwrap()..].encode_utf16().count();
    assert_eq!(book.toc[1].offset, fox);
    assert_eq!(book.toc[2].offset, book.chapters[1].start);
    assert_eq!(book.chapters.iter().map(|c| c.title.as_deref()).collect::<Vec<_>>(), [Some("Chapter One"), Some("Notes")]);
    // Without a navigation document, the NCX.
    let ncx_only = epub(&[
        ("META-INF/container.xml", CONTAINER.as_bytes()),
        ("OEBPS/content.opf", OPF.replace(r#" properties="nav""#, "").as_bytes()),
        ("OEBPS/toc.ncx", NCX.as_bytes()),
        ("OEBPS/text/ch1.xhtml", CH1.as_bytes()),
        ("OEBPS/text/ch2.xhtml", CH2.as_bytes()),
    ]);
    let book = Book::from_bytes(ncx_only).unwrap();
    assert_eq!(book.toc.iter().map(|e| e.title.as_str()).collect::<Vec<_>>(), ["From the NCX"]);
    assert!(Book::from_bytes(b"not a zip".to_vec()).is_err());
}

#[test]
fn chapters_are_sanitised() {
    let book = Book::from_bytes(fixture()).unwrap();
    let html = book.html();
    for banned in ["<script", "alert(", "onclick", "steal", "evil.example", "javascript:", "<iframe", "<form", "<input", "color:red", "style=\"background", "<link"] {
        assert!(!html.contains(banned), "{banned} is left in the page");
    }
    assert!(html.contains(r#"<section id="c0" class="key-chapter" data-epub-idref="ch1" lang="en">"#), "{html}");
    assert!(html.contains(r#"<p id="c0-fox">The <em>quick</em> brown fox &amp; the dog.</p>"#), "{html}");
    assert!(html.contains(r#"<img alt="A picture" src="data:image/png;base64,"#), "{html}");
    assert!(html.contains(r##"<a href="#c1-n1">to the note</a>"##));
    assert!(html.contains(r#"<a href="https://example.org/">out</a>"#));
    assert!(html.contains(r#"<a>bad</a>"#));
    assert_eq!(html.matches("<img").count(), 1, "the remote picture is gone");
    // The page's text is the chapters' text, nothing between them.
    assert_eq!(book.text(), format!("{}{}", chapter_text(&book, 0), chapter_text(&book, 1)));
    assert!(book.text().contains("Second chapter text about lighthouses."));
}

fn chapter_text(book: &Book, n: usize) -> String {
    let mut out = String::new();
    key_epub::sanitize::text_of(&book.chapters[n].nodes, &mut out);
    out
}

#[test]
fn the_zip_is_read_within_limits() {
    // A name outside the archive is never read; a large entry is refused.
    let mut zip = Archive::new(std::io::Cursor::new(fixture())).unwrap();
    assert!(!zip.contains("../escape.txt"));
    assert!(zip.read("../escape.txt").is_err());
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    writer.start_file("big.bin", SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)).unwrap();
    let chunk = vec![0u8; 1 << 20];
    for _ in 0..65 {
        writer.write_all(&chunk).unwrap();
    }
    let bomb = writer.finish().unwrap().into_inner();
    assert!(bomb.len() < 2 << 20, "deflated zeros are small");
    let mut zip = Archive::new(std::io::Cursor::new(bomb)).unwrap();
    assert!(zip.read("big.bin").unwrap_err().contains("too large"));
}

#[test]
fn cfi_and_quote_anchors_round_trip() {
    let book = Book::from_bytes(fixture()).unwrap();
    let text = book.text();
    let units: Vec<u16> = text.encode_utf16().collect();
    let at = |needle: &str| {
        let byte = text.find(needle).unwrap();
        let start = text[..byte].encode_utf16().count();
        (start, start + needle.encode_utf16().count())
    };
    for needle in ["quick", "quick brown", "Chapter One", "fox & the", "lighthouses", "to the note", "The quick brown fox"] {
        let (start, end) = at(needle);
        let anchor = book.anchor(start, end).unwrap();
        assert_eq!(anchor["kind"], "epub-cfi");
        assert_eq!(anchor["quote"], needle);
        let cfi = anchor["cfi"].as_str().unwrap();
        assert!(cfi.starts_with("epubcfi(/6/"), "{cfi}");
        assert_eq!(book.resolve(cfi), Some((start, end)), "{needle}: {cfi}");
        assert_eq!(book.locate(&anchor, ""), Some((start, end)));
        assert_eq!(String::from_utf16_lossy(&units[start..end]), needle);
    }
    let (start, end) = at("quick");
    assert_eq!(book.cfi(start, end).unwrap(), "epubcfi(/6/2[ch1]!/4/4/2,/1:0,/1:5)");
    let (start, end) = at("lighthouses");
    assert!(book.cfi(start, end).unwrap().starts_with("epubcfi(/6/4[ch2]!/4/4,"));
    // A CFI that no longer finds its quote gives way to the quote.
    let mut moved = book.anchor(start, end).unwrap();
    moved["cfi"] = json!("epubcfi(/6/2[ch1]!/4/2,/1:0,/1:5)");
    assert_eq!(book.locate(&moved, ""), Some((start, end)));
    // A CFI of another reader's spine item, named by idref, still finds its chapter.
    assert_eq!(book.resolve("epubcfi(/6/8[ch2]!/4/4/1:0)").map(|r| r.0), Some(book.chapters[1].start + "Notes".len()));
    assert_eq!(book.resolve("epubcfi(/6/2[ch1]!/4/40/1:0)"), None);
}

fn library() -> (tempfile::TempDir, Store, String) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path().join("ws")).unwrap();
    let file = dir.path().join("a_small-book.epub");
    std::fs::write(&file, fixture()).unwrap();
    let id = store.insert_source(serde_json::from_value(json!({"kind": "epub", "itemType": "book", "title": "a small book", "filePath": file, "fileHash": "bookhash"})).unwrap()).unwrap().id;
    (dir, store, id)
}

#[test]
fn the_book_opens_and_its_text_is_kept_for_search() {
    let (_dir, store, id) = library();
    let woken = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let seen = woken.clone();
    let indexer: key_plugin::Service = std::sync::Arc::new(move |method: &str, args: &Value| {
        seen.lock().unwrap().push((method.to_string(), args.clone()));
        Ok(Value::Null)
    });
    let epub = Epub::new(store.clone(), Some(indexer));
    let opened = epub.dispatch("epub_book", &json!({ "id": id })).unwrap().unwrap();
    assert_eq!(opened["title"], "A Small Book");
    assert_eq!(opened["toc"].as_array().unwrap().len(), 3);
    assert_eq!(opened["chapters"][1]["target"], "c1");
    assert!(opened["html"].as_str().unwrap().contains("lighthouses"));
    assert_eq!(opened["kept"], false);
    epub.dispatch("epub_extract", &json!({ "id": id })).unwrap().unwrap();
    assert_eq!(epub.dispatch("epub_book", &json!({ "id": id })).unwrap().unwrap()["kept"], true);
    // The book's details fill in the source's (its title was its file name).
    let source = store.source(&id).unwrap().unwrap();
    assert_eq!(source.title(), "A Small Book");
    assert_eq!((source.creators[0].family.as_deref(), source.creators[0].given.as_deref()), (Some("Austen"), Some("Jane")));
    assert_eq!(source.field("publisher"), Some("Key Press"));
    // Its text by section, for key-index to chunk; the source is indexed again.
    let (engine, document) = store.extracted_text("bookhash").unwrap().unwrap();
    assert_eq!(engine, "epub");
    let sections = document["sections"].as_array().unwrap();
    assert_eq!(sections[0]["anchor"], "heading:c0-start");
    assert_eq!(sections[0]["heading"], "Chapter One");
    assert!(sections[0]["paragraphs"][0].as_str().unwrap().starts_with("The quick brown fox & the dog."));
    assert!(sections.iter().any(|s| s["anchor"] == "heading:c1-n1" && s["paragraphs"][0] == "Second chapter text about lighthouses."));
    assert!(woken.lock().unwrap().iter().any(|(m, a)| m == "prioritize" && a["keys"][0] == format!("source:{id}")));
    assert!(store.sources_awaiting_extraction("epub", 5).unwrap().is_empty());
    // The kept sections are searchable once chunked (as key-index chunks a document).
    let chunks: Vec<key_store::ChunkInput> = sections
        .iter()
        .flat_map(|s| s["paragraphs"].as_array().unwrap().iter().map(|p| key_store::ChunkInput { text: p.as_str().unwrap().into(), section: s["anchor"].as_str().map(String::from), kind: Some("paragraph".into()), ..Default::default() }))
        .collect();
    store.replace_chunks(&id, &chunks).unwrap();
    let found = store.search(&serde_json::from_value(json!({ "text": "lighthouses", "mode": "keyword" })).unwrap(), None).unwrap();
    let found = serde_json::to_value(found).unwrap();
    assert!(found.to_string().contains("lighthouses"), "{found}");
}

#[test]
fn highlights_keep_their_anchor_and_reading_mode_shows_them() {
    let (_dir, store, id) = library();
    let epub = Epub::new(store.clone(), None);
    let book = Book::from_bytes(fixture()).unwrap();
    let text = book.text();
    let start = text[..text.find("brown fox").unwrap()].encode_utf16().count();
    let anchor = epub.dispatch("epub_anchor", &json!({ "id": id, "start": start, "end": start + 9 })).unwrap().unwrap();
    // Stored as org.key.annotations stores any reader's highlight (validated, model v2).
    store.apply_annotations(&id, &[json!({ "id": "h1", "documentId": id, "text": "brown fox", "color": "orange", "anchor": anchor })], &[]).unwrap();
    let stored = store.annotations(&id).unwrap();
    assert_eq!(stored[0]["anchor"]["kind"], "epub-cfi");
    let resolved = epub.dispatch("epub_resolve", &json!({ "id": id, "cfi": stored[0]["anchor"]["cfi"] })).unwrap().unwrap();
    assert_eq!(resolved, json!({ "start": start, "end": start + 9 }));
    let resolved = epub.dispatch("epub_resolve", &json!({ "id": id, "anchor": stored[0]["anchor"] })).unwrap().unwrap();
    assert_eq!(resolved["start"], start);
    // Reading mode reflows the same page text, so its places are the page's.
    let opened = Opened::new(book.clone());
    assert_eq!(opened.reflow().fingerprint(), book.fingerprint());
    let reading = epub.dispatch("epub_reflow_document", &json!({ "id": id })).unwrap().unwrap();
    assert_eq!(reading["status"], "ready");
    let marks = reading["marks"].as_array().unwrap();
    assert!(marks.iter().any(|m| m["annotationId"] == "h1"), "{reading}");
    assert!(epub.dispatch("epub_book", &json!({ "id": "missing" })).unwrap().is_err());
}
