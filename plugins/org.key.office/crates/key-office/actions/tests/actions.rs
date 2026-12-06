//! Every action on real engines: a Word document made here (headings, a bookmark), the PPTX
//! back-end's synthetic deck, and the DOCX back-end's citation fixtures; and the same actions
//! over the framed protocol (`actions.list`, `actions.run`).
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use key_office_kit::host::{Router, StartBackend};
use key_office_kit::ipc::{self, Memory};
use serde_json::{Value, json};

const ENGINES: &[StartBackend] = &[key_office_docx::start, key_office_pptx::start];
const DECK: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../pptx/tests/fixtures/basic.pptx");
const CITATIONS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docx/tests/fixtures/citations");

struct H {
    router: Router,
    sink: Arc<Memory>,
}

impl H {
    fn new() -> H {
        let sink = Arc::new(Memory::default());
        H { router: Router::with_extension(sink.clone(), ENGINES, Some(Arc::new(key_office_actions::Actions))), sink }
    }
    fn run(&self, action: &str, params: Value) -> Value {
        key_office_actions::run(&self.router.client(), action, params.clone()).unwrap_or_else(|e| panic!("{action} {params}: {e}"))
    }
    fn fails(&self, action: &str, params: Value) -> String {
        key_office_actions::run(&self.router.client(), action, params).expect_err(action)
    }
    /// Frames the app got (answers to its requests, events).
    fn frames(&self) -> Vec<Value> {
        self.sink.0.lock().unwrap().iter().map(|f| ipc::read_frame(&mut f.as_slice()).unwrap().unwrap().0).collect()
    }
    /// A request over the protocol, as the app sends it; its answer's header.
    fn request(&self, id: u64, command: &str, args: Value) -> Value {
        let (env, bin) = ipc::parse_frame(&ipc::encode_request(id, command, &args, &[])).unwrap();
        self.router.handle(env, bin);
        let end = std::time::Instant::now() + std::time::Duration::from_secs(60);
        loop {
            if let Some(h) = self.frames().into_iter().find(|h| h["id"].as_u64() == Some(id)) {
                return h;
            }
            assert!(std::time::Instant::now() < end, "no answer to {command}");
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }
}

impl Drop for H {
    fn drop(&mut self) {
        self.router.close();
    }
}

fn tmp(name: &str) -> String {
    let dir = std::env::temp_dir().join(format!("key-office-actions-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(name).to_string_lossy().to_string()
}

/// A Word document with a preface, three Heading 1 sections (one with a Heading 2 under it)
/// and a bookmark on a word of the methods.
fn report() -> String {
    let mut s = wordcraft_engine::Session::new(wordcraft_doc::Document::from_text(
        "Preface text.\nIntroduction\nKilns were fired at night.\nMethods\nWe sampled kilns.\nSites\nThree villages.\nResults\nCases fell.",
    ));
    for (i, style) in [(1, "Heading 1"), (3, "Heading 1"), (5, "Heading 2"), (7, "Heading 1")] {
        s.run("caret.set", &json!({"pos": wordcraft_doc::Pos::body(i, 0)})).unwrap();
        s.run("styles.apply", &json!({"style": style})).unwrap();
    }
    s.run("select.range", &json!({"anchor": wordcraft_doc::Pos::body(4, 3), "focus": wordcraft_doc::Pos::body(4, 10)})).unwrap();
    s.run("insert.bookmark", &json!({"name": "Sampled"})).unwrap();
    let path = tmp("report.docx");
    std::fs::write(&path, wordcraft_engine::io::save_bytes("report.docx", &s.doc).unwrap()).unwrap();
    path
}

/// A body placeholder (`<p:ph idx="1"/>` is an object placeholder).
fn is_body(s: &Value) -> bool {
    s["placeholder"] == "body" || s["placeholder"] == "obj"
}

fn texts(h: &H, doc: u64) -> Vec<(String, Vec<String>)> {
    h.run("document.text", json!({"doc": doc}))["sections"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| {
            (s["anchor"].as_str().unwrap().to_string(), s["paragraphs"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_string()).collect())
        })
        .collect()
}

#[test]
fn a_word_document_is_read_and_edited_by_anchor() {
    let h = H::new();
    let opened = h.run("document.open", json!({"path": report()}));
    let doc = opened["doc"].as_u64().unwrap();
    assert_eq!((opened["kind"].as_str(), opened["format"].as_str()), (Some("docx"), Some("docx")));
    assert!(opened["pages"].as_u64().unwrap() >= 1);

    // Info and properties, under the same names as a deck's.
    let info = h.run("document.info", json!({"doc": doc}));
    assert_eq!(info["kind"], "docx");
    assert_eq!(info["dirty"], json!(false));
    assert!(info["words"].as_u64().unwrap() >= 15, "{info}");
    h.run("document.setProperties", json!({"doc": doc, "title": "Kiln report", "author": "Ada", "comments": "Draft"}));
    let info = h.run("document.info", json!({"doc": doc}));
    assert_eq!(
        (info["properties"]["title"].as_str(), info["properties"]["author"].as_str(), info["properties"]["comments"].as_str()),
        (Some("Kiln report"), Some("Ada"), Some("Draft"))
    );
    assert_eq!(info["title"], "Kiln report");
    assert_eq!(info["dirty"], json!(true));

    // The outline's anchors are the index's.
    let outline = h.run("document.outline", json!({"doc": doc}));
    let items: Vec<(&str, u64)> =
        outline["items"].as_array().unwrap().iter().map(|i| (i["anchor"].as_str().unwrap(), i["level"].as_u64().unwrap())).collect();
    assert_eq!(items, [("heading:introduction", 1), ("heading:methods", 1), ("heading:sites", 2), ("heading:results", 1)]);
    assert_eq!(outline["bookmarks"], json!([{"name": "Sampled", "anchor": "bookmark:Sampled"}]));
    let one = h.run("document.text", json!({"doc": doc, "anchor": "heading:methods"}));
    assert_eq!(one["sections"][0]["paragraphs"], json!(["We sampled kilns."]));
    assert!(h.fails("document.text", json!({"doc": doc, "anchor": "heading:nowhere"})).contains("no section"));

    // Find leaves the selection; replace changes every match.
    let found = h.run("text.find", json!({"doc": doc, "text": "kilns", "matchCase": false}));
    assert_eq!(found["count"], 2);
    assert_eq!(found["matches"][1]["before"], "We sampled ");
    assert_eq!(h.run("text.replaceAll", json!({"doc": doc, "text": "Kilns", "with": "Ovens", "matchCase": true}))["replaced"], 1);
    assert_eq!(h.run("text.replaceAll", json!({"doc": doc, "text": "nothing here", "with": "x"}))["replaced"], 0);

    edit_by_anchor(&h, doc);
    save_export_and_reopen(&h, doc);
}

fn edit_by_anchor(h: &H, doc: u64) {
    // Text at anchors: paragraphs at a section's start and end, a bookmark's text, a heading.
    h.run("text.insert", json!({"doc": doc, "anchor": "heading:methods", "position": "start", "text": "In brief."}));
    h.run("text.insert", json!({"doc": doc, "anchor": "heading:methods", "position": "end", "text": "Then we counted.\nAnd weighed."}));
    h.run("text.set", json!({"doc": doc, "anchor": "heading:results", "text": "Cases fell by a third."}));
    h.run("text.insert", json!({"doc": doc, "anchor": "end", "text": "The end."}));
    h.run("text.set", json!({"doc": doc, "anchor": "bookmark:Sampled", "text": "surveyed"}));
    h.run("text.set", json!({"doc": doc, "anchor": "heading:introduction", "part": "heading", "text": "Background"}));
    let t = texts(h, doc);
    let anchors: Vec<&str> = t.iter().map(|(a, _)| a.as_str()).collect();
    assert_eq!(anchors, ["", "heading:background", "heading:methods", "heading:sites", "heading:results"]);
    assert_eq!(t[1].1, ["Ovens were fired at night."]);
    // A section's end is before the next heading of its level: after its subsections.
    assert_eq!(t[2].1, ["In brief.", "We surveyed kilns."]);
    assert_eq!(t[3].1, ["Three villages.", "Then we counted.", "And weighed."]);
    assert_eq!(t[4].1, ["Cases fell by a third.", "The end."]);
    // The bookmark still holds its (new) word.
    let outline = h.run("document.outline", json!({"doc": doc}));
    assert_eq!(outline["bookmarks"][0]["name"], "Sampled");

    // A style on a place.
    let styled = h.run("style.apply", json!({"doc": doc, "anchor": "heading:sites", "style": "Heading 1"}));
    assert_eq!(styled["text"], "Sites");
    let levels: Vec<u64> =
        h.run("document.outline", json!({"doc": doc}))["items"].as_array().unwrap().iter().map(|i| i["level"].as_u64().unwrap()).collect();
    assert_eq!(levels, [1, 1, 1, 1]);
    assert!(h.fails("style.apply", json!({"doc": doc, "anchor": "heading:nowhere", "style": "Quote"})).contains("no heading"));
}

fn save_export_and_reopen(h: &H, doc: u64) {
    // Saved, exported, reopened: the file has the edits.
    let saved = tmp("report-edited.docx");
    assert_eq!(h.run("document.save", json!({"doc": doc, "path": saved}))["path"], saved.as_str());
    let pdf = tmp("report.pdf");
    assert!(h.run("document.export", json!({"doc": doc, "format": "pdf", "path": pdf}))["bytes"].as_u64().unwrap() > 1000);
    assert!(std::fs::read(&pdf).unwrap().starts_with(b"%PDF"));
    let txt = tmp("report.txt");
    h.run("document.export", json!({"doc": doc, "format": "txt", "path": txt}));
    assert!(std::fs::read_to_string(&txt).unwrap().contains("Cases fell by a third."));
    assert!(h.fails("document.export", json!({"doc": doc, "format": "docx", "path": saved})).contains("replace the document itself"));
    h.run("document.close", json!({"doc": doc}));
    let again = h.run("document.open", json!({"path": saved}))["doc"].as_u64().unwrap();
    assert_eq!(texts(h, again)[4].1, ["Cases fell by a third.", "The end."]);
    assert_eq!(h.run("document.info", json!({"doc": again}))["properties"]["author"], "Ada");
}

#[test]
fn a_deck_is_read_and_edited_by_slide() {
    let h = H::new();
    let deck = h.run("document.open", json!({"path": DECK}));
    let doc = deck["doc"].as_u64().unwrap();
    assert_eq!((deck["kind"].as_str(), deck["slides"].as_u64()), (Some("pptx"), Some(3)));

    let info = h.run("document.info", json!({"doc": doc}));
    assert_eq!((info["slides"].as_u64(), info["hiddenSlides"].as_u64()), (Some(3), Some(0)));
    assert!(info["words"].as_u64().unwrap() > 5, "{info}");
    assert_eq!(info["properties"]["title"], "Synthetic Deck");
    h.run("document.setProperties", json!({"doc": doc, "subject": "Kilns", "author": "Ada"}));
    let info = h.run("document.info", json!({"doc": doc}));
    assert_eq!((info["properties"]["subject"].as_str(), info["properties"]["author"].as_str()), (Some("Kilns"), Some("Ada")));

    let outline = h.run("document.outline", json!({"doc": doc}));
    let items = outline["items"].as_array().unwrap();
    assert_eq!(items.iter().map(|i| i["text"].as_str().unwrap()).collect::<Vec<_>>(), ["Synthetic Deck", "Results", "Picture and table"]);
    let results = items[1]["anchor"].as_str().unwrap().to_string();
    assert!(results.starts_with("slide:"));

    // One slide, by anchor or index.
    let slide = h.run("slides.get", json!({"doc": doc, "slide": results}));
    assert_eq!((slide["index"].as_u64(), slide["title"].as_str()), (Some(1), Some("Results")));
    assert!(slide["shapes"].as_array().unwrap().iter().any(|s| is_body(s) && s["text"].as_str().unwrap().contains("First point")));
    assert_eq!(h.run("slides.get", json!({"doc": doc, "slide": 0}))["title"], "Synthetic Deck");
    assert!(h.fails("slides.get", json!({"doc": doc, "slide": 9})).contains("no slide 9"));
    assert!(h.fails("slides.get", json!({"doc": doc, "slide": "slide:nope"})).contains("no slide"));

    deck_text(&h, doc, &results);
    deck_slides(&h, doc);
}

fn deck_text(h: &H, doc: u64, results: &str) {
    // Text in shapes and notes.
    h.run("text.insert", json!({"doc": doc, "slide": results, "text": "Third point"}));
    h.run("text.set", json!({"doc": doc, "slide": 1, "shape": "title", "text": "Findings"}));
    h.run("text.insert", json!({"doc": doc, "anchor": results, "notes": true, "text": "Say it slowly."}));
    let slide = h.run("slides.get", json!({"doc": doc, "slide": 1}));
    assert_eq!(slide["title"], "Findings");
    let body = slide["shapes"].as_array().unwrap().iter().find(|s| is_body(s)).unwrap()["text"].as_str().unwrap().to_string();
    assert!(body.ends_with("Third point") && body.contains("Second point"), "{body}");
    assert!(slide["notes"].as_str().unwrap().ends_with("Say it slowly."), "{slide}");
    assert_eq!(h.run("slides.notes", json!({"doc": doc, "slide": 1, "text": "New notes."}))["notes"], "New notes.");

    // Find and replace across slides and notes.
    let found = h.run("text.find", json!({"doc": doc, "text": "point"}));
    assert_eq!(found["count"], 3);
    assert_eq!(found["matches"][0]["anchor"], results);
    assert_eq!(h.run("text.replaceAll", json!({"doc": doc, "text": "point", "with": "finding"}))["replaced"], 3);
    assert_eq!(h.run("text.replaceAll", json!({"doc": doc, "text": "zebra", "with": "x"}))["replaced"], 0);
}

fn deck_slides(h: &H, doc: u64) {
    // Slides: add from a layout (with notes), duplicate, move, delete; anchors stay.
    let added = h.run("slides.add", json!({"doc": doc, "layout": "titleAndContent", "after": 0, "title": "Methods", "body": "We sampled\n\tThree villages", "notes": "Mention the survey."}));
    assert_eq!(added["index"], 1);
    let methods = added["anchor"].as_str().unwrap().to_string();
    let m = h.run("slides.get", json!({"doc": doc, "slide": methods}));
    assert_eq!((m["title"].as_str(), m["notes"].as_str()), (Some("Methods"), Some("Mention the survey.")));
    let copy = h.run("slides.duplicate", json!({"doc": doc, "slide": methods}));
    assert_eq!(copy["index"], 2);
    assert_ne!(copy["anchor"], methods.as_str());
    let moved = h.run("slides.move", json!({"doc": doc, "slide": copy["anchor"], "to": 4}));
    assert_eq!(moved["index"], 4);
    assert_eq!(h.run("slides.get", json!({"doc": doc, "slide": 4}))["title"], "Methods");
    assert_eq!(h.run("slides.delete", json!({"doc": doc, "slide": 4}))["slides"], 4);
    let titles: Vec<String> =
        h.run("slides.list", json!({"doc": doc}))["slides"].as_array().unwrap().iter().map(|s| s["title"].as_str().unwrap().to_string()).collect();
    assert_eq!(titles, ["Synthetic Deck", "Methods", "Findings", "Picture and table"]);
    // An undo takes a whole action back (slides.add is one step).
    h.run("engine.command", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(h.run("slides.list", json!({"doc": doc}))["slides"].as_array().unwrap().len(), 5);
    h.run("engine.command", json!({"doc": doc, "id": "edit.redo"}));

    // Exports and a save that reopens with the edits.
    let pdf = tmp("deck.pdf");
    h.run("document.export", json!({"doc": doc, "format": "pdf", "path": pdf, "params": {"layout": "notes"}}));
    assert!(std::fs::read(&pdf).unwrap().starts_with(b"%PDF"));
    let png = tmp("deck.png");
    h.run("document.export", json!({"doc": doc, "format": "png", "path": png, "params": {"slide": 1, "scale": 0.5}}));
    assert!(std::fs::read(&png).unwrap().starts_with(b"\x89PNG"));
    let saved = tmp("deck-edited.pptx");
    h.run("document.save", json!({"doc": doc, "path": saved}));
    let again = h.run("document.open", json!({"path": saved}))["doc"].as_u64().unwrap();
    let t = h.run("document.text", json!({"doc": again, "anchor": methods}));
    assert_eq!(t["sections"][0]["notes"], json!(["Mention the survey."]));
    assert_eq!(h.run("document.text", json!({"doc": again}))["sections"].as_array().unwrap().len(), 4);
}

#[test]
fn citations_are_listed_converted_inserted_and_their_bibliography_kept() {
    let h = H::new();
    // Round-trip mode: Zotero's citations are Key's while the file is open, saved back as Zotero's.
    let rt = h.run("document.open", json!({"path": format!("{CITATIONS}/zotero-intext.docx")}))["doc"].as_u64().unwrap();
    let listed = h.run("citations.list", json!({"doc": rt}));
    assert_eq!(listed["roundTrip"]["manager"], "Zotero", "{listed}");
    assert!(listed["citations"].as_array().unwrap().iter().all(|c| c["kind"] == "key" && c["origin"] == "Zotero"), "{listed}");
    let for_word = tmp("zotero-for-word.docx");
    h.run("document.exportFor", json!({"doc": rt, "target": "word", "path": for_word}));
    let copy = h.run("document.open", json!({"path": for_word, "roundTrip": false}))["doc"].as_u64().unwrap();
    assert!(h.run("citations.list", json!({"doc": copy}))["citations"].as_array().unwrap().iter().all(|c| c["kind"] == "word"));
    let for_endnote = tmp("zotero-for-endnote.docx");
    h.run("document.exportFor", json!({"doc": rt, "target": "endnote", "path": for_endnote}));
    let copy = h.run("document.open", json!({"path": for_endnote, "roundTrip": false}))["doc"].as_u64().unwrap();
    let endnote = h.run("citations.list", json!({"doc": copy}))["citations"].as_array().unwrap().clone();
    assert!(!endnote.is_empty() && endnote.iter().all(|c| c["kind"] == "endnote"), "{endnote:?}");
    assert_eq!(h.run("citations.useKeyFormat", json!({"doc": rt}))["was"], "Zotero");
    assert!(h.run("citations.list", json!({"doc": rt}))["roundTrip"].is_null());

    // Kept as Zotero's.
    let doc = h.run("document.open", json!({"path": format!("{CITATIONS}/zotero-intext.docx"), "roundTrip": false}))["doc"].as_u64().unwrap();
    let list = h.run("citations.list", json!({"doc": doc}))["citations"].as_array().unwrap().clone();
    assert!(!list.is_empty());
    assert!(list.iter().all(|c| c["kind"] == "zotero" && c["foreign"] == json!(true)), "{list:?}");
    assert!(list[0]["embedded"].as_array().is_some_and(|e| !e.is_empty()), "Zotero's citations carry their works");

    // Converted to Key citations of library works.
    let conversions: Vec<Value> = list
        .iter()
        .enumerate()
        .map(|(i, c)| json!({"id": c["id"], "items": [{"id": format!("lib{i}"), "locator": "4"}], "text": format!("(Work {i})")}))
        .collect();
    let converted = h.run("citations.convert", json!({"doc": doc, "conversions": conversions}));
    assert_eq!(converted["converted"].as_u64().unwrap() as usize, list.len());
    let list = h.run("citations.list", json!({"doc": doc}))["citations"].as_array().unwrap().clone();
    assert!(list.iter().all(|c| c["kind"] == "key"));
    assert_eq!(list[0]["items"], json!([{"id": "lib0", "locator": "4"}]));
    assert_eq!(list[0]["text"], "(Work 0)");

    // Inserted at the end, rewritten, removed; the bibliography inserted, then rewritten.
    let inserted = h.run(
        "citations.insert",
        json!({"doc": doc, "anchor": "end", "items": [{"id": "lib9", "label": "page", "locator": " 12 "}], "text": "(Doe 2020, p. 12)"}),
    );
    assert_eq!(inserted["href"], "key://source/lib9?cite=%5B%7B%22id%22%3A%22lib9%22%2C%22locator%22%3A%2212%22%7D%5D");
    let id = inserted["id"].as_str().unwrap().to_string();
    assert!(!id.is_empty());
    h.run("citations.update", json!({"doc": doc, "updates": [{"id": id, "text": "[1]", "items": [{"id": "lib9"}, {"id": "lib3"}]}]}));
    let one = h.run("citations.list", json!({"doc": doc}))["citations"].as_array().unwrap().iter().find(|c| c["id"] == id.as_str()).unwrap().clone();
    assert_eq!((one["text"].as_str(), one["items"].as_array().unwrap().len()), (Some("[1]"), 2));
    let entries = json!([{"id": "lib9", "text": "Doe, J. (2020). Kilns."}, {"id": "lib3", "text": "Roe, R. (2019). Ovens.", "html": "Roe, R. (2019). <i>Ovens</i>."}]);
    assert_eq!(h.run("citations.bibliography", json!({"doc": doc, "entries": entries}))["inserted"], json!(true));
    assert_eq!(
        h.run("citations.bibliography", json!({"doc": doc, "entries": [{"id": "lib9", "text": "Doe, J. (2020). Kilns, again."}]}))["inserted"],
        json!(false)
    );
    let all = h.run("document.text", json!({"doc": doc}));
    let paragraphs: Vec<String> = all["sections"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|s| s["paragraphs"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_string()))
        .collect();
    assert!(paragraphs.iter().any(|p| p == "Doe, J. (2020). Kilns, again."), "{paragraphs:?}");
    assert!(!paragraphs.iter().any(|p| p.contains("Ovens")), "the old entries went");
    let before = h.run("citations.list", json!({"doc": doc}))["citations"].as_array().unwrap().len();
    h.run("citations.remove", json!({"doc": doc, "id": id}));
    assert_eq!(h.run("citations.list", json!({"doc": doc}))["citations"].as_array().unwrap().len(), before - 1);

    // The document's citation data.
    assert_eq!(h.run("citations.getData", json!({"doc": doc}))["data"], Value::Null);
    h.run("citations.setData", json!({"doc": doc, "data": {"style": "apa", "items": {}}}));
    assert_eq!(h.run("citations.getData", json!({"doc": doc}))["data"]["style"], "apa");
    assert!(h.fails("citations.insert", json!({"doc": doc, "items": [], "text": "x"})).contains("at least one work"));
}

#[test]
fn a_deck_cites_on_its_slides_and_keeps_a_bibliography_slide() {
    let h = H::new();
    let doc = h.run("document.open", json!({"path": DECK}))["doc"].as_u64().unwrap();
    let c = h.run("citations.insert", json!({"doc": doc, "slide": 1, "shape": "body", "items": [{"id": "w1"}], "text": "(Doe 2020)"}));
    let n = h.run("citations.insert", json!({"doc": doc, "slide": 1, "notes": true, "items": [{"id": "w2"}], "text": "(Roe 2019)"}));
    let list = h.run("citations.list", json!({"doc": doc}))["citations"].as_array().unwrap().clone();
    assert_eq!(list.len(), 2);
    assert_eq!((list[0]["id"].as_str(), list[0]["slide"].as_u64()), (c["id"].as_str(), Some(1)));
    assert!(list.iter().any(|x| x["id"] == n["id"] && x["inNotes"] == json!(true)));
    let entries = json!([{"id": "w1", "text": "Doe (2020)."}, {"id": "w2", "text": "Roe (2019)."}]);
    assert_eq!(h.run("citations.bibliography", json!({"doc": doc, "entries": entries}))["inserted"], json!(true));
    let slides = h.run("slides.list", json!({"doc": doc}))["slides"].as_array().unwrap().clone();
    assert_eq!((slides.len(), slides[3]["title"].as_str()), (4, Some("References")));
    assert_eq!(
        h.run("citations.bibliography", json!({"doc": doc, "entries": [{"id": "w1", "text": "Doe (2020), again."}]}))["inserted"],
        json!(false)
    );
    assert_eq!(h.run("slides.list", json!({"doc": doc}))["slides"].as_array().unwrap().len(), 4, "no second bibliography slide");
    let last = h.run("document.text", json!({"doc": doc}))["sections"][3]["paragraphs"].clone();
    assert!(last.as_array().unwrap().iter().any(|p| p == "Doe (2020), again."), "{last}");

    // A deck's copy for a citation manager: plain only; its citations are text there.
    assert!(h.fails("document.exportFor", json!({"doc": doc, "target": "zotero", "path": tmp("deck-zotero.pptx")})).contains("plain"));
    let plain = tmp("deck-plain.pptx");
    h.run("document.exportFor", json!({"doc": doc, "target": "plain", "path": plain}));
    let copy = h.run("document.open", json!({"path": plain}))["doc"].as_u64().unwrap();
    assert!(h.run("citations.list", json!({"doc": copy}))["citations"].as_array().unwrap().is_empty(), "no Key citations in the plain copy");
    let text = h.run("document.text", json!({"doc": copy}))["sections"].to_string();
    assert!(text.contains("(Doe 2020)") && text.contains("Doe (2020), again."), "{text}");
    assert_eq!(h.run("citations.list", json!({"doc": doc}))["citations"].as_array().unwrap().len(), 2, "the deck keeps its citations");
}

#[test]
fn actions_are_checked_discovered_and_batched() {
    let h = H::new();
    assert!(h.fails("no.such", json!({})).contains("no action `no.such`"));
    assert!(h.fails("slides.nope", json!({})).contains("slides has slides.list"));
    assert!(h.fails("document.open", json!({})).contains("`path` is required"));
    assert!(h.fails("document.open", json!({"path": "/nowhere/x.docx"})).contains("no such file"));
    let doc = h.run("document.new", json!({"kind": "docx"}))["doc"].as_u64().unwrap();
    let deck = h.run("document.new", json!({"kind": "pptx"}))["doc"].as_u64().unwrap();
    assert!(h.fails("slides.add", json!({"doc": doc})).contains("works on pptx documents, and document"));
    assert!(h.fails("style.apply", json!({"doc": deck, "anchor": "x", "style": "y"})).contains("works on docx documents"));
    assert!(h.fails("text.find", json!({"doc": doc, "text": "x", "colour": 1})).contains("`colour` is not a parameter here"));
    assert!(h.fails("document.info", json!({"doc": 999})).contains("no open document 999"));

    let caps = h.run("host.capabilities", json!({"doc": deck}));
    assert_eq!(caps["kind"], "pptx");
    assert!(caps["actions"].as_array().unwrap().iter().any(|a| a == "slides.add"));
    assert!(!caps["actions"].as_array().unwrap().iter().any(|a| a == "style.apply"));
    assert!(caps["commands"].as_u64().unwrap() > 100);
    assert_eq!(caps["engines"][1]["kind"], "pptx");
    let bold = h.run("engine.commands", json!({"kind": "docx", "filter": "format.bold"}));
    assert!(bold["commands"].as_array().unwrap().iter().any(|c| c["id"] == "format.bold"));
    assert!(h.run("engine.query", json!({"doc": doc, "name": "names"}))["value"]["host"].as_array().unwrap().iter().any(|n| n == "text.search"));

    // A batch: a document made in one step is the next steps' own.
    let out = tmp("batch.docx");
    let b = h.run(
        "actions.batch",
        json!({"steps": [
            {"action": "document.new", "params": {"kind": "docx"}},
            {"action": "text.insert", "params": {"text": "Kilns\nFired at night."}},
            {"action": "engine.command", "params": {"id": "select.all"}},
            {"action": "document.save", "params": {"path": out}},
        ]}),
    );
    assert!(b["results"].as_array().unwrap().iter().all(|r| r["ok"] == json!(true)), "{b}");
    let reopened = h.run("document.open", json!({"path": out}))["doc"].as_u64().unwrap();
    assert_eq!(texts(&h, reopened)[0].1, ["Kilns", "Fired at night."]);
    let failed = key_office_actions::run(
        &h.router.client(),
        "actions.batch",
        json!({"doc": doc, "steps": [{"action": "document.info"}, {"action": "slides.list"}]}),
    )
    .unwrap_err();
    assert!(failed.contains("step 2 (slides.list) failed"), "{failed}");
    let kept = h.run("actions.batch", json!({"doc": doc, "keepGoing": true, "steps": [{"action": "slides.list"}, {"action": "document.info"}]}));
    assert_eq!(kept["results"][1]["ok"], json!(true));
}

#[test]
fn the_protocol_lists_and_runs_actions_and_the_editor_gets_their_patches() {
    let h = H::new();
    let list = h.request(1, "actions.list", json!({"kind": "docx"}));
    let names: Vec<&str> = list["result"]["actions"].as_array().unwrap().iter().map(|a| a["name"].as_str().unwrap()).collect();
    assert!(names.contains(&"document.export") && names.contains(&"style.apply") && !names.contains(&"slides.add"));
    let opened = h.request(2, "doc.new", json!({}));
    let doc = opened["result"]["doc"].as_u64().unwrap();
    // `doc` beside the parameters, as the editors send every request.
    let ran = h.request(3, "actions.run", json!({"action": "text.insert", "doc": doc, "params": {"anchor": "end", "text": "Kilns"}}));
    assert_eq!(ran["ok"], json!(true), "{ran}");
    // The editor showing the document got what changed, as an event before the answer.
    let frames = h.frames();
    let answer = frames.iter().position(|f| f["id"] == 3).unwrap();
    let patch = frames[..answer].iter().rposition(|f| f["event"] == "doc.patch" && f["result"]["patch"]["doc"] == doc);
    assert!(patch.is_some(), "no doc.patch event for the action's edit");
    assert!(frames.iter().all(|f| f["id"].as_u64().is_none_or(|id| id < 1 << 62)), "inner calls' answers stay inside");
    let info = h.request(4, "actions.run", json!({"action": "document.info", "doc": doc}));
    assert_eq!(info["result"]["dirty"], json!(true));
    let bad = h.request(5, "actions.run", json!({"action": "slides.list", "doc": doc}));
    assert_eq!(bad["ok"], json!(false));
    assert!(bad["error"].as_str().unwrap().contains("works on pptx documents"));
}

/// V5: plain-text citations are found, matched against library works, and one at a time
/// replaced by a live Key citation in place, leaving the others as typed.
#[test]
fn plain_text_citations_are_found_and_converted_in_place() {
    let h = H::new();
    let doc = h.run("document.new", json!({"kind": "docx"}))["doc"].as_u64().unwrap();
    h.run("text.insert", json!({"doc": doc, "anchor": "document", "text": "Sleep helps (Doe, 2020). Naps too (Doe, 2020)."}));
    let library = json!([{"id": "w1", "title": "Sleep", "author": [{"family": "Doe"}], "issued": {"date-parts": [[2020]]}}]);
    let scanned = h.run("citations.scanText", json!({"doc": doc, "library": library}));
    let found = scanned["found"].as_array().unwrap().clone();
    assert_eq!(found.len(), 2, "{scanned}");
    assert_eq!((found[1]["occurrence"].as_u64(), found[1]["status"].as_str()), (Some(1), Some("matched")));
    assert_eq!(found[1]["cites"][0]["matches"], json!(["w1"]));
    h.run(
        "citations.insert",
        json!({"doc": doc, "items": [{"id": "w1"}], "text": "(Doe 2020)", "replace": {"text": "(Doe, 2020)", "occurrence": 1}}),
    );
    let listed = h.run("citations.list", json!({"doc": doc}))["citations"].as_array().unwrap().clone();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0]["text"], "(Doe 2020)");
    let text = h.run("document.text", json!({"doc": doc}))["sections"][0]["paragraphs"][0].as_str().unwrap().to_string();
    assert!(text.starts_with("Sleep helps (Doe, 2020). Naps too ") && !text.contains("too (Doe, 2020)"), "{text}");
    let again = h.run("citations.scanText", json!({"doc": doc}));
    assert_eq!(again["found"].as_array().unwrap().len(), 1);
    // What the Word and LibreOffice add-ins insert: Zotero's field code and reference-mark name.
    let field = h.run("citations.field", json!({"items": [{"id": "w1", "locator": "4"}], "csl": library, "text": "(Doe, 2020, p. 4)", "format": "zotero"}));
    assert!(
        field["code"].as_str().unwrap().starts_with(" ADDIN ZOTERO_ITEM CSL_CITATION {") && field["mark"].as_str().unwrap().contains("} RND"),
        "{field}"
    );
    assert!(h.fails("citations.field", json!({"items": [], "csl": [], "text": "x"})).contains("at least one work"));
    // Key's format (the default): one link per work, each carrying the group and both works.
    let parts = json!([{"text": "("}, {"text": "Doe, 2020, p. 4", "item": 0}, {"text": "; "}, {"text": "Roe, 2021", "item": 1}, {"text": ")"}]);
    let key = h.run("citations.field", json!({"items": [{"id": "w1", "locator": "4"}, {"id": "w2"}], "csl": library, "text": "(Doe, 2020, p. 4; Roe, 2021)", "parts": parts}));
    assert_eq!(key["format"], "key");
    let pieces = key["pieces"].as_array().unwrap();
    assert_eq!(pieces.len(), 2, "{key}");
    assert!(pieces[1]["href"].as_str().unwrap().starts_with("key://source/w2?cite=") && pieces[1]["href"].as_str().unwrap().contains(&format!("g={}", key["group"].as_str().unwrap())));
    // Inserted as those pieces, the citation reads back as one, with its group; pieces citing other
    // works are refused.
    let items = json!([{"id": "w1", "locator": "4"}, {"id": "w2"}]);
    let first = pieces[0]["href"].as_str().unwrap().to_string();
    let placed = h.run("citations.insert", json!({"doc": doc, "anchor": "end", "items": items, "href": first, "text": key["text"], "pieces": key["pieces"]}));
    let listed = h.run("citations.list", json!({"doc": doc}))["citations"].as_array().unwrap().iter().find(|c| c["id"] == placed["id"]).unwrap().clone();
    assert_eq!((listed["group"].as_str(), listed["items"].as_array().map(Vec::len), listed["text"].as_str()), (key["group"].as_str(), Some(2), key["text"].as_str()));
    assert!(h.fails("citations.insert", json!({"doc": doc, "items": [{"id": "w2"}], "text": "x", "pieces": key["pieces"]})).contains("other works"));
    // EndNote: Word's field, with what Key can't give it; LibreOffice has none.
    let en = h.run("citations.field", json!({"items": [{"id": "w1", "locator": "4"}], "csl": library, "text": "(Doe, 2020, p. 4)", "format": "endnote"}));
    assert!(en["code"].as_str().unwrap().starts_with(" ADDIN EN.CITE <EndNote><Cite>") && en["code"].as_str().unwrap().contains("<Pages>4</Pages>"), "{en}");
    assert!(en["notice"].as_str().unwrap().contains("record numbers"));
    assert!(h.fails("citations.field", json!({"items": [{"id": "w1"}], "text": "x", "format": "endnote", "target": "libreoffice"})).contains("Word"));
    // The document's format: Zotero's from now on, then Key's again.
    assert_eq!(h.run("citations.setFormat", json!({"doc": doc, "format": "zotero"}))["changed"], json!(true));
    assert_eq!(h.run("citations.setFormat", json!({"doc": doc, "format": "zotero"}))["changed"], json!(false));
    assert_eq!(h.run("citations.setFormat", json!({"doc": doc, "format": "key"}))["format"], json!("key"));
    assert!(
        h.fails("citations.insert", json!({"doc": doc, "items": [{"id": "w1"}], "text": "x", "replace": {"text": "(Roe, 1999)"}}))
            .contains("not in the document")
    );
}
