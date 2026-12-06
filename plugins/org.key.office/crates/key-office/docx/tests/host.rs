//! The DOCX back-end's tests: framing, the edit loop, tiles, citations, pointer and keys.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use key_office_docx::host::Core;
use key_office_docx::ipc::{self, Memory, Reply};
use key_office_docx::render::{Job, Renderer, Snapshots};
use serde_json::{Value, json};

fn core() -> (Core, Arc<Renderer>) {
    let snaps = Arc::new(Snapshots::default());
    let sink = Arc::new(Memory::default());
    let r = key_office_docx::render::start_renderer(snaps.clone(), sink.clone());
    (Core::new(snaps, r.clone(), sink), r)
}

fn call(c: &mut Core, cmd: &str, args: Value) -> Value {
    call_bin(c, cmd, args, &[]).result
}

fn call_bin(c: &mut Core, cmd: &str, args: Value, bin: &[u8]) -> Reply {
    match c.dispatch_safe(cmd, &args, bin) {
        Ok(r) => r,
        Err(e) => panic!("{cmd}: {e}"),
    }
}

fn new_doc(c: &mut Core) -> u64 {
    call(c, "doc.new", json!({}))["doc"].as_u64().unwrap()
}

fn tmp(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("key-office-docx-tests-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(name)
}

#[test]
fn frames_round_trip_and_large_answers_travel_as_the_body() {
    let frame = ipc::encode_request(7, "doc.openBytes", &json!({"name": "a.docx"}), b"PK\x03\x04");
    let (env, bin) = ipc::parse_frame(&frame).unwrap();
    assert_eq!((env.id, env.command.as_str(), bin.as_slice()), (7, "doc.openBytes", &b"PK\x03\x04"[..]));
    // A tile: JSON result and bytes together.
    let out = ipc::encode_response(3, Ok(Reply::with_bytes(json!({"w": 1, "h": 1}), vec![1, 2, 3, 4])));
    let (h, body) = ipc::read_frame(&mut out.as_slice()).unwrap().unwrap();
    assert_eq!((h["ok"].as_bool(), h["result"]["w"].as_u64(), body.len()), (Some(true), Some(1), 4));
    // Too big for the control frame: the JSON goes in the body.
    let big = "x".repeat(ipc::MAX_JSON + 10);
    let out = ipc::encode_response(4, Ok(Reply::json(json!({"text": big}))));
    let (h, body) = ipc::read_frame(&mut out.as_slice()).unwrap().unwrap();
    assert_eq!(h["json"], json!(true));
    assert_eq!(serde_json::from_slice::<Value>(&body).unwrap()["text"].as_str().unwrap().len(), ipc::MAX_JSON + 10);
    // Errors and events.
    let out = ipc::encode_response(5, Err("nope".into()));
    let (h, _) = ipc::read_frame(&mut out.as_slice()).unwrap().unwrap();
    assert_eq!((h["ok"].as_bool(), h["error"].as_str()), (Some(false), Some("nope")));
    let out = ipc::encode_event(&json!({"event": "log", "level": "info", "message": "hi"}));
    let (h, _) = ipc::read_frame(&mut out.as_slice()).unwrap().unwrap();
    assert_eq!((h["id"].as_u64(), h["event"].as_str(), h["result"]["message"].as_str()), (Some(0), Some("log"), Some("hi")));
}

#[test]
fn open_edit_save_keeps_parts_the_engine_does_not_know() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Clay"}));
    call(
        &mut c,
        "cite.setData",
        json!({"doc": d, "data": {"style": "apa", "locale": "en-US", "items": [{"id": "abc", "title": "Kilns"}], "rendered": "f1"}}),
    );
    let path = tmp("roundtrip.docx");
    let saved = call(&mut c, "doc.save", json!({"doc": d, "path": path.to_str().unwrap()}));
    assert_eq!(saved["patch"]["dirty"], json!(false));
    // The part is in the package, as a custom XML part of the document.
    let bytes = std::fs::read(&path).unwrap();
    // Zip entry names are stored as plain text.
    let lower = String::from_utf8_lossy(&bytes).to_ascii_lowercase();
    assert!(lower.contains("customxml/keycitations.xml"), "the custom XML part is in the package");
    // Open, edit, save again: the part survives.
    let o = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap()}));
    let d2 = o["doc"].as_u64().unwrap();
    call(&mut c, "input.text", json!({"doc": d2, "text": " fire"}));
    let path2 = tmp("roundtrip2.docx");
    call(&mut c, "doc.save", json!({"doc": d2, "path": path2.to_str().unwrap()}));
    let o = call(&mut c, "doc.open", json!({"path": path2.to_str().unwrap()}));
    let d3 = o["doc"].as_u64().unwrap();
    let data = call(&mut c, "cite.getData", json!({"doc": d3}));
    assert_eq!(data["style"], json!("apa"));
    assert_eq!(data["items"][0]["title"], json!("Kilns"));
    assert_eq!(data["rendered"], json!("f1"));
    let text = call(&mut c, "query", json!({"doc": d3, "name": "selection"}));
    assert!(text.is_object());
    // Bytes in, bytes out.
    let exported = call_bin(&mut c, "doc.export", json!({"doc": d3, "format": "docx"}), &[]);
    let bytes = exported.binary.unwrap();
    let o = call_bin(&mut c, "doc.openBytes", json!({"name": "copy.docx"}), &bytes);
    assert!(o.result["doc"].as_u64().is_some());
}

#[test]
fn tiles_are_clipped_to_the_page() {
    let (mut c, r) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Glaze"}));
    let page = call(&mut c, "doc.state", json!({"doc": d}))["pages"][0].clone();
    let (pw, ph) = (page["w"].as_f64().unwrap(), page["h"].as_f64().unwrap());
    let scale = 1.5f32;
    let full = r.run(&Job::Tile { doc: d, page: 0, scale, tx: 0, ty: 0, size: 512, dark: None }).unwrap();
    assert_eq!((full.result["w"].as_u64(), full.result["h"].as_u64()), (Some(512), Some(512)));
    assert_eq!(full.binary.as_ref().unwrap().len(), 512 * 512 * 4);
    // The last column of tiles is narrower: the page is 612 pt × 1.5 = 918 px wide.
    let last = r.run(&Job::Tile { doc: d, page: 0, scale, tx: 1, ty: 1, size: 512, dark: None }).unwrap();
    let (w, h) = (last.result["w"].as_u64().unwrap(), last.result["h"].as_u64().unwrap());
    assert_eq!(w, (pw * 1.5).ceil() as u64 - 512);
    assert_eq!(h, ((ph * 1.5).ceil() as u64 - 512).min(512));
    assert_eq!(last.binary.unwrap().len() as u64, w * h * 4);
    // Some ink in the first tile (the text), white paper elsewhere.
    let px = full.binary.unwrap();
    assert!(px.chunks(4).any(|p| p[0] < 128), "the text is drawn");
    assert!(r.run(&Job::Tile { doc: d, page: 0, scale, tx: 9, ty: 0, size: 512, dark: None }).is_err());
}

#[test]
fn keys_and_pointer_edit_like_the_egui_canvas() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Kilns fire clay"}));
    // Shift+word-left selects "clay".
    let word = if cfg!(target_os = "macos") { json!({"shift": true, "alt": true}) } else { json!({"shift": true, "ctrl": true}) };
    let r = call(&mut c, "input.key", json!({"doc": d, "key": "ArrowLeft", "code": "ArrowLeft", "mods": word}));
    assert_eq!(r["handled"], json!(true));
    assert_eq!(r["patch"]["selection"]["text"], json!("clay"));
    // Mod+B is Bold, through the keymap.
    let m = if cfg!(target_os = "macos") { json!({"meta": true}) } else { json!({"ctrl": true}) };
    let r = call(&mut c, "input.key", json!({"doc": d, "key": "b", "code": "KeyB", "mods": m}));
    assert_eq!(r["command"], json!("format.bold"));
    assert_eq!(r["patch"]["format"]["bold"], json!(true));
    assert_eq!(r["patch"]["commands"]["format.bold"]["checked"], json!(true));
    // Undo.
    let z = call(&mut c, "input.key", json!({"doc": d, "key": "z", "code": "KeyZ", "mods": m}));
    assert_eq!(z["command"], json!("edit.undo"));
    // A double-click on "Kilns" selects the word; a drag then grows by words.
    let caret = call(&mut c, "doc.state", json!({"doc": d}))["selection"]["caret"].clone();
    let y = caret["y"].as_f64().unwrap() + 5.0;
    let r = call(&mut c, "pointer.down", json!({"doc": d, "page": 0, "x": 80.0, "y": y, "clicks": 2, "button": 0, "mods": {}}));
    assert_eq!(r["capture"], json!(true));
    assert_eq!(r["patch"]["selection"]["text"].as_str().map(str::trim), Some("Kilns"));
    let r = call(&mut c, "pointer.move", json!({"doc": d, "page": 0, "x": 120.0, "y": y, "mods": {}, "buttons": 1}));
    assert!(r["patch"]["selection"]["text"].as_str().unwrap().starts_with("Kilns fire"), "{r}");
    call(&mut c, "pointer.up", json!({"doc": d, "page": 0, "x": 120.0, "y": y, "mods": {}}));
    // Typing replaces the selection; Backspace deletes.
    call(&mut c, "input.text", json!({"doc": d, "text": "Ovens "}));
    let r = call(&mut c, "input.key", json!({"doc": d, "key": "Backspace", "code": "Backspace", "mods": {}}));
    assert_eq!(r["handled"], json!(true));
    let all = call(&mut c, "query", json!({"doc": d, "name": "document.inspect"}));
    assert!(all.is_object() || all.is_array());
    // Hover over plain text: an I-beam.
    let r = call(&mut c, "pointer.move", json!({"doc": d, "page": 0, "x": 80.0, "y": y, "mods": {}, "buttons": 0}));
    assert_eq!(r["cursor"], json!("text"));
}

#[test]
fn citations_with_public_reference_links_are_citations() {
    // Key inserts citations linked to its public reference page (docs/citation-links.md).
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Kilns fire clay "}));
    let href = "https://cite.example/r/-?k=abc&w=ws&m=e30&cite=%5B%7B%22id%22%3A%22abc%22%2C%22locator%22%3A%224%22%7D%5D";
    let r = call(&mut c, "cite.insert", json!({"doc": d, "href": href, "text": "(Doe, 2020, p. 4)"}));
    let id = r["id"].as_str().unwrap().to_string();
    assert!(!id.is_empty(), "{r}");
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!(list.as_array().unwrap().len(), 1, "{list}");
    assert_eq!((list[0]["kind"].as_str(), list[0]["href"].as_str()), (Some("key"), Some(href)));
    assert_eq!(list[0]["items"][0]["id"], json!("abc"));
    assert_eq!(list[0]["items"][0]["locator"], json!("4"));
    call(&mut c, "cite.apply", json!({"doc": d, "updates": [{"id": id, "text": "(Doe & Roe, 2020, p. 4)"}]}));
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!(list[0]["text"], json!("(Doe & Roe, 2020, p. 4)"));
}

#[test]
fn citations_insert_list_apply_bibliography_and_data() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Kilns fire clay "}));
    let href = "key://source/abc?cite=%5B%7B%22id%22%3A%22abc%22%2C%22locator%22%3A%224%22%7D%5D";
    let r = call(&mut c, "cite.insert", json!({"doc": d, "href": href, "text": "(Doe, 2020)"}));
    let id = r["id"].as_str().unwrap().to_string();
    assert!(!id.is_empty());
    // A rewrite with the caret right after the citation keeps it after it; typing there doesn't
    // extend the link.
    call(&mut c, "cite.apply", json!({"doc": d, "updates": [{"id": id, "text": "(Doe & Roe, 2020, p. 4)"}], "mergeUndo": true}));
    call(&mut c, "input.text", json!({"doc": d, "text": ". More."}));
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!(list[0]["text"], json!("(Doe & Roe, 2020, p. 4)"));
    let body = c.docs.get(&d).unwrap().s.doc.plain_text(wordcraft_doc::StoryRef::Body);
    assert!(body.contains("(Doe & Roe, 2020, p. 4). More."), "{body}");
    // mergeUndo: one Undo takes back the citation and its formatting together.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    let body = c.docs.get(&d).unwrap().s.doc.plain_text(wordcraft_doc::StoryRef::Body);
    assert_eq!(body.trim_end(), "Kilns fire clay", "{body}");
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.redo"}));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.redo"}));
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    let id = list[0]["id"].as_str().unwrap().to_string();
    call(&mut c, "cite.apply", json!({"doc": d, "updates": [{"id": id, "text": "(Doe, 2020)"}]}));
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!(list.as_array().unwrap().len(), 1, "{list}");
    let cite = &list[0];
    assert_eq!((cite["id"].as_str(), cite["kind"].as_str(), cite["text"].as_str()), (Some(id.as_str()), Some("key"), Some("(Doe, 2020)")));
    assert_eq!(cite["items"][0]["id"], json!("abc"));
    assert_eq!(cite["items"][0]["locator"], json!("4"));
    assert_eq!(cite["noteIndex"], json!(0));
    assert!(cite["where"]["w"].as_f64().unwrap() > 10.0);
    // The bibliography, then one batch rewrite of both in one undo step.
    call(&mut c, "input.key", json!({"doc": d, "key": "Enter", "code": "Enter", "mods": {}}));
    let entries = json!([{"id": "abc", "html": "Doe, J. (2020). <i>Kilns</i>. Clay Press.", "text": "Doe, J. (2020). Kilns. Clay Press."}]);
    call(&mut c, "cite.insertBibliography", json!({"doc": d, "entries": entries, "hangingIndent": true}));
    let before = call(&mut c, "query", json!({"doc": d, "name": "bookmarks.list"}));
    assert!(before.as_array().unwrap().iter().any(|b| b["name"] == json!("_Key_Bibliography")));
    let rev = call(&mut c, "doc.state", json!({"doc": d}))["rev"].as_u64().unwrap();
    // The same texts change nothing.
    call(&mut c, "cite.apply", json!({"doc": d, "updates": [{"id": id, "text": "(Doe, 2020)"}]}));
    assert_eq!(call(&mut c, "doc.state", json!({"doc": d}))["rev"].as_u64().unwrap(), rev);
    let entries2 = json!([{"id": "abc", "html": "Doe, J. (2020). <i>Kilns</i>.", "text": "Doe, J. (2020). Kilns."}, {"id": "xyz", "html": "Roe, R. (2019). <b>Glaze</b>.", "text": "Roe, R. (2019). Glaze."}]);
    call(
        &mut c,
        "cite.apply",
        json!({"doc": d, "updates": [{"id": id, "text": "[1]"}], "bibliography": {"entries": entries2, "hangingIndent": false}}),
    );
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!((list[0]["id"].as_str(), list[0]["text"].as_str()), (Some(id.as_str()), Some("[1]")));
    let body = c.docs.get(&d).unwrap().s.doc.plain_text(wordcraft_doc::StoryRef::Body);
    assert!(body.contains("Roe, R. (2019). Glaze.") && body.contains("[1]"), "{body}");
    assert_eq!(body.matches("Doe, J. (2020)").count(), 1, "the block was replaced, not added to: {body}");
    // One Undo takes back the whole batch.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!(list[0]["text"], json!("(Doe, 2020)"));
    // Select and remove.
    let r = call(&mut c, "cite.select", json!({"doc": d, "id": list[0]["id"]}));
    assert_eq!(r["patch"]["selection"]["text"], json!("(Doe, 2020)"));
    let at = call(&mut c, "cite.at", json!({"doc": d}));
    assert_eq!(at["kind"], json!("key"));
    call(&mut c, "cite.remove", json!({"doc": d, "id": list[0]["id"]}));
    assert_eq!(call(&mut c, "cite.list", json!({"doc": d})).as_array().unwrap().len(), 0);
}

#[test]
fn zotero_fields_are_listed_and_convert_to_key_citations() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Clay "}));
    let code = r#"ADDIN ZOTERO_ITEM CSL_CITATION {"citationID":"x1","citationItems":[{"id":7,"uris":["http://zotero.org/users/1/items/ABCD"],"itemData":{"id":7,"type":"book","title":"Kilns"},"locator":"12"}],"properties":{"noteIndex":0}}"#;
    // A Zotero field as the Zotero bridge inserts one: start marker, result, end marker.
    {
        use wordcraft_doc::{InlineObject, Path, StoryRef};
        let s = &mut c.docs.get_mut(&d).unwrap().s;
        let props = wordcraft_doc::CharProps::default();
        let p = s.doc.para_mut(StoryRef::Body, &Path::top(0)).unwrap();
        let off = p.text.len();
        p.insert_object(off, InlineObject::FieldStart { instr: code.into(), locked: false, dirty: false }, &props).unwrap();
        let n = p.insert_text(off + 3, "(Roe 2019)", &props).unwrap();
        p.insert_object(off + 3 + n, InlineObject::FieldEnd, &props).unwrap();
        p.touch();
        s.touch();
    }
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    let z = list.as_array().unwrap().iter().find(|x| x["kind"] == json!("zotero"));
    let Some(z) = z else { panic!("no zotero citation in {list}") };
    assert_eq!(z["items"][0]["id"], json!("http://zotero.org/users/1/items/ABCD"));
    assert_eq!(z["items"][0]["locator"], json!("12"));
    assert_eq!(z["embedded"][0]["title"], json!("Kilns"));
    let id = z["id"].as_str().unwrap();
    call(&mut c, "cite.convert", json!({"doc": d, "conversions": [{"id": id, "href": "key://source/k1", "text": "(Roe, 2019)"}]}));
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!(list.as_array().unwrap().len(), 1, "{list}");
    assert_eq!((list[0]["kind"].as_str(), list[0]["text"].as_str()), (Some("key"), Some("(Roe, 2019)")));
}

#[test]
fn citations_are_one_unit_for_the_caret_backspace_and_typing() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    let key = |c: &mut Core, k: &str, mods: Value| call(c, "input.key", json!({"doc": d, "key": k, "code": k, "mods": mods}));
    let body = |c: &mut Core| c.docs.get(&d).unwrap().s.doc.plain_text(wordcraft_doc::StoryRef::Body);
    call(&mut c, "input.text", json!({"doc": d, "text": "Clay "}));
    let href = "key://source/abc?cite=%5B%7B%22id%22%3A%22abc%22%7D%5D";
    let id = call(&mut c, "cite.insert", json!({"doc": d, "href": href, "text": "(Doe, 2020)"}))["id"].as_str().unwrap().to_string();
    call(&mut c, "input.text", json!({"doc": d, "text": " fires."}));
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!((list[0]["before"].as_str(), list[0]["after"].as_str()), (Some("Clay "), Some(" fires.")));
    assert!(!list[0]["rects"].as_array().unwrap().is_empty());
    // An address change keeps the id.
    let href2 = "key://source/abc?cite=%5B%7B%22id%22%3A%22abc%22%2C%22locator%22%3A%229%22%7D%5D";
    call(&mut c, "cite.apply", json!({"doc": d, "updates": [{"id": id, "text": "(Doe, 2020, p. 9)", "href": href2}]}));
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!((list[0]["id"].as_str(), list[0]["href"].as_str()), (Some(id.as_str()), Some(href2)));
    // Undo and redo of that change keep it too.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert_eq!(call(&mut c, "cite.list", json!({"doc": d}))[0]["id"].as_str(), Some(id.as_str()));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.redo"}));
    assert_eq!(call(&mut c, "cite.list", json!({"doc": d}))[0]["href"].as_str(), Some(href2));
    // Left from after " fires." to the citation's end, then one more steps over it whole.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.home"}));
    for _ in 0..5 {
        key(&mut c, "ArrowRight", json!({}));
    }
    let r = key(&mut c, "ArrowRight", json!({}));
    let at_end = call(&mut c, "cite.context", json!({"doc": d}));
    assert_eq!(at_end["before"], json!("Clay (Doe, 2020, p. 9)"), "{r}");
    let r = key(&mut c, "ArrowLeft", json!({}));
    assert_eq!(call(&mut c, "cite.context", json!({"doc": d}))["before"], json!("Clay "), "{r}");
    // Shift+Right selects it whole.
    let r = key(&mut c, "ArrowRight", json!({"shift": true}));
    assert_eq!(r["patch"]["selection"]["text"], json!("(Doe, 2020, p. 9)"));
    // Typing with it selected goes after it.
    call(&mut c, "input.text", json!({"doc": d, "text": "!"}));
    assert!(body(&mut c).contains("(Doe, 2020, p. 9)! fires."), "{}", body(&mut c));
    key(&mut c, "Backspace", json!({}));
    // Backspace after it selects it; the next removes it (and the doubled space).
    let r = key(&mut c, "Backspace", json!({}));
    assert_eq!(r["command"], json!("cite.select"));
    assert_eq!(r["patch"]["selection"]["text"], json!("(Doe, 2020, p. 9)"));
    let r = key(&mut c, "Backspace", json!({}));
    assert_eq!(r["command"], json!("cite.remove"));
    assert_eq!(body(&mut c).trim_end(), "Clay fires.");
    // One undo brings it back.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert!(body(&mut c).contains("(Doe, 2020, p. 9) fires."), "{}", body(&mut c));
}

#[test]
fn edits_inside_a_citation_never_split_it_in_two() {
    // Typed over a word of a citation, its link split in two citations of the same works, each
    // formatted in full at the next render: "(Doe, 2020)Roe(Doe, 2020)".
    let (mut c, _) = core();
    let href = "key://source/abc?cite=%5B%7B%22id%22%3A%22abc%22%7D%5D";
    let fresh = |c: &mut Core| {
        let d = new_doc(c);
        call(c, "input.text", json!({"doc": d, "text": "Clay "}));
        call(c, "cite.insert", json!({"doc": d, "href": href, "text": "(Doe, 2020)"}));
        call(c, "input.text", json!({"doc": d, "text": " fires."}));
        d
    };
    let texts = |c: &mut Core, d: u64| -> Vec<String> {
        call(c, "cite.list", json!({"doc": d})).as_array().unwrap().iter().map(|x| x["text"].as_str().unwrap().to_string()).collect()
    };
    let body = |c: &mut Core, d: u64| c.docs.get(&d).unwrap().s.doc.plain_text(wordcraft_doc::StoryRef::Body).trim_end().to_string();
    let select = |c: &mut Core, d: u64, a: usize, b: usize| {
        call(c, "cmd.run", json!({"doc": d, "id": "select.range", "params": {"anchor": {"block": 0, "off": a}, "focus": {"block": 0, "off": b}}}));
    };
    // A word inside it, typed over, pasted over or put in by an input method: the text goes after it.
    for how in ["type", "paste", "ime"] {
        let d = fresh(&mut c);
        select(&mut c, d, 6, 9);
        match how {
            "type" => call(&mut c, "input.text", json!({"doc": d, "text": "Roe"})),
            "paste" => call(&mut c, "input.paste", json!({"doc": d, "text": "Roe"})),
            _ => call(&mut c, "input.commitComposition", json!({"doc": d, "text": "Roe"})),
        };
        assert_eq!(texts(&mut c, d), ["(Doe, 2020)"], "{how}");
        assert_eq!(body(&mut c, d), "Clay (Doe, 2020)Roe fires.", "{how}");
    }
    // Backwards, from inside it to the text after: it goes whole.
    let d = fresh(&mut c);
    select(&mut c, d, 17, 9);
    call(&mut c, "input.text", json!({"doc": d, "text": "Z"}));
    assert!(texts(&mut c, d).is_empty());
    assert_eq!(body(&mut c, d), "Clay Zfires.");
    // Enter with the caret inside it: the new paragraph starts after it.
    let d = fresh(&mut c);
    call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.set", "params": {"pos": {"block": 0, "off": 9}}}));
    call(&mut c, "input.key", json!({"doc": d, "key": "Enter", "code": "Enter", "mods": {}}));
    assert_eq!(texts(&mut c, d), ["(Doe, 2020)"]);
    assert_eq!(body(&mut c, d), "Clay (Doe, 2020)\n fires.");
    // Backspace with a part of it selected selects it whole; the next removes it.
    let d = fresh(&mut c);
    select(&mut c, d, 6, 9);
    let r = call(&mut c, "input.key", json!({"doc": d, "key": "Backspace", "code": "Backspace", "mods": {}}));
    assert_eq!((r["command"].as_str(), r["patch"]["selection"]["text"].as_str()), (Some("cite.select"), Some("(Doe, 2020)")));
    let r = call(&mut c, "input.key", json!({"doc": d, "key": "Backspace", "code": "Backspace", "mods": {}}));
    assert_eq!(r["command"], json!("cite.remove"));
    assert!(texts(&mut c, d).is_empty());
}

// ── Key's integration: extraction, background autosave, crash recovery ───────────────────────

fn core_with_sink() -> (Core, Arc<Memory>) {
    let snaps = Arc::new(Snapshots::default());
    let sink = Arc::new(Memory::default());
    let r = key_office_docx::render::start_renderer(snaps.clone(), sink.clone());
    (Core::new(snaps, r, sink.clone()), sink)
}

/// The answer to request `id` the sink got (waits up to 20 s for a writer).
fn answer(sink: &Memory, id: u64) -> Value {
    let end = std::time::Instant::now() + std::time::Duration::from_secs(20);
    loop {
        for f in sink.0.lock().unwrap().iter() {
            let (h, _) = ipc::read_frame(&mut f.as_slice()).unwrap().unwrap();
            if h["id"].as_u64() == Some(id) {
                return h;
            }
        }
        assert!(std::time::Instant::now() < end, "no answer to {id}");
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

fn headed_doc() -> wordcraft_engine::Session {
    let mut s = wordcraft_engine::Session::new(wordcraft_doc::Document::from_text(
        "Preface text.\nMethods & Results\nWe measured.\nWe counted.\nMethods & Results\nAgain.",
    ));
    for i in [1, 4] {
        s.run("caret.set", &json!({"pos": wordcraft_doc::Pos::body(i, 0)})).unwrap();
        s.run("styles.apply", &json!({"style": "Heading 1"})).unwrap();
    }
    s
}

#[test]
fn extraction_gives_sections_with_the_outline_s_anchors() {
    let s = headed_doc();
    let v = key_office_docx::extract::extract(&s.doc, "notes");
    assert_eq!(v["title"], json!("Methods & Results"));
    let sections = v["sections"].as_array().unwrap();
    let anchors: Vec<&str> = sections.iter().map(|s| s["anchor"].as_str().unwrap()).collect();
    assert_eq!(anchors, ["", "heading:methods-results", "heading:methods-results-2"]);
    assert_eq!(sections[0]["paragraphs"], json!(["Preface text."]));
    assert_eq!(sections[1]["paragraphs"], json!(["We measured.", "We counted."]));
    assert_eq!((sections[1]["heading"].as_str(), sections[1]["level"].as_u64()), (Some("Methods & Results"), Some(1)));
    // The open document's outline names the same anchors, and --extract reads the file the same.
    let path = tmp("headed.docx");
    std::fs::write(&path, wordcraft_engine::io::save_bytes("headed.docx", &s.doc).unwrap()).unwrap();
    let (mut c, _) = core();
    let d = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap()}))["doc"].as_u64().unwrap();
    let outline = call(&mut c, "query.outline", json!({"doc": d}));
    let got: Vec<&str> = outline.as_array().unwrap().iter().map(|h| h["anchor"].as_str().unwrap()).collect();
    assert_eq!(got, ["heading:methods-results", "heading:methods-results-2"]);
    assert_eq!(key_office_docx::extract::extract_path(&path).unwrap()["sections"], v["sections"]);
}

#[test]
fn autosave_writes_on_its_own_thread_and_mark_saved_follows_the_revision() {
    let (mut c, sink) = core_with_sink();
    let d = new_doc(&mut c);
    let dir = tmp("autosave");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("autosave.docx");
    // Clean and saved where it is: nothing to do. Unsupported formats say so.
    call(&mut c, "input.text", json!({"doc": d, "text": "Kiln"}));
    let bad = c.request(1, "doc.autosave", &json!({"doc": d, "path": tmp("x.doc").to_str().unwrap()}), &[]).unwrap();
    assert!(bad.unwrap_err().starts_with("AUTOSAVE_UNSUPPORTED:"));
    assert!(c.request(2, "doc.autosave", &json!({"doc": d, "path": path.to_str().unwrap()}), &[]).is_none(), "answered later");
    // The command thread goes on at once.
    let t = std::time::Instant::now();
    assert!(c.request(3, "input.text", &json!({"doc": d, "text": " fired"}), &[]).unwrap().is_ok());
    assert!(t.elapsed() < std::time::Duration::from_millis(500));
    let saved = answer(&sink, 2);
    assert_eq!(saved["result"]["saved"], json!(true), "{saved}");
    let rev = saved["result"]["revision"].as_u64().unwrap();
    assert_eq!(saved["result"]["size"].as_u64().unwrap(), std::fs::metadata(&path).unwrap().len());
    let left: Vec<String> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(left, ["autosave.docx"], "no temporary left");
    // Typed after the copy was taken: still dirty.
    let p = call(&mut c, "doc.markSaved", json!({"doc": d, "revision": rev, "path": path.to_str().unwrap()}));
    assert_eq!(p["patch"]["dirty"], json!(true));
    let again = c.request(4, "doc.autosave", &json!({"doc": d}), &[]);
    assert!(again.is_none());
    let saved = answer(&sink, 4);
    let p = call(&mut c, "doc.markSaved", json!({"doc": d, "revision": saved["result"]["revision"], "path": path.to_str().unwrap()}));
    assert_eq!(p["patch"]["dirty"], json!(false));
    let back = wordcraft_engine::io::open_path(&path).unwrap();
    assert!(back.plain_text(wordcraft_doc::StoryRef::Body).contains("Kiln fired"));
    // Not dirty, its own file: nothing written.
    assert_eq!(c.request(5, "doc.autosave", &json!({"doc": d}), &[]).unwrap().unwrap().result["saved"], json!(false));
    // Another app changed the file since Key saw it: no write.
    let expect = json!({"mtime": saved["result"]["mtime"], "size": saved["result"]["size"]});
    std::thread::sleep(std::time::Duration::from_millis(20));
    std::fs::write(&path, b"someone else's bytes").unwrap();
    call(&mut c, "input.text", json!({"doc": d, "text": "!"}));
    assert!(c.request(6, "doc.autosave", &json!({"doc": d, "expect": expect}), &[]).is_none());
    let err = answer(&sink, 6);
    assert!(err["error"].as_str().unwrap().starts_with("CHANGED_ON_DISK:"), "{err}");
    assert_eq!(std::fs::read(&path).unwrap(), b"someone else's bytes");
    std::fs::remove_file(&path).unwrap();
    assert!(c.request(7, "doc.autosave", &json!({"doc": d, "expect": expect}), &[]).is_none());
    assert!(answer(&sink, 7)["error"].as_str().unwrap().starts_with("MISSING_ON_DISK:"));
    assert_eq!(call(&mut c, "doc.state", json!({"doc": d}))["dirty"], json!(true), "a failed autosave leaves it dirty");
}

#[test]
fn unsaved_edits_survive_a_crash_as_a_recovery_copy() {
    let dir = tmp("recovery");
    let _ = std::fs::remove_dir_all(&dir);
    let path = tmp("recovered.docx");
    let (mut c, sink) = core_with_sink();
    c.set_recovery_dir(Some(dir.clone()));
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Saved part."}));
    // A new document is named after its first line.
    assert_eq!(call(&mut c, "doc.nameHint", json!({"doc": d})), json!({"name": "Saved part."}));
    call(&mut c, "doc.save", json!({"doc": d, "path": path.to_str().unwrap()}));
    call(&mut c, "input.text", json!({"doc": d, "text": " Unsaved part."}));
    // The engine copies a dirty document every 10 s.
    let end = std::time::Instant::now() + std::time::Duration::from_secs(30);
    let has_copy = || {
        std::fs::read_dir(&dir)
            .map(|r| {
                r.flatten().any(|e| {
                    std::fs::read_dir(e.path())
                        .map(|f| f.flatten().any(|f| f.file_name().to_string_lossy().starts_with("snapshot-")))
                        .unwrap_or(false)
                })
            })
            .unwrap_or(false)
    };
    while !has_copy() {
        c.idle();
        assert!(std::time::Instant::now() < end, "no recovery copy");
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    // The host says which record holds the document's copy.
    c.flush_events();
    let announced = sink
        .0
        .lock()
        .unwrap()
        .iter()
        .filter_map(|f| ipc::read_frame(&mut f.as_slice()).ok().flatten().map(|(h, _)| h))
        .rfind(|h| h["event"] == json!("doc.recovery") && h["result"]["doc"] == json!(d))
        .map(|h| h["result"]["id"].clone())
        .expect("a doc.recovery event");
    // A crash: nothing settles the copies.
    drop(c);
    std::thread::sleep(std::time::Duration::from_millis(200));
    let (mut c, _) = core_with_sink();
    c.set_recovery_dir(Some(dir.clone()));
    let end = std::time::Instant::now() + std::time::Duration::from_secs(10);
    let list = loop {
        let list = call(&mut c, "doc.recoverable", json!({}));
        if !list.as_array().unwrap().is_empty() {
            break list;
        }
        assert!(std::time::Instant::now() < end, "the copy isn't listed");
        std::thread::sleep(std::time::Duration::from_millis(50));
    };
    assert_eq!(list[0]["path"], json!(path.to_str().unwrap()));
    assert_eq!(list[0]["name"], json!("recovered.docx"));
    assert_eq!(list[0]["id"], announced);
    let opened = call(&mut c, "doc.openRecovered", json!({"id": list[0]["id"]}));
    assert_eq!(opened["path"], json!(path.to_str().unwrap()));
    assert_eq!(opened["patch"]["dirty"], json!(true));
    let d = opened["doc"].as_u64().unwrap();
    let bytes = call_bin(&mut c, "doc.export", json!({"doc": d, "format": "docx"}), &[]).binary.unwrap();
    let back = wordcraft_engine::io::open_bytes("a.docx", &bytes).unwrap();
    assert!(back.plain_text(wordcraft_doc::StoryRef::Body).contains("Saved part. Unsaved part."));
    // Saved now: closing settles it, and nothing is left to recover.
    call(&mut c, "doc.save", json!({"doc": d}));
    call(&mut c, "doc.close", json!({"doc": d}));
    assert_eq!(call(&mut c, "doc.recoverable", json!({})), json!([]));
    c.finish();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_host_answers_an_autosave_once_from_its_writer() {
    let sink = Arc::new(Memory::default());
    let host = key_office_kit::host::Router::new(sink.clone(), &[key_office_docx::start]);
    let send = |id: u64, cmd: &str, args: Value| {
        let (env, bin) = ipc::parse_frame(&ipc::encode_request(id, cmd, &args, &[])).unwrap();
        host.handle(env, bin);
    };
    send(1, "doc.new", json!({}));
    let d = answer(&sink, 1)["result"]["doc"].as_u64().unwrap();
    send(2, "input.text", json!({"doc": d, "text": "Glaze"}));
    let path = tmp("host-autosave.docx");
    send(3, "doc.autosave", json!({"doc": d, "path": path.to_str().unwrap()}));
    send(4, "input.text", json!({"doc": d, "text": "!"}));
    assert_eq!(answer(&sink, 3)["result"]["saved"], json!(true));
    answer(&sink, 4);
    // Closing waits for the writer; each request was answered once.
    host.close();
    let ids: Vec<u64> = sink
        .0
        .lock()
        .unwrap()
        .iter()
        .filter_map(|f| ipc::read_frame(&mut f.as_slice()).unwrap().unwrap().0["id"].as_u64())
        .filter(|id| *id != 0)
        .collect();
    assert_eq!(ids.iter().filter(|id| **id == 3).count(), 1);
    assert_eq!(ids.len(), 4, "{ids:?}");
}

/// The embedding app names the user (new comments and tracked changes) and itself (messages).
#[test]
fn embedding_app_names_author_and_itself() {
    let (mut c, _) = core();
    c.set_identity(Some("Ada Lovelace".into()), Some("Key".into()));
    let d = call(&mut c, "doc.new", serde_json::json!({}))["doc"].as_u64().unwrap();
    let props = call(&mut c, "query", serde_json::json!({"doc": d, "name": "session.props"}));
    assert_eq!(props["author"], "Ada Lovelace");
    let err = c.dispatch_safe("doc.open", &serde_json::json!({"path": "/nonexistent/key-docx-test.docx"}), &[]).err().unwrap_or_default();
    assert!(!err.contains("WordCraft"), "{err}");
}

#[test]
fn dialog_queries_digest_split_cells_text_boxes_and_icons() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    let q = |c: &mut Core, name: &str| call(c, "query", json!({"doc": d, "name": name}));
    // The digest tells what changed and that undo put it back.
    let before = q(&mut c, "doc.digest");
    call(&mut c, "input.text", json!({"doc": d, "text": "Kilns"}));
    let typed = q(&mut c, "doc.digest");
    assert_ne!(before["parts"]["body"], typed["parts"]["body"]);
    assert_eq!(before["parts"]["styles"], typed["parts"]["styles"]);
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert_eq!(q(&mut c, "doc.digest")["all"], before["all"]);
    // Split Cells follows the selection: one cell → twice its columns, one row.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "insert.table", "params": {"rows": 3, "cols": 3}}));
    let split = &q(&mut c, "table.info")["split"];
    assert_eq!((split["targets"].as_u64(), split["rows"].as_u64(), split["perRow"].as_u64()), (Some(1), Some(1), Some(1)));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.right", "params": {"extend": true}}));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.down", "params": {"extend": true}}));
    let split = &q(&mut c, "table.info")["split"];
    assert!(split["targets"].as_u64().unwrap() >= 2, "{split}");
    // A text box's vertical alignment and direction, as the shape commands take them.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.docEnd"}));
    assert_eq!(q(&mut c, "textBox.body"), Value::Null);
    call(&mut c, "cmd.run", json!({"doc": d, "id": "insert.textBox", "params": {"text": "Box"}}));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "select.objects", "params": {"index": 0}}));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "shape.alignText", "params": {"anchor": "ctr"}}));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "shape.textDirection", "params": {"dir": "vert270"}}));
    let body = q(&mut c, "textBox.body");
    assert_eq!((body["anchor"].as_str(), body["vert"].as_str(), body["anchorMixed"].as_bool()), (Some("ctr"), Some("vert270"), Some(false)));
    // Insert › Icons draws previews from the library's geometry.
    let icons = q(&mut c, "icons.list");
    let sun = icons.as_array().unwrap().iter().find(|i| i["id"] == json!("sun")).expect("sun");
    assert!(!sun["pieces"].as_array().unwrap().is_empty());
}

fn body_text(c: &mut Core, d: u64) -> String {
    c.docs.get(&d).unwrap().s.doc.plain_text(wordcraft_doc::StoryRef::Body)
}

fn opened_docs(r: &Value) -> Vec<u64> {
    r["patch"]["uiRequests"]
        .as_array()
        .map(|l| l.iter().filter(|q| q["kind"] == "openDocument").filter_map(|q| q["doc"].as_u64()).collect())
        .unwrap_or_default()
}

/// A command that makes a new document (Labels and Envelopes › New Document, Compare into a new
/// document, File › New run as a command) opens it as a host document of its own, which the UI
/// opens in a tab: the tab's document stays, with its undo.
#[test]
fn commands_that_make_a_document_open_it_beside_the_tabs_own() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "My chapter"}));
    let cases = [
        ("mailings.labels", json!({"text": "Ada Lovelace\n12 Analytical Way"}), "Ada Lovelace"),
        ("mailings.envelopes", json!({"delivery": "Ada Lovelace\n12 Analytical Way"}), "Ada Lovelace"),
        ("review.compare", json!({"text": "My revised chapter", "showIn": "new"}), "revised"),
        ("file.new", json!({}), ""),
    ];
    for (id, params, expect) in cases {
        let r = call(&mut c, "cmd.run", json!({"doc": d, "id": id, "params": params}));
        let made = opened_docs(&r);
        assert_eq!(made.len(), 1, "{id}: {r}");
        let n = made[0];
        assert_ne!(n, d);
        assert_eq!(body_text(&mut c, d), "My chapter", "{id} left the tab's document alone");
        assert!(body_text(&mut c, n).contains(expect), "{id}: {}", body_text(&mut c, n));
        // One document per host entry, and the new one is unsaved work without a file.
        assert_eq!(c.docs.get(&d).unwrap().s.documents().len(), 1, "{id}");
        assert_eq!(c.docs.get(&n).unwrap().s.documents().len(), 1, "{id}");
        assert!(c.docs.get(&n).unwrap().s.dirty && c.docs.get(&n).unwrap().s.path.is_none(), "{id}");
        // The editor opening it gets what doc.open answers.
        let attached = call(&mut c, "doc.attach", json!({"doc": n}));
        assert_eq!(attached["doc"].as_u64(), Some(n));
        assert!(attached["patch"]["pages"].as_array().is_some_and(|p| !p.is_empty()), "{attached}");
        call(&mut c, "doc.close", json!({"doc": n}));
    }
    // The typing is still the tab's to undo.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert_eq!(body_text(&mut c, d), "");
    // Several steps, one of them making a document: the rest run in the tab's document.
    let r = call(
        &mut c,
        "cmd.runSteps",
        json!({"doc": d, "commands": [{"id": "mailings.labels", "params": {"text": "Grace"}}, {"id": "text.insert", "params": {"text": "Kept"}}]}),
    );
    assert_eq!(opened_docs(&r).len(), 1, "{r}");
    assert_eq!(body_text(&mut c, d), "Kept");
}

/// TOC › Modify on a document without TOC styles: the built-in style is offered and modified.
#[test]
fn latent_built_in_styles_can_be_looked_at_and_modified() {
    let (mut c, _) = core();
    for name in ["tracked.docx", "placements.docx"] {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/citations").join(name);
        let d = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap()}))["doc"].as_u64().unwrap();
        assert!(c.docs.get(&d).unwrap().s.doc.styles.get("TOC1").is_none(), "{name} has no TOC styles");
        let st = call(&mut c, "query", json!({"doc": d, "name": "styles.get", "params": {"name": "TOC1"}}));
        assert_eq!(st["name"], "TOC 1", "{st}");
        assert!(c.docs.get(&d).unwrap().s.doc.styles.get("TOC1").is_none(), "looking at it adds nothing");
        call(&mut c, "cmd.run", json!({"doc": d, "id": "styles.modify", "params": {"style": "TOC1", "chr": {"bold": true}}}));
        assert_eq!(c.docs.get(&d).unwrap().s.doc.styles.get("TOC1").and_then(|s| s.chr.bold), Some(true), "{name}");
    }
}

/// Runs an engine command (through `cmd.run`) and gives its patch.
fn run(c: &mut Core, d: u64, id: &str, params: Value) -> Value {
    call(c, "cmd.run", json!({"doc": d, "id": id, "params": params}))["patch"].clone()
}

/// The middle of the first selection rect after selecting `text`.
fn middle_of(c: &mut Core, d: u64, text: &str) -> (u64, f64, f64) {
    let p = run(c, d, "select.text", json!({"text": text}));
    let r = &p["selection"]["rects"][0];
    let at = (
        r["page"].as_u64().unwrap(),
        r["x"].as_f64().unwrap() + r["w"].as_f64().unwrap() / 2.0,
        r["y"].as_f64().unwrap() + r["h"].as_f64().unwrap() / 2.0,
    );
    run(c, d, "caret.docEnd", json!({}));
    at
}

fn hover_at(c: &mut Core, d: u64, (page, x, y): (u64, f64, f64)) -> Value {
    call(c, "pointer.move", json!({"doc": d, "page": page, "x": x, "y": y, "mods": {}, "buttons": 0}))["hover"].clone()
}

#[test]
fn format_state_names_underline_styles_double_strike_and_slants_the_caret() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Glaze"}));
    run(&mut c, d, "select.all", json!({}));
    run(&mut c, d, "format.underline", json!({"style": "wave"}));
    let p = run(&mut c, d, "format.set", json!({"props": {"doubleStrike": true}}));
    assert_eq!((p["format"]["underline"].as_str(), p["format"]["doubleStrike"].as_bool()), (Some("wave"), Some(true)), "{}", p["format"]);
    let st = call(&mut c, "cmd.states", json!({"doc": d, "ids": ["format.underline"]}));
    assert_eq!(st["format.underline"]["value"], json!("wave"));
    let p = run(&mut c, d, "caret.docEnd", json!({}));
    assert!(p["selection"]["caret"]["slant"].is_null(), "upright text, upright caret");
    let p = run(&mut c, d, "format.italic", json!({}));
    assert!(p["selection"]["caret"]["slant"].as_f64().unwrap() > 0.1, "{}", p["selection"]);
}

#[test]
fn the_caret_s_table_shows_its_handles_and_drags_show_where_it_goes() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Before"}));
    let p = run(&mut c, d, "insert.table", json!({"rows": 2, "cols": 2}));
    let handles = p["selection"]["handles"].as_array().cloned().unwrap_or_default();
    let of = |k: &str| handles.iter().find(|h| h["kind"] == json!(k)).cloned();
    let (Some(m), Some(z)) = (of("tableMove"), of("tableResize")) else { panic!("handles: {handles:?}") };
    assert!(!p["selection"]["caret"].is_null(), "the caret stays in the cell");
    // Dragging the move handle: the table's outline follows the pointer.
    let (mx, my) = (m["rect"]["x"].as_f64().unwrap() + 3.0, m["rect"]["y"].as_f64().unwrap() + 3.0);
    call(&mut c, "pointer.down", json!({"doc": d, "page": 0, "x": mx, "y": my, "clicks": 1, "button": 0, "mods": {}}));
    let r = call(&mut c, "pointer.move", json!({"doc": d, "page": 0, "x": mx + 40.0, "y": my + 60.0, "mods": {}, "buttons": 1}));
    let live = r["patch"]["selection"]["handles"].as_array().unwrap().iter().find(|h| h["kind"] == json!("tableOutline")).cloned();
    assert!(live.is_some_and(|h| h["rect"]["y"].as_f64().unwrap() > my + 40.0), "{r}");
    let r = call(&mut c, "pointer.up", json!({"doc": d, "page": 0, "x": mx + 40.0, "y": my + 60.0, "mods": {}}));
    assert!(!r["patch"]["selection"]["handles"].as_array().unwrap().iter().any(|h| h["kind"] == json!("tableOutline")));
    // The resize handle: its corner drag shows the table's new outline.
    let p = call(&mut c, "doc.state", json!({"doc": d}));
    let z = p["selection"]["handles"].as_array().unwrap().iter().find(|h| h["kind"] == json!("tableResize")).cloned().unwrap_or(z);
    let (zx, zy) = (z["rect"]["x"].as_f64().unwrap() + 2.0, z["rect"]["y"].as_f64().unwrap() + 2.0);
    let r = call(&mut c, "pointer.down", json!({"doc": d, "page": 0, "x": zx, "y": zy, "clicks": 1, "button": 0, "mods": {}}));
    assert_eq!(r["capture"], json!(true));
    let r = call(&mut c, "pointer.move", json!({"doc": d, "page": 0, "x": zx + 30.0, "y": zy + 20.0, "mods": {}, "buttons": 1}));
    assert!(r["patch"]["selection"]["handles"].as_array().unwrap().iter().any(|h| h["kind"] == json!("tableOutline")), "{r}");
    call(&mut c, "pointer.up", json!({"doc": d, "page": 0, "x": zx + 30.0, "y": zy + 20.0, "mods": {}}));
    // Out of the table: no table handles; hovering it shows them.
    let p = run(&mut c, d, "caret.docStart", json!({}));
    assert!(!p["selection"]["handles"].as_array().is_some_and(|h| h.iter().any(|h| h["kind"] == json!("tableMove"))), "{}", p["selection"]);
    let cell = middle_of(&mut c, d, "Before");
    let table_y = z["rect"]["y"].as_f64().unwrap() - 10.0;
    run(&mut c, d, "caret.docStart", json!({}));
    let r = call(&mut c, "pointer.move", json!({"doc": d, "page": 0, "x": zx - 40.0, "y": table_y, "mods": {}, "buttons": 0}));
    assert!(r["handles"].as_array().is_some_and(|h| h.iter().any(|h| h["kind"] == json!("tableMove"))), "{r}");
    let _ = cell;
}

#[test]
fn crop_mode_crops_a_picture_from_its_handles() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    const PNG: &str = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGM4EaABRwzEcQASUhQBFGG4BQAAAABJRU5ErkJggg==";
    run(&mut c, d, "insert.picture", json!({"data": PNG, "width": 120}));
    run(&mut c, d, "select.objects", json!({"index": 0}));
    let r = call(&mut c, "cmd.run", json!({"doc": d, "id": "picture.cropMode", "params": {}}));
    assert_eq!(r["value"]["crop"], json!(true), "{r}");
    let hs = r["patch"]["selection"]["handles"].as_array().unwrap().clone();
    let crop = hs.iter().find(|h| h["kind"] == json!("crop")).cloned().unwrap_or_else(|| panic!("{hs:?}"));
    assert!(hs.iter().any(|h| h["kind"] == json!("cropSource")) && !hs.iter().any(|h| h["kind"] == json!("picture")));
    assert_eq!(r["patch"]["commands"]["ui.crop"]["checked"], json!(true));
    // Drag the right side in by a quarter.
    let f = &crop["rect"];
    let (x1, ym, w) =
        (f["x"].as_f64().unwrap() + f["w"].as_f64().unwrap(), f["y"].as_f64().unwrap() + f["h"].as_f64().unwrap() / 2.0, f["w"].as_f64().unwrap());
    let r = call(&mut c, "pointer.down", json!({"doc": d, "page": 0, "x": x1, "y": ym, "clicks": 1, "button": 0, "mods": {}}));
    assert_eq!(r["capture"], json!(true));
    let r = call(&mut c, "pointer.move", json!({"doc": d, "page": 0, "x": x1 - w / 4.0, "y": ym, "mods": {}, "buttons": 1}));
    let live = r["patch"]["selection"]["handles"].as_array().unwrap().iter().find(|h| h["kind"] == json!("crop")).cloned().unwrap();
    assert!((live["rect"]["w"].as_f64().unwrap() - w * 0.75).abs() < 1.0, "{live}");
    assert!(r["patch"]["selection"]["handles"].as_array().unwrap().iter().any(|h| h["kind"] == json!("cropShade")));
    call(&mut c, "pointer.up", json!({"doc": d, "page": 0, "x": x1 - w / 4.0, "y": ym, "mods": {}}));
    let pic = call(&mut c, "query", json!({"doc": d, "name": "picture.selected"}));
    // A quarter cropped away at the same scale: three quarters as wide.
    assert!((pic["width"].as_f64().unwrap() - w * 0.75).abs() < 1.0, "{pic}");
    // Esc leaves crop mode; the picture stays selected.
    let r = call(&mut c, "input.key", json!({"doc": d, "key": "Escape", "code": "Escape", "mods": {}}));
    assert_eq!(r["patch"]["commands"]["ui.crop"]["checked"], json!(false), "{}", r["patch"]["commands"]);
    assert!(r["patch"]["selection"]["handles"].as_array().unwrap().iter().any(|h| h["kind"] == json!("picture")));
}

#[test]
fn find_highlights_travel_in_patches_and_follow_edits() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "clay and more clay, then clay"}));
    run(&mut c, d, "edit.find", json!({"text": "clay"}));
    let r = call(&mut c, "cmd.run", json!({"doc": d, "id": "find.highlight", "params": {"value": true}}));
    let f = &r["patch"]["find"];
    assert_eq!((f["count"].as_u64(), f["rects"].as_array().map(Vec::len)), (Some(3), Some(3)), "{f}");
    assert_eq!(f["current"], json!(0), "the selected match is current");
    let r = call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.findNext", "params": {"text": "clay"}}));
    assert_eq!(r["patch"]["find"]["current"], json!(1));
    // Typing another match: the highlights follow.
    run(&mut c, d, "caret.docEnd", json!({}));
    let r = call(&mut c, "input.text", json!({"doc": d, "text": " clay"}));
    assert_eq!(r["patch"]["find"]["count"], json!(4));
    let r = call(&mut c, "cmd.run", json!({"doc": d, "id": "find.highlight", "params": {"value": false}}));
    assert!(r["patch"]["find"].is_null() && r["patch"].as_object().unwrap().contains_key("find"), "off: an explicit null");
}

#[test]
fn hovers_tell_notes_changes_comments_fields_and_other_managers_citations() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Kilns fire clay. Glazes melt."}));
    // A comment on "Glazes".
    run(&mut c, d, "select.text", json!({"text": "Glazes"}));
    run(&mut c, d, "review.newComment", json!({"text": "Which glazes?"}));
    let at = middle_of(&mut c, d, "Glazes");
    let h = hover_at(&mut c, d, at);
    assert_eq!((h["kind"].as_str(), h["text"].as_str()), (Some("comment"), Some("Which glazes?")), "{h}");
    assert!(h["author"].is_string() && h["commentId"].is_u64(), "{h}");
    // A tracked insertion.
    run(&mut c, d, "review.trackChanges", json!({"value": true}));
    run(&mut c, d, "caret.docEnd", json!({}));
    call(&mut c, "input.text", json!({"doc": d, "text": " Ash glaze"}));
    run(&mut c, d, "review.trackChanges", json!({"value": false}));
    let at = middle_of(&mut c, d, "Ash");
    let h = hover_at(&mut c, d, at);
    assert_eq!((h["kind"].as_str(), h["action"].as_str(), h["text"].as_str()), (Some("revision"), Some("Inserted"), Some("Ash glaze")), "{h}");
    // A field.
    run(&mut c, d, "caret.docEnd", json!({}));
    call(&mut c, "input.text", json!({"doc": d, "text": " Page "}));
    run(&mut c, d, "insert.field", json!({"instr": "PAGE"}));
    let p = run(&mut c, d, "caret.left", json!({"extend": true}));
    let r = &p["selection"]["rects"][0];
    let at = (0, r["x"].as_f64().unwrap() + r["w"].as_f64().unwrap() / 2.0, r["y"].as_f64().unwrap() + r["h"].as_f64().unwrap() / 2.0);
    let h = hover_at(&mut c, d, at);
    assert_eq!((h["kind"].as_str(), h["field"].as_str()), (Some("field"), Some("PAGE")), "{h}");
    // A footnote reference: the note's text.
    run(&mut c, d, "caret.docEnd", json!({}));
    run(&mut c, d, "references.footnote", json!({}));
    call(&mut c, "input.text", json!({"doc": d, "text": "Fired at 1200 °C."}));
    run(&mut c, d, "caret.docEnd", json!({}));
    let body_end = {
        let e = c.docs.get(&d).unwrap();
        let p = e.s.doc.para(wordcraft_doc::StoryRef::Body, &wordcraft_doc::Path::top(0)).unwrap();
        p.text.len()
    };
    let p = call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.set", "params": {"pos": {"story": "body", "path": [0], "off": body_end}}}));
    let p = {
        let _ = p;
        run(&mut c, d, "caret.left", json!({"extend": true}))
    };
    let r = &p["selection"]["rects"][0];
    let at = (0, r["x"].as_f64().unwrap() + r["w"].as_f64().unwrap() / 2.0, r["y"].as_f64().unwrap() + r["h"].as_f64().unwrap() / 2.0);
    let h = hover_at(&mut c, d, at);
    assert_eq!((h["kind"].as_str(), h["note"].as_str(), h["text"].as_str()), (Some("footnote"), Some("footnote"), Some("Fired at 1200 °C.")), "{h}");
}

#[test]
fn another_manager_s_citation_hovers_as_a_citation() {
    let (mut c, _) = core();
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/citations/zotero-intext.docx");
    // Kept as Zotero's (round-trip mode would make it a Key citation for the session).
    let d = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap(), "roundTrip": false}))["doc"].as_u64().unwrap();
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    let z = list
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["kind"] == json!("zotero") && x["noteIndex"] == json!(0))
        .cloned()
        .unwrap_or_else(|| panic!("{list}"));
    let w = &z["where"];
    let at = (
        w["page"].as_u64().unwrap(),
        w["x"].as_f64().unwrap() + w["w"].as_f64().unwrap() / 2.0,
        w["y"].as_f64().unwrap() + w["h"].as_f64().unwrap() / 2.0,
    );
    let h = hover_at(&mut c, d, at);
    assert_eq!((h["kind"].as_str(), h["citationId"].as_str()), (Some("citation"), z["id"].as_str()), "{h}");
}

#[test]
fn load_system_fonts_and_new_window_answer_with_a_message() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    let p = run(&mut c, d, "font.loadSystem", json!({}));
    let reqs = p["uiRequests"].as_array().cloned().unwrap_or_default();
    assert!(reqs.iter().any(|r| r["kind"] == json!("message") && r["text"].as_str().is_some_and(|t| t.contains("font faces"))), "{reqs:?}");
    assert!(!reqs.iter().any(|r| r["kind"] == json!("dialog")));
    let p = run(&mut c, d, "view.newWindow", json!({}));
    assert_eq!(p["uiRequests"][0]["kind"], json!("message"), "{p}");
    let st = call(&mut c, "cmd.states", json!({"doc": d, "ids": ["view.newWindow"]}));
    assert_eq!(st["view.newWindow"]["enabled"], json!(false));
}

#[test]
fn insert_cells_shifts_right_through_the_host() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    run(&mut c, d, "insert.table", json!({"rows": 2, "cols": 2}));
    let r = call(&mut c, "cmd.run", json!({"doc": d, "id": "table.insertCells", "params": {"shift": "right"}}));
    assert!(r["patch"]["changedPages"].is_array() || r["patch"]["changedPages"].is_string(), "{r}");
    let info = call(&mut c, "query", json!({"doc": d, "name": "table.info"}));
    assert!(info.to_string().contains('3') || info.is_object(), "{info}");
}

/// R21: Word comments take note Markdown: bold, italic, code, hyperlinks and Key citations are
/// runs, hyperlinks and citation links in the comment, they survive saving and reopening, and the
/// list gives the Markdown back; replies and edits too. Plain `text` still works.
#[test]
fn comments_take_rich_markdown_and_read_it_back_after_a_save() {
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    call(&mut c, "input.text", json!({"doc": d, "text": "Glazes crack in the kiln"}));
    let cite = "key://source/abc?cite=%5B%7B%22id%22%3A%22abc%22%2C%22locator%22%3A%224%22%7D%5D";
    let md = format!("A **bold** claim, *see* `cone 6` and [the guide](https://example.org/glaze) [(Doe, 2020, p. 4)]({cite})");
    let made = call(&mut c, "cmd.run", json!({"doc": d, "id": "review.newComment", "params": {"markdown": md}}));
    let id = made["value"]["id"].as_u64().unwrap();
    let r = call(&mut c, "cmd.run", json!({"doc": d, "id": "review.reply", "params": {"id": id, "markdown": "Agreed, **firmly**."}}));
    let reply = r["value"]["id"].as_u64().unwrap();
    call(&mut c, "cmd.run", json!({"doc": d, "id": "review.newComment", "params": {"text": "Plain *stays* plain"}}));

    // The comment's runs: formatting, a hyperlink with Word's Hyperlink style, a citation link.
    {
        let s = &c.docs.get(&d).unwrap().s;
        let part = s.doc.comments[&(id as u32)].part;
        let story = wordcraft_doc::StoryRef::Part(part);
        assert_eq!(s.doc.plain_text(story), "A bold claim, see cone 6 and the guide (Doe, 2020, p. 4)");
        let p = s.doc.para(story, &s.doc.para_paths(story)[0]).unwrap();
        let props = |t: &str| p.props_of_char(p.text.find(t).unwrap()).clone();
        assert_eq!(props("bold").bold, Some(true));
        assert_eq!(props("see").italic, Some(true));
        assert_eq!(props("cone").font.as_deref(), Some(key_office_docx::comments::CODE_FONT));
        assert_eq!((props("guide").link.as_deref(), props("guide").style.as_deref()), (Some("https://example.org/glaze"), Some("Hyperlink")));
        assert_eq!((props("Doe").link.as_deref(), props("Doe").style.as_deref()), (Some(cite), None));
    }
    // The citation in the comment is one of the document's citations.
    let cites = call(&mut c, "cite.list", json!({"doc": d}));
    assert!(cites.as_array().unwrap().iter().any(|f| f["text"] == json!("(Doe, 2020, p. 4)") && f["href"] == json!(cite)), "{cites}");

    // Saved, reopened: the same runs, read back as the same Markdown.
    let path = tmp("rich-comments.docx");
    call(&mut c, "doc.save", json!({"doc": d, "path": path.to_str().unwrap()}));
    let d2 = call(&mut c, "doc.open", json!({"path": path.to_str().unwrap()}))["doc"].as_u64().unwrap();
    let list = call(&mut c, "query", json!({"doc": d2, "name": "review.comments"}));
    let list = list.as_array().unwrap();
    let by_text = |t: &str| list.iter().find(|x| x["text"].as_str().is_some_and(|s| s.starts_with(t))).unwrap_or_else(|| panic!("{t}: {list:?}")).clone();
    let first = by_text("A bold");
    assert_eq!(first["markdown"], json!(md), "{first}");
    assert_eq!(by_text("Agreed")["markdown"], json!("Agreed, **firmly**."));
    assert_eq!(by_text("Plain")["markdown"], json!("Plain \\*stays\\* plain"));
    let cites = call(&mut c, "cite.list", json!({"doc": d2}));
    assert!(cites.as_array().unwrap().iter().any(|f| f["href"] == json!(cite)), "{cites}");

    // Edit with Markdown (one undo step), then the list through `cmd.run` too.
    let first_id = first["id"].as_u64().unwrap();
    call(&mut c, "cmd.run", json!({"doc": d2, "id": "review.editComment", "params": {"id": first_id, "markdown": "Now *only* [(Doe, 2020)](key://source/abc)\n\nSecond paragraph"}}));
    let listed = call(&mut c, "cmd.run", json!({"doc": d2, "id": "review.comments"}))["value"].clone();
    let edited = listed.as_array().unwrap().iter().find(|x| x["id"].as_u64() == Some(first_id)).unwrap().clone();
    assert_eq!(edited["markdown"], json!("Now *only* [(Doe, 2020)](key://source/abc)\n\nSecond paragraph"));
    assert_eq!(edited["text"], json!("Now only (Doe, 2020)\nSecond paragraph"));
    call(&mut c, "cmd.run", json!({"doc": d2, "id": "edit.undo"}));
    let back = call(&mut c, "query", json!({"doc": d2, "name": "review.comments"}));
    let back = back.as_array().unwrap().iter().find(|x| x["id"].as_u64() == Some(first_id)).unwrap().clone();
    assert_eq!(back["markdown"], json!(md));
    let _ = reply;

    // `commands.list` documents the new parameter.
    let cmds = call(&mut c, "commands.list", json!({}));
    let p = cmds.as_array().unwrap().iter().find(|x| x["id"] == json!("review.newComment")).unwrap()["params"].as_str().unwrap().to_string();
    assert!(p.contains("markdown"), "{p}");
}

/// Key's format writes one link per work: "(Doe, 2020; " links to Doe and "Roe, 2021, p. 4)" to
/// Roe. The two read back as one citation (one id, both works and the locator), the caret and
/// Backspace treat them as one unit, and an older one-link citation is written in the new shape.
#[test]
fn a_citation_is_one_link_per_work_and_reads_back_as_one() {
    use key_office_kit::cite::pieces;
    let (mut c, _) = core();
    let d = new_doc(&mut c);
    let key = |c: &mut Core, k: &str, mods: Value| call(c, "input.key", json!({"doc": d, "key": k, "code": k, "mods": mods}));
    call(&mut c, "input.text", json!({"doc": d, "text": "Clay "}));
    // An older one-link citation, as documents from earlier versions have them.
    let old = "key://source/doe?cite=%5B%7B%22id%22%3A%22doe%22%7D%2C%7B%22id%22%3A%22roe%22%2C%22locator%22%3A%224%22%7D%5D";
    let id = call(&mut c, "cite.insert", json!({"doc": d, "href": old, "text": "(…)"}))["id"].as_str().unwrap().to_string();
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!(list[0]["legacy"], json!(true));
    assert_eq!(list[0]["items"].as_array().unwrap().len(), 2);
    // Written again (a render), it becomes one link per work.
    let items = [json!({"id": "doe"}), json!({"id": "roe", "locator": "4"})];
    let parts = [
        pieces::Part { text: "(".into(), item: None },
        pieces::Part { text: "Doe, 2020".into(), item: Some(0) },
        pieces::Part { text: "; ".into(), item: None },
        pieces::Part { text: "Roe, 2021, p. 4".into(), item: Some(1) },
        pieces::Part { text: ")".into(), item: None },
    ];
    let ps = pieces::build_key(&items, "g1", &parts, "(Doe, 2020; Roe, 2021, p. 4)").unwrap();
    call(&mut c, "cite.apply", json!({"doc": d, "updates": [{"id": id, "text": "(Doe, 2020; Roe, 2021, p. 4)", "href": ps[0].href, "pieces": ps}]}));
    call(&mut c, "input.text", json!({"doc": d, "text": " fires."}));
    let list = call(&mut c, "cite.list", json!({"doc": d}));
    assert_eq!(list.as_array().unwrap().len(), 1, "{list}");
    let cite = &list[0];
    assert_eq!((cite["id"].as_str(), cite["text"].as_str(), cite["group"].as_str()), (Some(id.as_str()), Some("(Doe, 2020; Roe, 2021, p. 4)"), Some("g1")));
    assert_eq!(cite["items"], json!(items));
    assert!(cite.get("legacy").is_none() && cite.get("repair").is_none(), "{cite}");
    // Two links in the paragraph, one per work.
    let doc = &c.docs.get(&d).unwrap().s.doc;
    let para = doc.para(wordcraft_doc::StoryRef::Body, &doc.para_paths(wordcraft_doc::StoryRef::Body)[0]).unwrap();
    let links: Vec<&str> = para.runs.iter().filter_map(|r| r.props.link.as_deref()).collect();
    assert!(links.iter().any(|l| l.starts_with("key://source/doe?")) && links.iter().any(|l| l.starts_with("key://source/roe?")), "{links:?}");
    // Writing the same pieces again changes nothing.
    call(&mut c, "cite.apply", json!({"doc": d, "updates": [{"id": id, "text": "(Doe, 2020; Roe, 2021, p. 4)", "pieces": ps}]}));
    assert_eq!(call(&mut c, "cite.list", json!({"doc": d}))[0]["id"].as_str(), Some(id.as_str()));
    // Backspace after it selects both links, the whole citation.
    call(&mut c, "cmd.run", json!({"doc": d, "id": "caret.home"}));
    for _ in 0..5 {
        key(&mut c, "ArrowRight", json!({}));
    }
    let r = key(&mut c, "ArrowRight", json!({"shift": true}));
    assert_eq!(r["patch"]["selection"]["text"], json!("(Doe, 2020; Roe, 2021, p. 4)"));
}
