//! org.key.ereader over a real workspace store: KOReader metadata of both formats (and its JSON
//! export) is read, matched to library sources and imported as anchored annotations; importing
//! again adds nothing; a book with no source is reported with the closest titles; Send to device
//! copies a book with a clean name and never writes outside the chosen folder.
use key_ereader::koreader::{self, partial_md5};
use key_ereader::{Ereader, device};
use key_plugin::{Host, Instance, Plugins, Service, ServiceError, Store};
use serde_json::{Value as Json, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");

/// PDFium's text for the PDF "printing" the highlights are found in: the quote is on page 1.
fn pdf_text() -> Service {
    Arc::new(|method: &str, args: &Json| -> Result<Json, ServiceError> {
        match method {
            "open" => Ok(json!({"id": "d", "pages": 2})),
            "page" => {
                let page = args["page"].as_u64().unwrap();
                let words = if page == 0 { "Front matter." } else { "Methods: we sample forty sites." };
                Ok(json!({"page": page, "chars": words.chars().enumerate().map(|(i, c)| json!({"value": c.to_string(), "bounds": [i, 0, i + 1, 10]})).collect::<Vec<_>>()}))
            }
            _ => Ok(Json::Null),
        }
    })
}

struct Library {
    _dir: tempfile::TempDir,
    root: PathBuf,
    store: Store,
    pdf: String,
    epub: String,
    plain: String,
    books: PathBuf,
}

/// A workspace with a PDF, an EPUB and a reference without a file, and the KOReader fixtures
/// copied beside it with the PDF's checksum filled in.
fn library() -> Library {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().to_path_buf();
    let store = Store::open(root.join("ws")).unwrap();
    let pdf_file = root.join("walker-2020.pdf");
    let bytes: Vec<u8> = b"%PDF-1.7\n".iter().copied().chain((0..6000u32).map(|i| (i % 251) as u8)).collect();
    std::fs::write(&pdf_file, &bytes).unwrap();
    let epub_file = root.join("remembering.epub");
    std::fs::write(&epub_file, b"PK\x03\x04 an epub").unwrap();
    let insert = |v: Json| store.insert_source(serde_json::from_value(v).unwrap()).unwrap().id;
    let pdf = insert(json!({"kind":"pdf","title":"Why We Sleep Well","year":2020,"creators":[{"family":"Walker","given":"Ada","role":"author"}],"filePath":pdf_file}));
    let epub = insert(json!({"kind":"reference","title":"Remembering Old Places","filePath":epub_file}));
    let plain = insert(json!({"kind":"reference","title":"A paper with no file"}));

    let books = root.join("books");
    for (from, to) in [("Sleep Book.sdr/metadata.pdf.lua", "Sleep Book.sdr/metadata.pdf.lua"), ("Old Book.sdr/metadata.epub.lua", "Old Book.sdr/metadata.epub.lua"), ("Old Book.sdr/metadata.epub.lua", "Old Book.sdr/metadata.epub.lua.old")] {
        let text = std::fs::read_to_string(Path::new(FIXTURES).join(from)).unwrap().replace("@CHECKSUM@", &partial_md5(&pdf_file).unwrap());
        let to = books.join(to);
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();
        std::fs::write(to, text).unwrap();
    }
    Library { _dir: dir, root, store, pdf, epub, plain, books }
}

#[test]
fn reads_both_metadata_formats_and_the_export() {
    let lib = library();
    let new = koreader::read_file(&lib.books.join("Sleep Book.sdr/metadata.pdf.lua")).unwrap().remove(0);
    assert_eq!((new.title.as_deref(), new.authors.as_deref(), new.file.as_deref()), (Some("Why We Sleep Well"), Some("Ada Walker"), Some("/mnt/onboard/Books/Sleep Book.pdf")));
    assert_eq!((new.highlights.len(), new.skipped), (2, 1), "the bookmark is left out");
    let first = &new.highlights[0];
    assert_eq!(first.text, "we sample forty sites");
    assert_eq!(first.note.as_deref(), Some("Check the \"forty\" sites\nagainst table 2"));
    assert_eq!((first.chapter.as_deref(), first.page, first.pdf_page()), (Some("Methods"), Some(2), Some(1)));
    assert_eq!(first.pos0.as_ref().unwrap()["x"], json!(120.5));
    assert_eq!((first.color.as_deref(), first.drawer.as_deref(), first.datetime.as_deref()), (Some("green"), Some("lighten"), Some("2025-03-04 10:11:12")));

    let old = koreader::read_file(&lib.books.join("Old Book.sdr/metadata.epub.lua")).unwrap().remove(0);
    assert_eq!(old.title.as_deref(), Some("Remembering: An Old Book"));
    assert_eq!(old.highlights.iter().map(|h| (h.text.as_str(), h.page, h.note.as_deref(), h.drawer.as_deref())).collect::<Vec<_>>(), [
        ("Memory is rebuilt every time", Some(12), Some("Compare with Bartlett 1932"), Some("lighten")),
        // KOReader's generated "Page 41 … @ time" is not a note.
        ("sleep spindles", Some(41), None, Some("strikeout")),
    ]);
    assert_eq!(old.skipped, 1, "the plain bookmark is left out");
    assert_eq!(old.highlights[0].pos0, Some(json!("/body/DocFragment[3]/body/p[2]/text().0")));

    let export = koreader::read_file(&Path::new(FIXTURES).join("export.json")).unwrap();
    assert_eq!((export.len(), export[0].highlights.len(), export[0].skipped), (1, 1, 1));
    assert_eq!((export[0].highlights[0].note.as_deref(), export[0].authors.as_deref()), (Some("Check"), Some("Ada Walker")));

    // A folder of books finds each .sdr's metadata, not the .old backup.
    let found = koreader::metadata_files(&lib.books, 100).unwrap();
    assert_eq!(found.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect::<Vec<_>>(), ["metadata.epub.lua", "metadata.pdf.lua"]);
}

#[test]
fn imports_anchored_annotations_once_and_reports_unmatched_books() {
    let lib = library();
    let plugin = Ereader::new(lib.store.clone(), Some(pdf_text()));
    let reply = plugin.dispatch("ereader_koreader_import", &json!({"path": lib.books})).unwrap().unwrap();
    assert_eq!((reply["added"].as_u64(), reply["unmatched"].as_u64()), (Some(2), Some(1)));
    let books = reply["books"].as_array().unwrap();
    let sleep = books.iter().find(|b| b["book"]["title"] == "Why We Sleep Well").unwrap();
    assert_eq!((sleep["source"]["id"].as_str(), sleep["matchedBy"].as_str()), (Some(lib.pdf.as_str()), Some("checksum")));
    assert_eq!(sleep["result"], json!({"added": 2, "alreadyThere": 0, "anchored": 1, "approximate": 0, "byQuoteOnly": 1, "skipped": 1}));
    let old = books.iter().find(|b| b["book"]["title"] == "Remembering: An Old Book").unwrap();
    assert_eq!(old["source"], Json::Null);
    assert_eq!(old["candidates"], json!([{"id": lib.epub, "title": "Remembering Old Places"}]));

    let stored = lib.store.annotations(&lib.pdf).unwrap();
    assert_eq!(stored.len(), 2);
    let found = stored.iter().find(|a| a["text"] == "we sample forty sites").unwrap();
    assert_eq!((found["kind"].as_str(), found["color"].as_str(), found["v"].as_u64()), (Some("highlight"), Some("green"), Some(2)));
    assert_eq!(found["anchor"]["kind"], "pdf-text");
    assert_eq!(found["range"], json!({"start": {"page": 1, "index": 9}, "end": {"page": 1, "index": 29}}));
    assert_eq!(found["comment"], "Check the \"forty\" sites\nagainst table 2");
    assert_eq!((found["createdAt"].as_str(), found["koreader"]["chapter"].as_str()), (Some("2025-03-04T10:11:12"), Some("Methods")));
    let lost = stored.iter().find(|a| a["text"] == "a sentence the printing lost").unwrap();
    assert_eq!((lost["kind"].as_str(), lost["color"].as_str(), lost["anchor"]["kind"].as_str()), (Some("underline"), Some("pink"), Some("text-quote")));
    assert!(lost["id"].as_str().unwrap().starts_with("koreader-"));

    // Again: nothing new, and an edit made in Key stays.
    let mut edited = found.clone();
    edited["comment"] = json!("edited in Key");
    lib.store.apply_annotations(&lib.pdf, &[edited], &[]).unwrap();
    let again = plugin.dispatch("ereader_koreader_import", &json!({"path": lib.books.join("Sleep Book.sdr")})).unwrap().unwrap();
    assert_eq!(again["books"][0]["result"]["added"], 0);
    assert_eq!(again["books"][0]["result"]["alreadyThere"], 2);
    let stored = lib.store.annotations(&lib.pdf).unwrap();
    assert_eq!(stored.len(), 2);
    assert!(stored.iter().any(|a| a["comment"] == "edited in Key"));

    // The person chooses the source for the unmatched book: quote anchors (it is no PDF).
    let chosen = plugin.dispatch("ereader_koreader_import", &json!({"path": lib.books.join("Old Book.sdr/metadata.epub.lua"), "sourceId": lib.epub})).unwrap().unwrap();
    assert_eq!((chosen["books"][0]["matchedBy"].as_str(), chosen["added"].as_u64()), (Some("chosen"), Some(2)));
    let epub = lib.store.annotations(&lib.epub).unwrap();
    assert!(epub.iter().all(|a| a["anchor"]["kind"] == "text-quote"));
    assert!(epub.iter().any(|a| a["kind"] == "strike" && a["text"] == "sleep spindles"));
    // One book only into a chosen source.
    assert!(plugin.dispatch("ereader_koreader_import", &json!({"path": lib.books, "sourceId": lib.epub})).unwrap().is_err());
    // Not KOReader's.
    let junk = lib.root.join("junk.lua");
    std::fs::write(&junk, "return os.execute('touch pwned')").unwrap();
    assert!(plugin.dispatch("ereader_koreader_import", &json!({"path": junk})).unwrap().unwrap_err().contains("could not be read"));
    assert!(!lib.root.join("pwned").exists());
}

#[test]
fn a_pdf_without_page_text_keeps_quote_anchors() {
    let lib = library();
    let plugin = Ereader::new(lib.store.clone(), None);
    let reply = plugin.dispatch("ereader_koreader_import", &json!({"path": lib.books.join("Sleep Book.sdr")})).unwrap().unwrap();
    let result = &reply["books"][0]["result"];
    assert_eq!((result["added"].as_u64(), result["byQuoteOnly"].as_u64()), (Some(2), Some(2)));
    assert!(result["pageTextError"].is_string());
}

#[test]
fn sends_a_book_with_a_clean_name_and_stays_in_the_folder() {
    let lib = library();
    let plugin = Ereader::new(lib.store.clone(), None);
    assert!(plugin.dispatch("ereader_device_send", &json!({"sources": [lib.pdf]})).unwrap().unwrap_err().contains("Choose the device folder"));
    assert!(plugin.dispatch("ereader_device_set_folder", &json!({"folder": "relative/folder"})).unwrap().is_err());
    assert!(plugin.dispatch("ereader_device_set_folder", &json!({"folder": lib.root.join("missing")})).unwrap().is_err());
    let folder = lib.root.join("Dropbox/Boox");
    std::fs::create_dir_all(&folder).unwrap();
    let set = plugin.dispatch("ereader_device_set_folder", &json!({"folder": folder})).unwrap().unwrap();
    let real = folder.canonicalize().unwrap();
    assert_eq!(set["folder"].as_str(), Some(real.to_string_lossy().as_ref()));
    assert_eq!(plugin.dispatch("ereader_device_folder", &json!({})).unwrap().unwrap(), set);

    let sent = plugin.dispatch("ereader_device_send", &json!({"sources": [lib.pdf, lib.plain]})).unwrap().unwrap();
    let path = real.join("Walker - 2020 - Why We Sleep Well.pdf");
    assert_eq!(sent["sent"], json!([{"sourceId": lib.pdf, "title": "Why We Sleep Well", "path": path.to_string_lossy(), "copied": true}]));
    assert_eq!(sent["skipped"][0]["sourceId"], json!(lib.plain));
    assert_eq!(std::fs::read(&path).unwrap(), std::fs::read(lib.root.join("walker-2020.pdf")).unwrap());
    assert_eq!(std::fs::read_dir(&real).unwrap().count(), 1, "no partial file left behind");
    // Again: the same file is there.
    let again = plugin.dispatch("ereader_device_send", &json!({"sources": [lib.pdf]})).unwrap().unwrap();
    assert_eq!(again["sent"][0]["copied"], false);
    // A changed file replaces what was sent; another book of that name is kept.
    std::fs::write(lib.root.join("walker-2020.pdf"), b"%PDF new printing").unwrap();
    plugin.dispatch("ereader_device_send", &json!({"sources": [lib.pdf]})).unwrap().unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"%PDF new printing");
    assert_eq!(std::fs::read_dir(&real).unwrap().count(), 1);
    std::fs::write(&path, b"someone else's book").unwrap();
    let other = plugin.dispatch("ereader_device_send", &json!({"sources": [lib.pdf]})).unwrap().unwrap();
    assert_eq!(other["sent"][0]["path"].as_str().unwrap(), real.join("Walker - 2020 - Why We Sleep Well.pdf").to_string_lossy());
    // Another book with the same name is numbered, and the first stays.
    let twin_file = lib.root.join("twin.pdf");
    std::fs::write(&twin_file, b"%PDF the other edition").unwrap();
    let twin = lib.store.insert_source(serde_json::from_value(json!({"kind":"pdf","title":"Why We Sleep Well","year":2020,"creators":[{"family":"Walker","role":"author"}],"filePath":twin_file})).unwrap()).unwrap().id;
    let numbered = plugin.dispatch("ereader_device_send", &json!({"sources": [twin]})).unwrap().unwrap();
    assert_eq!(numbered["sent"][0]["path"].as_str().unwrap(), real.join("Walker - 2020 - Why We Sleep Well 2.pdf").to_string_lossy());
    assert_eq!(std::fs::read(&path).unwrap(), b"%PDF new printing");

    // Names: cleaned, and never outside the folder.
    assert_eq!(device::clean("a/b\\c: d?*\"<>|\u{7}.. "), "a b c d");
    assert_eq!(device::clean("..hidden"), "hidden");
    for bad in ["../escape.pdf", "sub/file.pdf", "/etc/passwd", "..", ".", ""] {
        assert!(device::target_in(&real, bad).is_err(), "{bad}");
    }
    assert_eq!(device::target_in(&real, "ok.pdf").unwrap(), real.join("ok.pdf"));
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(lib.root.join("outside.pdf"), real.join("link.pdf")).unwrap();
        assert!(device::target_in(&real, "link.pdf").is_err());
    }
    // The folder went away: nothing is written anywhere else.
    std::fs::remove_dir_all(&folder).unwrap();
    assert!(plugin.dispatch("ereader_device_send", &json!({"sources": [lib.pdf]})).unwrap().unwrap_err().contains("not there"));
}

#[test]
fn the_manifest_routes_every_action() {
    let lib = library();
    let plugins = Plugins::new(vec![key_ereader::plugin()], Host::new(lib.store.clone()));
    for (action, params, command) in [
        ("ereader.koreader.import", json!({"path": "/x"}), "ereader_koreader_import"),
        ("ereader.device.folder", json!({}), "ereader_device_folder"),
        ("ereader.device.setFolder", json!({"folder": null}), "ereader_device_set_folder"),
        ("ereader.device.send", json!({"sources": ["a"]}), "ereader_device_send"),
    ] {
        let mut params = params;
        params["workspaceId"] = json!("w1");
        let prepared = plugins.prepare(action, params).unwrap().unwrap();
        assert_eq!(prepared.command, command);
    }
    assert!(plugins.prepare("ereader.device.send", json!({"workspaceId": "w1", "sources": ["a"], "extra": 1})).unwrap().is_err());
}
