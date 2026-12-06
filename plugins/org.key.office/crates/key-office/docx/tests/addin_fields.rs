//! What Key's Word and LibreOffice add-ins insert (`cite.zoteroField`): a Zotero field in Word,
//! a Zotero reference mark in OpenDocument. Both open as Zotero's citations, with their works and
//! locators; in round-trip mode an edit goes back into the reference mark, which stays one.
//!
//! ```sh
//! cargo test --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-docx --test addin_fields
//! ```
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use key_office_docx::host::Core;
use key_office_docx::ipc::Memory;
use key_office_docx::render::{Renderer, Snapshots};
use serde_json::{Value, json};

fn core() -> (Core, Arc<Renderer>) {
    let snaps = Arc::new(Snapshots::default());
    let sink = Arc::new(Memory::default());
    let r = key_office_docx::render::start_renderer(snaps.clone(), sink.clone());
    (Core::new(snaps, r.clone(), sink), r)
}

fn call(c: &mut Core, cmd: &str, args: Value) -> Value {
    c.dispatch_safe(cmd, &args, &[]).map(|r| r.result).unwrap_or_else(|e| panic!("{cmd}: {e}"))
}

fn open(c: &mut Core, path: &Path, round_trip: bool) -> u64 {
    call(c, "doc.open", json!({"path": path.to_str().unwrap(), "roundTrip": round_trip}))["doc"].as_u64().unwrap()
}

fn list(c: &mut Core, d: u64) -> Vec<Value> {
    call(c, "cite.list", json!({"doc": d})).as_array().cloned().unwrap_or_default()
}

fn xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn dir() -> PathBuf {
    let d = std::env::temp_dir().join(format!("key-addin-fields-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// A Word package with one paragraph holding `code`'s field showing `text`.
fn docx_with_field(path: &Path, code: &str, text: &str) {
    let body = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">Sleep helps </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">{}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>{}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t>.</w:t></w:r></w:p></w:body></w:document>"#,
        xml(code),
        xml(text)
    );
    let parts = [
        ("[Content_Types].xml", r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#.to_string()),
        ("_rels/.rels", r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#.to_string()),
        ("word/document.xml", body),
    ];
    let mut z = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
    for (name, text) in parts {
        z.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(text.as_bytes()).unwrap();
    }
    z.finish().unwrap();
}

/// Flat OpenDocument text with one paragraph holding a reference mark `name` over `text`.
fn fodt_with_mark(path: &Path, name: &str, text: &str) {
    let n = xml(name);
    std::fs::write(
        path,
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text><text:p>Sleep helps <text:reference-mark-start text:name="{n}"/>{}<text:reference-mark-end text:name="{n}"/>.</text:p></office:text></office:body></office:document>"#,
            xml(text)
        ),
    )
    .unwrap();
}

/// The one citation `cite.list` finds, as (kind, text, its works' titles, locators).
fn only(c: &mut Core, d: u64) -> (String, String, Vec<String>, Vec<String>) {
    let all = list(c, d);
    assert_eq!(all.len(), 1, "{all:#?}");
    let x = &all[0];
    let titles = x["embedded"].as_array().into_iter().flatten().map(|e| e["title"].as_str().unwrap_or("").to_string()).collect();
    let locators = x["items"].as_array().into_iter().flatten().map(|i| i["locator"].as_str().unwrap_or("").to_string()).collect();
    (x["kind"].as_str().unwrap_or("").to_string(), x["text"].as_str().unwrap_or("").to_string(), titles, locators)
}

#[test]
fn the_add_ins_fields_open_as_zoteros_and_an_edit_goes_back_into_the_reference_mark() {
    let (mut c, _r) = core();
    let field = call(
        &mut c,
        "cite.zoteroField",
        json!({
            "items": [{"id": "lib-doe", "locator": "12"}],
            "csl": [{"id": "lib-doe", "type": "article-journal", "title": "Sleep and memory", "author": [{"family": "Doe", "given": "Jane"}], "issued": {"date-parts": [[2020]]}}],
            "text": "(Doe, 2020, p. 12)",
        }),
    );
    let (code, mark) = (field["code"].as_str().unwrap().to_string(), field["mark"].as_str().unwrap().to_string());
    assert!(code.starts_with(" ADDIN ZOTERO_ITEM CSL_CITATION {") && code.ends_with("} "), "{code}");
    assert!(mark.starts_with("ZOTERO_ITEM CSL_CITATION {") && mark.contains("} RND"), "{mark}");
    let expected = ("zotero".to_string(), "(Doe, 2020, p. 12)".to_string(), vec!["Sleep and memory".to_string()], vec!["12".to_string()]);

    let d = dir();
    let word = d.join("paper.docx");
    docx_with_field(&word, &code, "(Doe, 2020, p. 12)");
    let w = open(&mut c, &word, false);
    assert_eq!(only(&mut c, w), expected, "Word's field");

    let odt = d.join("paper.fodt");
    fodt_with_mark(&odt, &mark, "(Doe, 2020, p. 12)");
    let o = open(&mut c, &odt, false);
    assert_eq!(only(&mut c, o), expected, "LibreOffice's reference mark");

    // Round-trip mode: the citation is Key's for the session; an edited page goes back into the
    // reference mark's name, and the mark stays a reference mark.
    let r = open(&mut c, &odt, true);
    let cited = list(&mut c, r);
    let target = cited.iter().find(|x| x["href"].as_str().is_some_and(|h| h.contains("#keyrt-"))).expect("a round-trip citation").clone();
    let mut items = target["items"].clone();
    items[0]["locator"] = json!("99");
    let refs: Vec<key_office_docx::protocol::CiteItemRef> = serde_json::from_value(items).unwrap();
    let href = key_office_kit::cite::cite_href(&refs).unwrap();
    call(&mut c, "cite.apply", json!({"doc": r, "updates": [{"id": target["id"], "text": "(Doe, 2020, p. 99)", "href": href}]}));
    let saved = d.join("saved.odt");
    call(&mut c, "doc.save", json!({"doc": r, "path": saved.to_str().unwrap()}));
    let mut content = String::new();
    zip::ZipArchive::new(std::fs::File::open(&saved).unwrap()).unwrap().by_name("content.xml").unwrap().read_to_string(&mut content).unwrap();
    assert!(content.contains("<text:reference-mark-start text:name=\"ZOTERO_ITEM CSL_CITATION {"), "{content}");
    assert!(content.contains("&quot;locator&quot;:&quot;99&quot;") && content.contains(" RND"), "{content}");
    let again = open(&mut c, &saved, false);
    assert_eq!(only(&mut c, again), ("zotero".into(), "(Doe, 2020, p. 99)".into(), vec!["Sleep and memory".into()], vec!["99".into()]));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn the_add_ins_read_their_documents_citations_and_format() {
    let (mut c, _r) = core();
    let csl = json!([{"id": "a", "title": "A"}, {"id": "b", "title": "B"}]);
    // Key's format: one link per work, read back as one citation by its group.
    let key = call(&mut c, "cite.field", json!({"format": "key", "items": [{"id": "a"}, {"id": "b", "locator": "4"}], "csl": csl, "text": "(A; B, p. 4)", "parts": [{"text": "("}, {"text": "A", "item": 0}, {"text": "; "}, {"text": "B, p. 4", "item": 1}, {"text": ")"}]}));
    let pieces = key["pieces"].as_array().unwrap().clone();
    assert_eq!(pieces.len(), 2, "{key}");
    let links: Vec<Value> = pieces.iter().enumerate().map(|(i, p)| json!({"href": p["href"], "text": p["text"], "between": if i == 0 { Value::Null } else { json!("") }})).collect();
    let read = call(&mut c, "cite.read", json!({"links": links}));
    assert_eq!(read["format"], "key");
    let one = &read["citations"][0];
    assert_eq!(read["citations"].as_array().unwrap().len(), 1);
    assert_eq!((one["group"].as_str(), one["text"].as_str(), one["repair"].as_bool()), (key["group"].as_str(), Some("(A; B, p. 4)"), Some(false)));
    assert_eq!(one["items"][1], json!({"id": "b", "locator": "4"}));

    // Zotero's field (and LibreOffice's mark name) win: the document keeps Zotero's format.
    let z = call(&mut c, "cite.field", json!({"format": "zotero", "items": [{"id": "a", "locator": "9"}], "csl": csl, "text": "(A, p. 9)"}));
    let read = call(&mut c, "cite.read", json!({"links": links, "fields": [z["mark"]]}));
    assert_eq!(read["format"], "zotero");
    assert_eq!(read["citations"][0]["items"][0]["locator"], "9");
    let e = call(&mut c, "cite.field", json!({"format": "endnote", "items": [{"id": "b"}], "csl": csl, "text": "(B)"}));
    assert_eq!(call(&mut c, "cite.read", json!({"fields": [e["code"]]}))["format"], "endnote");
    assert!(call(&mut c, "cite.read", json!({}))["format"].is_null());
}
