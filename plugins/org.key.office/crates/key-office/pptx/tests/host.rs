//! The PPTX back-end through its protocol, on the synthetic deck `fixtures/basic.pptx`
//! (`make_fixtures.py`) and, with `KEY_PPTX_CORPUS=<folder>`, on real decks.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::Read;
use std::sync::Arc;

use key_office_kit::ipc::{self, Memory, Reply};
use key_office_kit::render::{CACHE_BYTES, Job, Renderer};
use key_office_pptx::Core;
use key_office_pptx::render::{PptxTiles, Snaps};
use serde_json::{Value, json};

const BASIC: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/basic.pptx");

struct H {
    core: Core,
    sink: Arc<Memory>,
    renderer: Arc<Renderer>,
    next: u64,
}

impl H {
    fn new() -> H {
        H::with(Default::default())
    }
    fn with(settings: key_office_kit::Settings) -> H {
        let sink = Arc::new(Memory::default());
        // No workers: tests render with `Renderer::run`.
        let renderer = Arc::new(Renderer::new(sink.clone(), CACHE_BYTES));
        let snaps = Arc::new(Snaps::default());
        renderer.register("pptx", Arc::new(PptxTiles(snaps.clone())));
        H { core: Core::new(snaps, renderer.clone(), sink.clone(), settings), sink, renderer, next: 1 }
    }
    fn try_bin(&mut self, cmd: &str, args: Value, bin: &[u8]) -> Result<Reply, String> {
        self.next += 1;
        let r = self.core.request(self.next, cmd, &args, bin).unwrap_or_else(|| Ok(Reply::json(json!({"later": self.next}))));
        self.core.flush_events();
        r
    }
    fn try_call(&mut self, cmd: &str, args: Value) -> Result<Value, String> {
        self.try_bin(cmd, args, &[]).map(|r| r.result)
    }
    fn call(&mut self, cmd: &str, args: Value) -> Value {
        self.try_call(cmd, args.clone()).unwrap_or_else(|e| panic!("{cmd} {args}: {e}"))
    }
    fn open(&mut self) -> u64 {
        self.call("doc.open", json!({"path": BASIC}))["doc"].as_u64().unwrap()
    }
    /// What the writer threads answered for request `id`.
    fn answer(&self, id: u64) -> Value {
        let end = std::time::Instant::now() + std::time::Duration::from_secs(30);
        loop {
            for f in self.sink.0.lock().unwrap().iter() {
                let (h, _) = ipc::read_frame(&mut f.as_slice()).unwrap().unwrap();
                if h["id"].as_u64() == Some(id) {
                    return h;
                }
            }
            assert!(std::time::Instant::now() < end, "no answer to {id}");
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }
    fn events(&self, name: &str) -> Vec<Value> {
        self.sink
            .0
            .lock()
            .unwrap()
            .iter()
            .filter_map(|f| ipc::read_frame(&mut f.as_slice()).ok().flatten().map(|(h, _)| h))
            .filter(|h| h["id"] == json!(0) && h["result"]["event"] == json!(name))
            .map(|h| h["result"].clone())
            .collect()
    }
    fn shapes(&mut self, doc: u64, index: usize) -> Vec<Value> {
        self.call("query", json!({"doc": doc, "name": "slide.inspect", "params": {"index": index}}))["shapes"].as_array().unwrap().clone()
    }
    fn shape(&mut self, doc: u64, index: usize, name: &str) -> Value {
        self.shapes(doc, index).into_iter().find(|s| s["name"] == json!(name)).unwrap_or_else(|| panic!("no shape {name}"))
    }
    fn stats(&self) -> Value {
        self.renderer.stats()
    }
    fn tile(&self, doc: u64, page: usize) -> Result<Reply, String> {
        self.renderer.run(&Job::Tile { doc, page, scale: 1.0, tx: 0, ty: 0, size: 512, dark: None })
    }
}

fn temp(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("key-pptx-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn center(b: &Value) -> (f64, f64) {
    let b: Vec<f64> = b.as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    (b[0] + b[2] / 2.0, b[1] + b[3] / 2.0)
}

/// The first value under `key` anywhere in `v`.
fn find_key(v: &Value, key: &str) -> Option<Value> {
    match v {
        Value::Object(m) => m.get(key).cloned().or_else(|| m.values().find_map(|x| find_key(x, key))),
        Value::Array(a) => a.iter().find_map(|x| find_key(x, key)),
        _ => None,
    }
}

fn zip_part(bytes: &[u8], name: &str) -> String {
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
    let mut s = String::new();
    z.by_name(name).unwrap().read_to_string(&mut s).unwrap();
    s
}

#[test]
fn a_deck_opens_with_its_slides_keys_notes_and_layouts() {
    let mut h = H::new();
    let v = h.call("doc.open", json!({"path": BASIC}));
    let doc = v["doc"].as_u64().unwrap();
    let slides = v["slides"].as_array().unwrap();
    assert_eq!(slides.len(), 3);
    // Link keys are the file's slide ids.
    assert_eq!(slides.iter().map(|s| s["key"].as_str().unwrap()).collect::<Vec<_>>(), ["256", "257", "258"]);
    assert_eq!(slides[1]["title"], "Results");
    assert_eq!(slides[1]["hasNotes"], true);
    assert_eq!(v["patch"]["dirty"], false, "keys given on open are not an edit");
    assert!(v["patch"]["commands"]["slide.new"]["enabled"].as_bool().unwrap());
    assert_eq!(v["patch"]["commands"]["file.close"]["enabled"], false, "Key closes decks itself");
    let masters = h.call("masters.list", json!({"doc": doc}));
    assert_eq!(masters[0]["layouts"].as_array().unwrap().len(), 2);
    assert_eq!(h.call("doc.nameHint", json!({"doc": doc}))["name"], "Synthetic Deck");
    // The index's anchors resolve to the slides.
    let text = h.call("query.text", json!({"doc": doc}));
    let sec = &text["sections"][1];
    assert_eq!((sec["anchor"].as_str(), sec["heading"].as_str()), (Some("slide:257"), Some("Results")));
    assert_eq!(sec["notes"][0], "Speaker notes for the results");
    assert_eq!(text["sections"][2]["altText"][0], "A red square");
    assert!(text["sections"][2]["paragraphs"].as_array().unwrap().contains(&json!("D")), "table cells are indexed");
    assert_eq!(h.call("doc.slideOf", json!({"doc": doc, "anchor": "slide:258"}))["index"], 2);
    // `--extract` gives the same anchors without opening the deck for editing.
    let x = key_office_pptx::extract(std::path::Path::new(BASIC)).unwrap();
    assert_eq!(x["sections"][1]["anchor"], "slide:257");
    assert_eq!(x["title"], "Synthetic Deck");
    // A deck without a title property is called after its first slide's title, as DOCX does.
    let untitled = temp("title").join("untitled.pptx");
    h.call("cmd.run", json!({"doc": doc, "id": "file.properties", "params": {"title": ""}}));
    h.call("doc.save", json!({"doc": doc, "path": untitled.to_string_lossy()}));
    assert_eq!(key_office_pptx::extract(&untitled).unwrap()["title"], "Synthetic Deck");
}

#[test]
fn typing_edits_a_placeholder_with_a_caret_and_only_its_slide_changes() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let title = h.shape(doc, 1, "Title 1")["id"].as_u64().unwrap();
    let p = h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": title, "end": true}}))["patch"].clone();
    assert_eq!(p["selection"]["kind"], "text");
    let c0 = p["selection"]["caret"].clone();
    assert!(c0["h"].as_f64().unwrap() > 10.0, "a caret as tall as the title's text: {c0}");
    // Render the other slides' tiles, then type.
    h.tile(doc, 0).unwrap();
    h.tile(doc, 2).unwrap();
    let p = h.call("input.text", json!({"doc": doc, "text": " so far"}))["patch"].clone();
    assert!(p["selection"]["caret"]["x"].as_f64().unwrap() > c0["x"].as_f64().unwrap(), "the caret moved on");
    assert_eq!(p["changedPages"], json!([1]), "only the edited slide changed");
    assert_eq!(p["dirty"], true);
    assert_eq!(p["slides"][1]["title"], "Results so far");
    let hits = h.stats()["cacheHits"].as_u64().unwrap();
    h.tile(doc, 0).unwrap();
    h.tile(doc, 2).unwrap();
    assert_eq!(h.stats()["cacheHits"].as_u64().unwrap(), hits + 2, "the other slides kept their tiles");
    // Keys go through the engine's keymap: Shift+Left selects, Backspace deletes.
    let p = h.call("input.key", json!({"doc": doc, "key": "ArrowLeft", "code": "ArrowLeft", "mods": {"shift": true}}))["patch"].clone();
    assert_eq!(p["selection"]["collapsed"], false);
    assert_eq!(p["selection"]["text"], "r");
    assert!(!p["selection"]["rects"].as_array().unwrap().is_empty());
    h.call("input.key", json!({"doc": doc, "key": "Backspace", "code": "Backspace", "mods": {}}));
    assert_eq!(h.shape(doc, 1, "Title 1")["text"], "Results so fa");
    // ⌘Z undoes the deletion; the whole typing is one more step.
    h.call("input.key", json!({"doc": doc, "key": "z", "code": "KeyZ", "mods": {"meta": true}}));
    assert_eq!(h.shape(doc, 1, "Title 1")["text"], "Results so far");
    // An input method's composition shows underlined, then commits as one step (over the "r"
    // the undo selected again).
    let p = h.call("input.compose", json!({"doc": doc, "text": "かな"}))["patch"].clone();
    assert!(p["selection"]["composition"].as_array().is_some_and(|u| !u.is_empty()), "{}", p["selection"]);
    h.call("input.commitComposition", json!({"doc": doc, "text": "仮名"}));
    assert_eq!(h.shape(doc, 1, "Title 1")["text"], "Results so fa仮名");
}

#[test]
fn edits_tell_where_a_slide_changed() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let title = h.shape(doc, 1, "Title 1");
    let tb: Vec<f64> = title["box"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": title["id"], "end": true}}));
    let p = h.call("input.text", json!({"doc": doc, "text": "!"}))["patch"].clone();
    assert_eq!(p["changedPages"], json!([1]));
    let rects = p["changedRects"].as_array().unwrap();
    assert!(!rects.is_empty());
    for r in rects {
        assert_eq!(r["page"], 1);
        let (y, hh) = (r["y"].as_f64().unwrap(), r["h"].as_f64().unwrap());
        // Typing in the title touches the title, not the body below it.
        assert!(y >= tb[1] - 10.0 && y + hh <= tb[1] + tb[3] + 10.0, "{r} vs title box {tb:?}");
        assert!(hh < 540.0 / 2.0, "not the whole slide: {r}");
    }
    // Moving a shape: where it was and where it is.
    h.call("cmd.run", json!({"doc": doc, "id": "text.exit"}));
    let bx = h.shape(doc, 1, "Box");
    let b: Vec<f64> = bx["box"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    let p = h.call(
        "cmd.run",
        json!({"doc": doc, "id": "shape.setBounds", "params": {"x": b[0] + 100.0, "y": b[1], "w": b[2], "h": b[3], "ids": [bx["id"]]}}),
    )["patch"]
        .clone();
    let rects = p["changedRects"].as_array().unwrap();
    let covers = |x: f64| rects.iter().any(|r| r["x"].as_f64().unwrap() <= x && x <= r["x"].as_f64().unwrap() + r["w"].as_f64().unwrap());
    assert!(covers(b[0] + 1.0) && covers(b[0] + b[2] + 99.0), "old and new place: {rects:?}");
    // Notes don't draw on the slide: its tiles stay as they are.
    let p = h.call("cmd.run", json!({"doc": doc, "id": "slide.notes", "params": {"text": "New notes"}}))["patch"].clone();
    assert!(p.get("changedPages").is_none(), "{p}");
    assert_eq!(p["notes"], "New notes");
    // A new background changes the whole slide.
    let p = h.call("cmd.run", json!({"doc": doc, "id": "design.background", "params": {"color": "#203040"}}))["patch"].clone();
    if p["changedPages"] == json!([1]) {
        let r = &p["changedRects"][0];
        assert!(r["w"].as_f64().unwrap() >= 960.0 && r["h"].as_f64().unwrap() >= 540.0, "{p}");
    }
}

#[test]
fn the_format_state_is_mixed_where_the_selection_differs() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let title = h.shape(doc, 1, "Title 1")["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": title, "end": true}}));
    // "Results": "Res" bold, red and highlighted.
    h.call("cmd.run", json!({"doc": doc, "id": "text.select", "params": {"anchor": [0, 0], "caret": [0, 3]}}));
    h.call("cmd.run", json!({"doc": doc, "id": "format.bold"}));
    h.call("cmd.run", json!({"doc": doc, "id": "format.color", "params": {"color": "#C00000"}}));
    let f = h.call("cmd.run", json!({"doc": doc, "id": "format.highlight", "params": {"color": "#FFFF00"}}))["patch"]["format"].clone();
    assert_eq!((f["bold"].as_bool(), f["color"].as_str(), f["highlight"].as_str()), (Some(true), Some("#C00000"), Some("#FFFF00")), "{f}");
    // Over the whole word: bold, colour and highlight are mixed; the font and size aren't.
    let f = h.call("cmd.run", json!({"doc": doc, "id": "text.select", "params": {"anchor": [0, 0], "caret": [0, 7]}}))["patch"]["format"].clone();
    assert!(f["bold"].is_null() && f["color"].is_null() && f["highlight"].is_null(), "{f}");
    assert!(f["font"].is_string() && f["size"].is_number(), "{f}");
    assert_eq!(h.call("cmd.states", json!({"doc": doc, "ids": ["format.bold"]}))["format.bold"]["checked"], false, "mixed shows unchecked");
    // At a caret in the plain part: the text typed there.
    let f = h.call("cmd.run", json!({"doc": doc, "id": "text.select", "params": {"anchor": [0, 6], "caret": [0, 6]}}))["patch"]["format"].clone();
    assert_eq!((f["bold"].as_bool(), f["highlight"].as_str()), (Some(false), Some("none")), "{f}");
    assert_ne!(f["color"], json!("#C00000"));
    // Shapes: the title and the box differ in fill; their text is mixed too.
    h.call("cmd.run", json!({"doc": doc, "id": "text.exit"}));
    let bx = h.shape(doc, 1, "Box")["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "edit.select", "params": {"ids": [bx]}}));
    let f = h.call("cmd.run", json!({"doc": doc, "id": "shape.fill", "params": {"color": "#00B050"}}))["patch"]["format"].clone();
    assert_eq!(f["shape"]["fill"], "#00B050");
    assert_eq!(f["shape"]["effects"]["shadow"], "none", "{}", f["shape"]);
    assert!(f["shape"]["lineStyle"].is_object());
    h.call("cmd.run", json!({"doc": doc, "id": "shape.effects", "params": {"shadow": "outer"}}));
    let f = h.call("cmd.run", json!({"doc": doc, "id": "edit.select", "params": {"ids": [bx, title]}}))["patch"]["format"].clone();
    let sf = &f["shape"];
    assert_eq!(sf["count"], 2);
    assert!(sf["fill"].is_null(), "{sf}");
    let mixed: Vec<&str> = sf["mixed"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    assert!(mixed.contains(&"fill") && mixed.contains(&"effects") && mixed.contains(&"y"), "{mixed:?}");
    assert!(f["bold"].is_null(), "the title's text is partly bold: {f}");
    // One shape alone has its effects.
    let f = h.call("cmd.run", json!({"doc": doc, "id": "edit.select", "params": {"ids": [bx]}}))["patch"]["format"].clone();
    assert_eq!(f["shape"]["effects"]["shadow"], "outer", "{}", f["shape"]);
    assert!(f["shape"].get("mixed").is_none());
}

#[test]
fn pointer_gestures_select_move_resize_and_multi_select_shapes() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let bx = h.shape(doc, 1, "Box");
    let (x, y) = center(&bx["box"]);
    let mods = json!({});
    let r = h.call("pointer.down", json!({"doc": doc, "page": 1, "x": x, "y": y, "clicks": 1, "button": 0, "mods": mods}));
    assert_eq!(r["capture"], true);
    for k in 1..=5 {
        let r = h.call("pointer.move", json!({"doc": doc, "page": 1, "x": x + 8.0 * k as f64, "y": y + 4.0 * k as f64, "mods": mods, "buttons": 1}));
        assert!(r["patch"].is_object());
    }
    let r = h.call("pointer.up", json!({"doc": doc, "page": 1, "x": x + 40.0, "y": y + 20.0, "mods": mods}));
    let handles = r["patch"]["selection"]["handles"].as_array().unwrap().clone();
    assert_eq!(handles.len(), 1);
    assert_eq!(handles[0]["kind"], "shape");
    assert_eq!(handles[0]["resize"].as_array().unwrap().len(), 8);
    let moved = h.shape(doc, 1, "Box");
    let (bx0, bx1) = (bx["box"][0].as_f64().unwrap(), moved["box"][0].as_f64().unwrap());
    assert!(bx1 > bx0 + 30.0, "moved right: {bx0} → {bx1}");
    // The drag is one undo step.
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(h.shape(doc, 1, "Box")["box"], bx["box"]);
    h.call("cmd.run", json!({"doc": doc, "id": "edit.redo"}));

    // Resize from the SE handle.
    let se = handles[0]["resize"][4].clone();
    let (sx, sy) = (se[0].as_f64().unwrap(), se[1].as_f64().unwrap());
    h.call("pointer.down", json!({"doc": doc, "page": 1, "x": sx, "y": sy, "clicks": 1, "button": 0, "mods": mods}));
    h.call("pointer.move", json!({"doc": doc, "page": 1, "x": sx + 30.0, "y": sy + 15.0, "mods": mods, "buttons": 1}));
    h.call("pointer.up", json!({"doc": doc, "page": 1, "x": sx + 30.0, "y": sy + 15.0, "mods": mods}));
    let resized = h.shape(doc, 1, "Box");
    assert!(resized["box"][2].as_f64().unwrap() > moved["box"][2].as_f64().unwrap() + 20.0, "wider: {}", resized["box"]);

    // Shift-click adds the title to the selection.
    let (tx, ty) = center(&h.shape(doc, 1, "Title 1")["box"]);
    h.call("pointer.down", json!({"doc": doc, "page": 1, "x": tx, "y": ty, "clicks": 1, "button": 0, "mods": {"shift": true}}));
    let r = h.call("pointer.up", json!({"doc": doc, "page": 1, "x": tx, "y": ty, "mods": {"shift": true}}));
    assert_eq!(r["patch"]["selection"]["shapes"].as_array().unwrap().len(), 2);
    assert_eq!(r["patch"]["format"]["shape"]["count"], 2);

    // A hover over a selected shape's handle shows a resize cursor.
    let hs = r["patch"]["selection"]["handles"][0]["resize"][3].clone();
    let r = h.call("pointer.move", json!({"doc": doc, "page": 1, "x": hs[0], "y": hs[1], "mods": mods, "buttons": 0}));
    assert_eq!(r["cursor"], "ew-resize");

    // A double click in a shape's text puts the caret there and selects the word.
    h.call("pointer.down", json!({"doc": doc, "page": 1, "x": tx, "y": ty, "clicks": 1, "button": 0, "mods": mods}));
    h.call("pointer.up", json!({"doc": doc, "page": 1, "x": tx, "y": ty, "mods": mods}));
    let (wx, wy) = center(&h.shape(doc, 1, "Box")["box"]);
    h.call("pointer.down", json!({"doc": doc, "page": 1, "x": wx, "y": wy, "clicks": 1, "button": 0, "mods": mods}));
    h.call("pointer.up", json!({"doc": doc, "page": 1, "x": wx, "y": wy, "mods": mods}));
    h.call("pointer.down", json!({"doc": doc, "page": 1, "x": wx, "y": wy, "clicks": 2, "button": 0, "mods": mods}));
    let r = h.call("pointer.up", json!({"doc": doc, "page": 1, "x": wx, "y": wy, "mods": mods}));
    assert_eq!(r["patch"]["selection"]["kind"], "text");
    assert_eq!(r["patch"]["selection"]["text"], "Box");
}

#[test]
fn slide_operations_are_commands_and_tiles_follow_slides_by_id() {
    let mut h = H::new();
    let doc = h.open();
    for i in 0..3 {
        h.tile(doc, i).unwrap();
    }
    let rendered = h.stats()["rendered"].as_u64().unwrap();
    // A slide from the Title and Content layout, first.
    let p = h.call("cmd.run", json!({"doc": doc, "id": "slide.new", "params": {"layout": "Title and Content", "at": 0, "title": "Agenda"}}))["patch"]
        .clone();
    let slides = p["slides"].as_array().unwrap().clone();
    assert_eq!(slides.len(), 4);
    assert_eq!((slides[0]["title"].as_str(), slides[0]["layout"].as_str()), (Some("Agenda"), Some("Title and Content")));
    assert_eq!(p["changedPages"], json!([0]), "the slides that moved didn't change");
    assert_eq!(p["pages"].as_array().unwrap().len(), 4);
    // The old slides' tiles are still cached, now at indices 1..4.
    for i in 1..4 {
        h.tile(doc, i).unwrap();
    }
    assert_eq!(h.stats()["rendered"].as_u64().unwrap(), rendered, "no slide was drawn again");
    // Duplicate: a new key; move, hide, a section.
    let p = h.call("cmd.run", json!({"doc": doc, "id": "slide.duplicate", "params": {"index": 2}}))["patch"].clone();
    let keys: Vec<String> = p["slides"].as_array().unwrap().iter().map(|s| s["key"].as_str().unwrap().to_string()).collect();
    assert_eq!(keys.len(), 5);
    let unique: std::collections::HashSet<&String> = keys.iter().collect();
    assert_eq!(unique.len(), 5, "every slide has its own key: {keys:?}");
    assert_eq!(keys[2], "257", "the original keeps its key");
    h.call("cmd.run", json!({"doc": doc, "id": "slide.move", "params": {"from": 4, "to": 0}}));
    h.call("cmd.run", json!({"doc": doc, "id": "slide.hide", "params": {"index": 0, "hidden": true}}));
    let p = h.call("cmd.run", json!({"doc": doc, "id": "section.add", "params": {"name": "Results", "at": 2}}))["patch"].clone();
    assert_eq!(p["slides"][0]["hidden"], true);
    assert!(p["sections"].as_array().unwrap().iter().any(|s| s["name"] == "Results"), "{}", p["sections"]);
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 0}}));
    let st = h.call("cmd.states", json!({"doc": doc, "ids": ["slide.hide"]}));
    assert_eq!(st["slide.hide"]["checked"], true);
    let list = h.call("slides.list", json!({"doc": doc}));
    assert_eq!(list["slides"].as_array().unwrap().len(), 5);
    // Delete through runSteps as one undo step.
    h.call(
        "cmd.runSteps",
        json!({"doc": doc, "commands": [{"id": "slide.delete", "params": {"index": 0}}, {"id": "slide.delete", "params": {"index": 0}}]}),
    );
    assert_eq!(h.call("slides.list", json!({"doc": doc}))["slides"].as_array().unwrap().len(), 3);
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(h.call("slides.list", json!({"doc": doc}))["slides"].as_array().unwrap().len(), 5);
    // A failed step leaves the deck as it was.
    assert!(
        h.try_call("cmd.runSteps", json!({"doc": doc, "commands": [{"id": "slide.delete", "params": {"index": 0}}, {"id": "no.such"}]})).is_err()
    );
    assert_eq!(h.call("slides.list", json!({"doc": doc}))["slides"].as_array().unwrap().len(), 5);
    // A slide's notes and title, headless.
    h.call("cmd.run", json!({"doc": doc, "id": "slide.notes", "params": {"index": 1, "text": "Say this"}}));
    h.call("cmd.run", json!({"doc": doc, "id": "slide.setTitle", "params": {"key": "257", "text": "Findings"}}));
    let p = h.call("doc.state", json!({"doc": doc}));
    let s = p["slides"].as_array().unwrap().iter().find(|s| s["key"] == "257").unwrap().clone();
    assert_eq!(s["title"], "Findings");
}

#[test]
fn a_save_keeps_what_deckcraft_does_not_model_and_reopens() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let id = h.shape(doc, 1, "Box")["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "shape.move", "params": {"dx": 12, "dy": 0, "ids": [id]}}));
    let dir = temp("save");
    let out = dir.join("saved.pptx");
    let r = h.call("doc.save", json!({"doc": doc, "path": out.to_string_lossy()}));
    assert_eq!(r["patch"]["dirty"], false);
    let bytes = std::fs::read(&out).unwrap();
    let slide2 = zip_part(&bytes, "ppt/slides/slide2.xml");
    assert!(slide2.contains("urn:key:test:widget") && slide2.contains("kept as it was"), "the unknown graphic frame was kept: {slide2}");
    // Reopened: the moved shape, the kept object, the keys.
    let mut h2 = H::new();
    let v = h2.call("doc.open", json!({"path": out.to_string_lossy()}));
    let d2 = v["doc"].as_u64().unwrap();
    assert_eq!(v["slides"].as_array().unwrap().iter().map(|s| s["key"].as_str().unwrap()).collect::<Vec<_>>(), ["256", "257", "258"]);
    assert_eq!(h2.shape(d2, 1, "Box")["box"][0], 112.0);
    assert_eq!(h2.shape(d2, 1, "Widget")["kind"], "object");
    // Saved again, the kept XML is still there.
    let out2 = dir.join("again.pptx");
    h2.call("doc.save", json!({"doc": d2, "path": out2.to_string_lossy()}));
    assert!(zip_part(&std::fs::read(&out2).unwrap(), "ppt/slides/slide2.xml").contains("kept as it was"));
    let pdf = h.try_bin("doc.export", json!({"doc": doc, "format": "pdf"}), &[]).unwrap();
    assert!(pdf.binary.unwrap().starts_with(b"%PDF"));
}

#[test]
fn autosave_writes_off_the_command_thread_and_mark_saved_makes_it_clean() {
    let mut h = H::new();
    let dir = temp("autosave");
    let path = dir.join("deck.pptx");
    std::fs::copy(BASIC, &path).unwrap();
    let doc = h.call("doc.open", json!({"path": path.to_string_lossy()}))["doc"].as_u64().unwrap();
    assert_eq!(h.call("doc.autosave", json!({"doc": doc}))["saved"], false, "nothing to save");
    h.call("cmd.run", json!({"doc": doc, "id": "slide.hide", "params": {"index": 0}}));
    let meta = std::fs::metadata(&path).unwrap();
    let mtime = meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64;
    let later = h.call("doc.autosave", json!({"doc": doc, "expect": {"mtime": mtime, "size": meta.len()}}))["later"].as_u64().unwrap();
    let a = h.answer(later);
    assert_eq!(a["ok"], true, "{a}");
    let revision = a["result"]["revision"].as_u64().unwrap();
    let p = h.call("doc.markSaved", json!({"doc": doc, "revision": revision}))["patch"].clone();
    assert_eq!(p["dirty"], false);
    // Another app changed the file: the next autosave refuses.
    h.call("cmd.run", json!({"doc": doc, "id": "slide.hide", "params": {"index": 1}}));
    let later = h.call("doc.autosave", json!({"doc": doc, "expect": {"mtime": 1, "size": 1}}))["later"].as_u64().unwrap();
    let a = h.answer(later);
    assert!(a["error"].as_str().unwrap().starts_with("CHANGED_ON_DISK:"), "{a}");
    assert!(
        h.try_call("doc.autosave", json!({"doc": doc, "path": dir.join("x.ppt").to_string_lossy()}))
            .unwrap_err()
            .starts_with("AUTOSAVE_UNSUPPORTED:")
    );
}

#[test]
fn unsaved_edits_survive_as_a_recovery_copy() {
    let root = temp("recovery");
    let settings = key_office_kit::Settings { recovery_dir: Some(root.clone()), ..Default::default() };
    let mut h = H::with(settings.clone());
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.new", "params": {"title": "Unsaved"}}));
    h.core.recovery_tick(true);
    h.core.flush_events();
    let ev = h.events("doc.recovery");
    let id = ev.last().unwrap()["id"].as_str().unwrap().to_string();
    // The host stops without saving (stdin closed): the copy stays.
    h.core.finish();
    let mut h2 = H::with(settings);
    let list = h2.call("doc.recoverable", json!({"format": "pptx"}));
    let found = list.as_array().unwrap().iter().find(|c| c["id"] == json!(id)).expect("listed").clone();
    assert_eq!(found["path"], BASIC);
    let v = h2.call("doc.openRecovered", json!({"id": id}));
    assert_eq!(v["patch"]["dirty"], true);
    assert_eq!(v["slides"].as_array().unwrap().len(), 4);
    assert_eq!(v["recovered"]["id"], json!(id));
    h2.call("doc.discardRecovered", json!({"id": id}));
    let d = v["doc"].as_u64().unwrap();
    h2.call("doc.close", json!({"doc": d}));
    h2.core.finish();
    assert!(!h2.call("doc.recoverable", json!({})).as_array().unwrap().iter().any(|c| c["id"] == json!(id)));
}

#[test]
fn a_citation_appended_to_a_shape_goes_before_its_full_stop() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let body = h.shape(doc, 1, "Content Placeholder 2")["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "text.set", "params": {"id": body, "text": "Screening works."}}));
    h.call("cmd.run", json!({"doc": doc, "id": "text.exit"}));
    h.call("cmd.run", json!({"doc": doc, "id": "edit.select", "params": {"ids": [body]}}));
    let href = "key://source/8f2c1a?cite=%5B%7B%22id%22%3A%228f2c1a%22%7D%5D";
    h.call("cite.insert", json!({"doc": doc, "href": href, "text": "(Smith 2020)"}));
    assert_eq!(h.shape(doc, 1, "Content Placeholder 2")["text"], "Screening works (Smith 2020).");
}

#[test]
fn citations_on_slides_insert_list_update_and_round_trip() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let body = h.shape(doc, 1, "Content Placeholder 2")["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": body, "at": [0, 11]}}));
    let href = "key://source/8f2c1a?cite=%5B%7B%22id%22%3A%228f2c1a%22%7D%5D";
    let r = h.call("cite.insert", json!({"doc": doc, "href": href, "text": " (Smith 2020)"}));
    let id = r["id"].as_str().unwrap().to_string();
    assert!(!id.is_empty());
    // Typing after it isn't part of it.
    h.call("input.text", json!({"doc": doc, "text": "!"}));
    let list = h.call("cite.list", json!({"doc": doc}));
    let c = &list[0];
    assert_eq!((c["id"].as_str(), c["text"].as_str(), c["slide"].as_u64()), (Some(id.as_str()), Some(" (Smith 2020)"), Some(1)));
    assert_eq!(c["items"][0]["id"], "8f2c1a");
    assert!(c["where"]["w"].as_f64().unwrap() > 10.0, "{c}");
    assert_eq!(h.shape(doc, 1, "Content Placeholder 2")["text"], "First point (Smith 2020)!\nSecond point");
    // One batch rewrite (Key's formatter), joined to the insert's undo step.
    h.call("cite.apply", json!({"doc": doc, "updates": [{"id": id, "text": " [1]"}], "mergeUndo": true}));
    let list = h.call("cite.list", json!({"doc": doc}));
    assert_eq!((list[0]["id"].as_str(), list[0]["text"].as_str()), (Some(id.as_str()), Some(" [1]")));
    // Over it, the pointer shows a citation; a click asks for its card.
    let w = list[0]["where"].clone();
    let (cx, cy) = (w["x"].as_f64().unwrap() + w["w"].as_f64().unwrap() / 2.0, w["y"].as_f64().unwrap() + w["h"].as_f64().unwrap() / 2.0);
    h.call("cmd.run", json!({"doc": doc, "id": "text.exit"}));
    let r = h.call("pointer.move", json!({"doc": doc, "page": 1, "x": cx, "y": cy, "mods": {}, "buttons": 0}));
    assert_eq!((r["hover"]["kind"].as_str(), r["hover"]["href"].as_str()), (Some("citation"), Some(href)), "{r}");
    h.call("pointer.down", json!({"doc": doc, "page": 1, "x": cx, "y": cy, "clicks": 1, "button": 0, "mods": {}}));
    let r = h.call("pointer.up", json!({"doc": doc, "page": 1, "x": cx, "y": cy, "mods": {}}));
    assert_eq!(r["patch"]["uiRequests"][0], json!({"kind": "citation", "href": href}));
    h.call("cite.setData", json!({"doc": doc, "data": {"style": "ieee", "items": [{"id": "doc:1", "title": "A study"}]}}));
    assert_eq!(h.call("cite.getData", json!({"doc": doc}))["style"], "ieee");
    let at = h.call("cite.select", json!({"doc": doc, "id": id}))["patch"].clone();
    assert_eq!(at["selection"]["text"], " [1]");
    // Drawn in the text's own look, not as a hyperlink.
    assert_eq!(at["format"]["underline"], "none", "{}", at["format"]);
    assert_eq!(h.call("cite.at", json!({"doc": doc}))["id"], json!(id));
    let plain = h.call("cmd.run", json!({"doc": doc, "id": "text.select", "params": {"anchor": [0, 0], "caret": [0, 5]}}))["patch"]["format"].clone();
    assert_eq!(at["format"]["color"], plain["color"], "the citation has the text's colour");
    // Saved and reopened: the link, the shape's tag and the deck's data.
    let dir = temp("cite");
    let out = dir.join("cited.pptx");
    h.call("doc.save", json!({"doc": doc, "path": out.to_string_lossy()}));
    let bytes = std::fs::read(&out).unwrap();
    assert!(zip_part(&bytes, "ppt/slides/_rels/slide2.xml.rels").contains("key://source/8f2c1a"));
    let mut h2 = H::new();
    let d2 = h2.call("doc.open", json!({"path": out.to_string_lossy()}))["doc"].as_u64().unwrap();
    let list = h2.call("cite.list", json!({"doc": d2}));
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["href"], href);
    assert_eq!(h2.call("cite.getData", json!({"doc": d2}))["items"][0]["id"], "doc:1");
    let mut z = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let tags: Vec<String> = (0..z.len())
        .filter_map(|i| {
            let mut f = z.by_index(i).ok()?;
            let mut s = String::new();
            (f.name().starts_with("ppt/tags/") && f.read_to_string(&mut s).is_ok()).then_some(s)
        })
        .collect();
    assert!(tags.iter().any(|t| t.contains("KEY_CITATIONS") && t.contains("8f2c1a")), "the shape lists the works it cites in its tags: {tags:?}");
    // Removed: gone, and undo brings it back.
    h2.call("cite.remove", json!({"doc": d2, "id": list[0]["id"]}));
    assert!(h2.call("cite.list", json!({"doc": d2})).as_array().unwrap().is_empty());
    h2.call("cmd.run", json!({"doc": d2, "id": "edit.undo"}));
    assert_eq!(h2.call("cite.list", json!({"doc": d2})).as_array().unwrap().len(), 1);
}

#[test]
fn edits_inside_a_citation_never_split_it_in_two() {
    // Typed inside a citation, its link split in two citations of the same works, each formatted
    // in full at the next render.
    let mut h = H::new();
    let href = "key://source/8f2c1a?cite=%5B%7B%22id%22%3A%228f2c1a%22%7D%5D";
    let fresh = |h: &mut H| {
        let doc = h.open();
        h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
        let body = h.shape(doc, 1, "Content Placeholder 2")["id"].as_u64().unwrap();
        h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": body, "at": [0, 11]}}));
        h.call("cite.insert", json!({"doc": doc, "href": href, "text": " (Smith 2020)"}));
        doc
    };
    let texts = |h: &mut H, doc: u64| -> Vec<String> {
        h.call("cite.list", json!({"doc": doc})).as_array().unwrap().iter().map(|x| x["text"].as_str().unwrap().to_string()).collect()
    };
    let select = |h: &mut H, doc: u64, a: usize, b: usize| {
        h.call("cmd.run", json!({"doc": doc, "id": "text.select", "params": {"anchor": [0, a], "caret": [0, b]}}));
    };
    // "First point (Smith 2020)": the citation is characters 11..24.
    // The caret inside it, typing, pasting or Enter: after it.
    for how in ["type", "paste", "enter"] {
        let doc = fresh(&mut h);
        select(&mut h, doc, 15, 15);
        match how {
            "type" => h.call("input.text", json!({"doc": doc, "text": "X"})),
            "paste" => h.call("input.paste", json!({"doc": doc, "text": "X"})),
            _ => h.call("input.key", json!({"doc": doc, "key": "Enter", "code": "Enter", "mods": {}})),
        };
        assert_eq!(texts(&mut h, doc), [" (Smith 2020)"], "{how}");
        let text = h.shape(doc, 1, "Content Placeholder 2")["text"].as_str().unwrap().to_string();
        assert!(text.starts_with("First point (Smith 2020)"), "{how}: {text}");
    }
    // A word inside it typed over: the text goes after it.
    let doc = fresh(&mut h);
    select(&mut h, doc, 13, 18);
    h.call("input.text", json!({"doc": doc, "text": "Jones"}));
    assert_eq!(texts(&mut h, doc), [" (Smith 2020)"]);
    assert_eq!(h.shape(doc, 1, "Content Placeholder 2")["text"], "First point (Smith 2020)Jones\nSecond point");
    // From the text before into it: it goes whole.
    let doc = fresh(&mut h);
    select(&mut h, doc, 6, 15);
    h.call("input.text", json!({"doc": doc, "text": "Z"}));
    assert!(texts(&mut h, doc).is_empty());
    assert_eq!(h.shape(doc, 1, "Content Placeholder 2")["text"], "First Z\nSecond point");
}

#[test]
fn citation_data_is_part_of_the_step_it_follows() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let body = h.shape(doc, 1, "Content Placeholder 2")["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": body, "at": [0, 11]}}));
    let data = |n: &str| json!({"style": "apa", "items": [{"id": n, "title": "A study"}]});
    h.call("cite.setData", json!({"doc": doc, "data": data("doc:0")}));
    let href = "key://source/8f2c1a?cite=%5B%7B%22id%22%3A%228f2c1a%22%7D%5D";
    h.call("cite.insert", json!({"doc": doc, "href": href, "text": " (Smith 2020)"}));
    // The render after the insert writes the data: no step of its own.
    let p = h.call("cite.setData", json!({"doc": doc, "data": data("doc:1")}))["patch"].clone();
    assert_eq!(p["dirty"], true);
    assert_eq!(h.call("cite.getData", json!({"doc": doc}))["items"][0]["id"], "doc:1");
    // One undo takes the insert and its data back; redo brings both.
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert!(h.call("cite.list", json!({"doc": doc})).as_array().unwrap().is_empty());
    assert_eq!(h.call("cite.getData", json!({"doc": doc}))["items"][0]["id"], "doc:0", "the data as it was before the insert");
    h.call("cmd.run", json!({"doc": doc, "id": "edit.redo"}));
    assert_eq!(h.call("cite.list", json!({"doc": doc})).as_array().unwrap().len(), 1);
    assert_eq!(h.call("cite.getData", json!({"doc": doc}))["items"][0]["id"], "doc:1");
    // The same data again is no change: a saved deck stays clean.
    let out = temp("setdata").join("d.pptx");
    h.call("doc.save", json!({"doc": doc, "path": out.to_string_lossy()}));
    let p = h.call("cite.setData", json!({"doc": doc, "data": data("doc:1")}))["patch"].clone();
    assert_eq!(p["dirty"], false);
    assert!(h.try_call("cite.setData", json!({"doc": doc, "data": "x"})).is_err(), "data is an object");
}

#[test]
fn crop_mode_crops_a_picture_on_the_slide_in_one_step() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 2}}));
    let pic = h.shape(doc, 2, "Picture 3");
    let id = pic["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "edit.select", "params": {"ids": [id]}}));
    let p = h.call("cmd.run", json!({"doc": doc, "id": "picture.cropMode"}))["patch"].clone();
    let hs = p["selection"]["handles"].as_array().unwrap();
    assert_eq!(hs[0]["kind"], "crop");
    assert!(hs.iter().any(|h| h["kind"] == "cropSource"));
    assert_eq!(p["commands"]["picture.cropMode"]["checked"], true);
    // Drag the left crop mark 60 pt in.
    let w = hs[0]["resize"][7].clone();
    let (x, y) = (w[0].as_f64().unwrap(), w[1].as_f64().unwrap());
    h.call("pointer.down", json!({"doc": doc, "page": 2, "x": x, "y": y, "clicks": 1, "button": 0, "mods": {}}));
    let r = h.call("pointer.move", json!({"doc": doc, "page": 2, "x": x + 60.0, "y": y, "mods": {}, "buttons": 1}));
    assert!(r["patch"]["selection"]["handles"].as_array().unwrap().iter().any(|h| h["kind"] == "cropShade"));
    h.call("pointer.up", json!({"doc": doc, "page": 2, "x": x + 60.0, "y": y, "mods": {}}));
    let after = h.shape(doc, 2, "Picture 3");
    assert!((after["box"][0].as_f64().unwrap() - (pic["box"][0].as_f64().unwrap() + 60.0)).abs() < 1e-6, "{}", after["box"]);
    let crop = h.call("query", json!({"doc": doc, "name": "shape.inspect", "params": {"id": id}}));
    assert!(crop.to_string().contains("0.25"), "a quarter cut off on the left: {crop}");
    // Enter leaves crop mode; undo puts the picture back in one step.
    let p = h.call("input.key", json!({"doc": doc, "key": "Enter", "code": "Enter", "mods": {}}))["patch"].clone();
    assert_eq!(p["commands"]["picture.cropMode"]["checked"], false);
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(h.shape(doc, 2, "Picture 3")["box"], pic["box"]);
}

#[test]
fn a_turned_picture_crops_in_its_own_space() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 2}}));
    let id = h.shape(doc, 2, "Picture 3")["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "edit.select", "params": {"ids": [id]}}));
    h.call("cmd.run", json!({"doc": doc, "id": "shape.rotate", "params": {"deg": 90, "ids": [id]}}));
    let before = h.shape(doc, 2, "Picture 3")["box"].clone();
    let (cx, cy) = center(&before);
    let bw = before[2].as_f64().unwrap();
    let p = h.call("cmd.run", json!({"doc": doc, "id": "picture.cropMode"}))["patch"].clone();
    let hs = p["selection"]["handles"].as_array().unwrap().clone();
    assert_eq!(hs[0]["kind"], "crop");
    assert!((hs[0]["rotation"].as_f64().unwrap() - 90.0).abs() < 1e-6, "the frame turns with the picture: {}", hs[0]);
    assert!((hs[1]["rotation"].as_f64().unwrap() - 90.0).abs() < 1e-6, "and so does the whole picture behind it");
    // The picture's left side (mark 7, W) is at the top on the slide after a quarter turn clockwise.
    let w = hs[0]["resize"][7].clone();
    let (x, y) = (w[0].as_f64().unwrap(), w[1].as_f64().unwrap());
    assert!((x - cx).abs() < 1e-6 && (y - (cy - bw / 2.0)).abs() < 1e-6, "W mark at the top: ({x}, {y}) centre ({cx}, {cy})");
    // Drag it 40 pt down the slide: 40 pt into the picture from its left.
    h.call("pointer.down", json!({"doc": doc, "page": 2, "x": x, "y": y, "clicks": 1, "button": 0, "mods": {}}));
    h.call("pointer.move", json!({"doc": doc, "page": 2, "x": x + 15.0, "y": y + 40.0, "mods": {}, "buttons": 1}));
    h.call("pointer.up", json!({"doc": doc, "page": 2, "x": x + 15.0, "y": y + 40.0, "mods": {}}));
    let after = h.call("query", json!({"doc": doc, "name": "shape.inspect", "params": {"id": id}}));
    let b = h.shape(doc, 2, "Picture 3")["box"].clone();
    assert!((b[2].as_f64().unwrap() - (bw - 40.0)).abs() < 1e-6, "40 pt narrower in its own width: {b}");
    // The picture's right side stays where it was on the slide: the centre moved 20 pt down.
    let (nx, ny) = center(&b);
    assert!((nx - cx).abs() < 1e-6 && (ny - (cy + 20.0)).abs() < 1e-6, "({nx}, {ny}) from ({cx}, {cy})");
    let crop = find_key(&after, "crop").unwrap_or_else(|| panic!("no crop in {after}"));
    assert!((crop[0].as_f64().unwrap() - 40.0 / bw).abs() < 1e-6, "the picture's left cut: {crop}");
    assert_eq!(crop[2].as_f64().unwrap(), 0.0, "{crop}");
    // One undo step puts it back.
    h.call("input.key", json!({"doc": doc, "key": "Escape", "code": "Escape", "mods": {}}));
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(h.shape(doc, 2, "Picture 3")["box"], before);
}

#[test]
fn a_new_deck_and_its_previews() {
    let mut h = H::new();
    let v = h.call("doc.new", json!({"format": "pptx"}));
    let doc = v["doc"].as_u64().unwrap();
    assert_eq!(v["patch"]["dirty"], false);
    assert_eq!(v["slides"].as_array().unwrap().len(), 1);
    assert!(v["slides"][0]["key"].as_str().unwrap().starts_with('s'));
    // A gallery hover draws the deck as if the command ran, and changes nothing.
    let p = h.call("cmd.preview", json!({"doc": doc, "id": "design.background", "params": {"color": "#FF0000"}}))["patch"].clone();
    assert_eq!(p["changedPages"], json!([0]));
    assert_eq!(p["dirty"], false);
    let red = |r: Reply| {
        let px = r.binary.unwrap();
        (px[0], px[1], px[2])
    };
    assert_eq!(red(h.tile(doc, 0).unwrap()), (255, 0, 0), "the preview is drawn");
    let p = h.call("cmd.preview", json!({"doc": doc, "id": null}))["patch"].clone();
    assert_eq!(p["changedPages"], json!([0]));
    assert_ne!(red(h.tile(doc, 0).unwrap()), (255, 0, 0), "and the deck again once it ends");
    // States: a ribbon toggle and the tool.
    h.call("cmd.run", json!({"doc": doc, "id": "tool.select", "params": {"tool": "ellipse"}}));
    let st = h.call("cmd.states", json!({"doc": doc, "ids": ["tool.select", "format.bold", "slide.new"]}));
    assert_eq!(st["tool.select"]["value"]["preset"], "ellipse");
    assert_eq!(st["slide.new"]["enabled"], true);
    let thumb = h.renderer.run(&Job::Thumb { doc, page: 0, max_w: 160, max_h: 90 }).unwrap();
    assert_eq!(thumb.result["w"], 160);
    let lt = h.try_bin("layout.thumb", json!({"doc": doc, "master": 0, "layout": 1, "maxW": 96, "maxH": 54}), &[]).unwrap();
    assert!(lt.binary.unwrap().len() > 96 * 4);
}

#[test]
fn rotation_the_pasteboard_and_slide_master_view() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let id = h.shape(doc, 1, "Box")["id"].as_u64().unwrap();
    let p = h.call("cmd.run", json!({"doc": doc, "id": "edit.select", "params": {"ids": [id]}}))["patch"].clone();
    let rot = p["selection"]["handles"][0]["rotate"].clone();
    let (rx, ry) = (rot[0].as_f64().unwrap(), rot[1].as_f64().unwrap());
    let (cx, cy) = center(&h.shape(doc, 1, "Box")["box"]);
    // Drag the rotate handle a quarter turn about the centre.
    h.call("pointer.down", json!({"doc": doc, "page": 1, "x": rx, "y": ry, "clicks": 1, "button": 0, "mods": {}}));
    let r = h.call("pointer.move", json!({"doc": doc, "page": 1, "x": cx + (cy - ry), "y": cy, "mods": {}, "buttons": 1}));
    assert!(r["patch"].is_object());
    let r = h.call("pointer.up", json!({"doc": doc, "page": 1, "x": cx + (cy - ry), "y": cy, "mods": {}}));
    let turned = r["patch"]["selection"]["handles"][0]["rotation"].as_f64().unwrap();
    assert!((turned - 90.0).abs() < 1.0, "a quarter turn: {turned}");
    // Off the slide's right edge: the tiles' extent grows onto the pasteboard.
    let p = h.call("cmd.run", json!({"doc": doc, "id": "shape.setBounds", "params": {"x": 900, "y": 380, "w": 160, "h": 80, "ids": [id]}}))["patch"]
        .clone();
    let ext = &p["pages"][1]["extent"];
    assert!(ext["w"].as_f64().unwrap() > 960.0, "{ext}");
    assert_eq!(p["pages"][0]["extent"]["w"], 960.0, "the other slides keep theirs");
    let tiles = h.renderer.run(&Job::Tile { doc, page: 1, scale: 1.0, tx: 2, ty: 0, size: 512, dark: None }).unwrap();
    assert!(tiles.result["w"].as_u64().unwrap() > 0);
    // Slide Master view: the surfaces are the master and its layouts.
    let p = h.call("cmd.run", json!({"doc": doc, "id": "view.slideMaster"}))["patch"].clone();
    assert_eq!(p["view"]["mode"], "slideMaster");
    assert_eq!(p["pages"].as_array().unwrap().len(), 3);
    assert_eq!(p["view"]["surfaces"][2]["name"], "Title and Content", "{}", p["view"]);
    // It opens on the current slide's layout; a press on another layout edits that one.
    assert_eq!(p["view"]["current"], 2, "{}", p["view"]);
    let p = h.call("pointer.down", json!({"doc": doc, "page": 1, "x": 5, "y": 5, "clicks": 1, "button": 0, "mods": {}}))["patch"].clone();
    assert_eq!(p["view"]["current"], 1, "{}", p["view"]);
    h.call("pointer.up", json!({"doc": doc, "page": 1, "x": 5, "y": 5, "mods": {}}));
    h.tile(doc, 1).unwrap();
    let p = h.call("cmd.run", json!({"doc": doc, "id": "view.closeMaster"}))["patch"].clone();
    assert_eq!(p["view"]["mode"], "slides");
    assert_eq!(p["pages"].as_array().unwrap().len(), 3);
}

#[test]
fn the_notes_are_a_text_story_of_their_own() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let p = h.call("notes.view", json!({"doc": doc, "width": 200}))["patch"].clone();
    let nl = p["notesLayout"].clone();
    assert_eq!(nl["w"], 200.0, "{p}");
    assert!(nl["h"].as_f64().unwrap() >= 12.0);
    let r = h.try_bin("notes.render", json!({"doc": doc, "scale": 2.0}), &[]).unwrap();
    let (w, hh) = (r.result["w"].as_u64().unwrap(), r.result["h"].as_u64().unwrap());
    let px = r.binary.unwrap();
    assert_eq!((w, px.len() as u64), (400, w * hh * 4));
    assert!(px.chunks(4).any(|c| c[3] > 200 && c[0] < 80), "black text drawn");
    // A press in the notes puts the caret there: the notes are being edited.
    let p = h.call("pointer.down", json!({"doc": doc, "page": 1, "story": "notes", "x": 0.5, "y": 4, "clicks": 1, "button": 0, "mods": {}}))["patch"]
        .clone();
    h.call("pointer.up", json!({"doc": doc, "page": 1, "story": "notes", "x": 0.5, "y": 4, "mods": {}}));
    assert_eq!(p["selection"]["editing"]["notes"], true, "{}", p["selection"]);
    let c = p["selection"]["notes"]["caret"].clone();
    assert!(c["x"].as_f64().unwrap() < 1.0 && c["h"].as_f64().unwrap() > 8.0, "{c}");
    let p = h.call("input.text", json!({"doc": doc, "text": "Hi "}))["patch"].clone();
    assert!(p["notes"].as_str().unwrap().starts_with("Hi Speaker notes"), "{p}");
    assert!(p.get("changedPages").is_none(), "notes don't redraw the slide: {}", p["changedPages"]);
    assert!(p["notesLayout"]["rev"].as_u64().unwrap() > nl["rev"].as_u64().unwrap());
    assert!(p["selection"]["notes"]["caret"]["x"].as_f64().unwrap() > 5.0);
    // Long enough to wrap: ↓ goes down a line, End to its end, Home back.
    h.call("input.key", json!({"doc": doc, "key": "End", "code": "End", "mods": {}}));
    let p = h.call("input.text", json!({"doc": doc, "text": " and much more to say about these results than fits"}))["patch"].clone();
    assert!(p["notesLayout"]["h"].as_f64().unwrap() > nl["h"].as_f64().unwrap(), "two lines now: {}", p["notesLayout"]);
    h.call("input.key", json!({"doc": doc, "key": "ArrowUp", "code": "ArrowUp", "mods": {"meta": true}}));
    let top = h.call("doc.state", json!({"doc": doc}))["selection"]["notes"]["caret"].clone();
    let p = h.call("input.key", json!({"doc": doc, "key": "ArrowDown", "code": "ArrowDown", "mods": {}}))["patch"].clone();
    let down = p["selection"]["notes"]["caret"].clone();
    assert!(down["y"].as_f64().unwrap() > top["y"].as_f64().unwrap() + 5.0, "{top} → {down}");
    let p = h.call("input.key", json!({"doc": doc, "key": "End", "code": "End", "mods": {"shift": true}}))["patch"].clone();
    assert_eq!(p["selection"]["collapsed"], false);
    assert!(!p["selection"]["notes"]["rects"].as_array().unwrap().is_empty());
    // Formatting: Bold on the selected notes text.
    let p = h.call("cmd.run", json!({"doc": doc, "id": "format.bold"}))["patch"].clone();
    assert_eq!(p["format"]["bold"], true, "{}", p["format"]);
    // A double click selects a word; an input method composes with underlines.
    let p = h.call("pointer.down", json!({"doc": doc, "page": 1, "story": "notes", "x": 4, "y": 4, "clicks": 2, "button": 0, "mods": {}}))["patch"]
        .clone();
    assert_eq!(p["selection"]["text"], "Hi");
    let p = h.call("input.compose", json!({"doc": doc, "text": "かな"}))["patch"].clone();
    assert!(p["selection"]["notes"]["composition"].as_array().is_some_and(|u| !u.is_empty()), "{}", p["selection"]);
    h.call("input.commitComposition", json!({"doc": doc, "text": "仮名"}));
    let text = h.call("query.text", json!({"doc": doc}))["sections"][1]["notes"][0].clone();
    assert!(text.as_str().unwrap().starts_with("仮名 Speaker"), "{text}");
    // Undo takes the composition back.
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    let text = h.call("query.text", json!({"doc": doc}))["sections"][1]["notes"][0].clone();
    assert!(text.as_str().unwrap().starts_with("Hi Speaker"), "{text}");
}

#[test]
fn the_notes_draw_automatic_colour_text_in_the_panes_ink_and_keep_their_own_colours() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let rev0 = h.call("notes.view", json!({"doc": doc, "width": 300}))["patch"]["notesLayout"]["rev"].as_u64().unwrap();
    let px = |h: &mut H| h.try_bin("notes.render", json!({"doc": doc, "scale": 2.0}), &[]).unwrap().binary.unwrap();
    let dark_ink = |px: &[u8]| px.chunks(4).filter(|c| c[3] > 200 && c[0] < 80 && c[1] < 80).count();
    let light_ink = |px: &[u8]| px.chunks(4).filter(|c| c[3] > 200 && c[0] > 200 && c[1] > 200 && c[2] > 200).count();
    let red = |px: &[u8]| px.chunks(4).filter(|c| c[3] > 200 && c[0] > 150 && c[1] < 60 && c[2] < 60).count();
    let black = px(&mut h);
    assert!(dark_ink(&black) > 50 && light_ink(&black) == 0, "black without an ink");
    // The dark theme's ink: a new drawing (the revision moves), in light text.
    let p = h.call("notes.view", json!({"doc": doc, "width": 300, "ink": "#ECECEC"}))["patch"].clone();
    assert!(p["notesLayout"]["rev"].as_u64().unwrap() > rev0, "{p}");
    let light = px(&mut h);
    assert!(light_ink(&light) > 50 && dark_ink(&light) == 0, "automatic colour follows the ink");
    // A colour the notes set is document content: kept.
    h.call("pointer.down", json!({"doc": doc, "page": 1, "story": "notes", "x": 4, "y": 4, "clicks": 2, "button": 0, "mods": {}}));
    h.call("pointer.up", json!({"doc": doc, "page": 1, "story": "notes", "x": 4, "y": 4, "mods": {}}));
    h.call("cmd.run", json!({"doc": doc, "id": "format.color", "params": {"color": "#FF0000"}}));
    let mixed = px(&mut h);
    assert!(red(&mixed) > 20 && light_ink(&mixed) > 20, "red kept beside the ink");
    assert!(h.try_call("notes.view", json!({"doc": doc, "width": 300, "ink": "red"})).is_err());
    assert!(h.try_call("notes.view", json!({"doc": doc, "width": 300, "ink": "#12345678"})).is_err());
}

/// The marks once the proofing worker has caught up (as the idle tick sends them).
fn settled_marks(h: &mut H, doc: u64) -> Vec<Value> {
    assert!(key_office_kit::proof::proofer().settle(std::time::Duration::from_secs(60)));
    h.core.proof_tick();
    h.core.flush_events();
    let p = h.call("doc.state", json!({"doc": doc}));
    assert_eq!(p["proofing"]["pending"], false, "{}", p["proofing"]);
    p["proofing"]["marks"].as_array().unwrap().clone()
}

#[test]
fn spelling_marks_come_in_as_typing_goes_on_and_their_commands_fix_them() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let title = h.shape(doc, 1, "Title 1")["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": title, "end": true}}));
    let p = h.call("input.text", json!({"doc": doc, "text": " we recieve"}))["patch"].clone();
    // Typing never waits for the checker; the word being typed isn't marked yet.
    let now: Vec<Value> = p["proofing"]["marks"].as_array().cloned().unwrap_or_default();
    assert!(now.iter().all(|m| m["word"] != "recieve"), "{now:?}");
    h.call("input.text", json!({"doc": doc, "text": " it"}));
    let marks = settled_marks(&mut h, doc);
    let m = marks.iter().find(|m| m["word"] == "recieve").unwrap_or_else(|| panic!("{marks:?}")).clone();
    assert_eq!((m["kind"].as_str(), m["shape"].as_u64()), (Some("spelling"), Some(title)));
    assert!(!m["lines"].as_array().unwrap().is_empty(), "a squiggle under it: {m}");
    // The idle tick sent the marks as an event.
    assert!(h.events("doc.patch").iter().any(|e| e["patch"]["proofing"].is_object()));
    // Suggestions, and Change.
    let s = h.call("proof.suggest", json!({"doc": doc, "id": m["id"]}));
    assert!(s["suggestions"].as_array().unwrap().iter().any(|x| x == "receive"), "{s}");
    h.call("proof.replace", json!({"doc": doc, "id": m["id"], "text": "receive"}));
    assert_eq!(h.shape(doc, 1, "Title 1")["text"], "Results we receive it");
    assert!(settled_marks(&mut h, doc).iter().all(|m| m["word"] != "recieve"));
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(h.shape(doc, 1, "Title 1")["text"], "Results we recieve it", "Change is one undo step");
    // In the notes too, with squiggles in the notes' own points.
    h.call("notes.view", json!({"doc": doc, "width": 300}));
    h.call("pointer.down", json!({"doc": doc, "page": 1, "story": "notes", "x": 299, "y": 4, "clicks": 1, "button": 0, "mods": {}}));
    h.call("input.key", json!({"doc": doc, "key": "End", "code": "End", "mods": {"meta": true}}));
    h.call("input.text", json!({"doc": doc, "text": " with a wrdz grumblewort here"}));
    let marks = settled_marks(&mut h, doc);
    let n = marks.iter().find(|m| m["word"] == "wrdz").unwrap_or_else(|| panic!("{marks:?}")).clone();
    assert_eq!(n["notes"], true);
    let y = n["lines"][0][0][1].as_f64().unwrap();
    assert!(y > 0.0 && y < 100.0, "in the notes area: {n}");
    // Ignore All and Add to Dictionary: gone everywhere.
    h.call("proof.ignore", json!({"doc": doc, "id": n["id"]}));
    h.call("proof.learn", json!({"doc": doc, "word": "grumblewort"}));
    let marks = settled_marks(&mut h, doc);
    assert!(marks.iter().all(|m| m["word"] != "wrdz" && m["word"] != "grumblewort"), "{marks:?}");
    // The Spelling pane's list covers every slide, checked at once.
    let all = h.call("proof.list", json!({"doc": doc, "suggestions": true}));
    let r = all.as_array().unwrap().iter().find(|i| i["word"] == "recieve").unwrap_or_else(|| panic!("{all}")).clone();
    assert_eq!(r["slide"], 1);
    assert!(r["suggestions"].as_array().unwrap().iter().any(|x| x == "receive"));
    // Off: no marks.
    let p = h.call("proof.check", json!({"doc": doc, "value": false}))["patch"].clone();
    assert!(p["proofing"]["marks"].as_array().unwrap().is_empty());
}

/// The ribbon's Previous / Next Comment step from the comment they last went to, and say so in
/// their states; Check Spelling as You Type is reported with the states.
#[test]
fn comment_buttons_step_from_the_last_comment_and_proofing_reports_its_state() {
    let mut h = H::new();
    let doc = h.open();
    let state = |h: &mut H, id: &str| h.call("cmd.states", json!({"doc": doc, "ids": [id]}))[id].clone();
    assert_eq!(state(&mut h, "comment.next")["enabled"], false, "no comments yet");
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    h.call("cmd.run", json!({"doc": doc, "id": "comment.add", "params": {"text": "a"}}));
    h.call("cmd.run", json!({"doc": doc, "id": "comment.add", "params": {"text": "b"}}));
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 0}}));
    let first = h.call("cmd.run", json!({"doc": doc, "id": "comment.next"}))["value"].clone();
    assert_eq!((first["slide"].as_u64(), first["text"].as_str()), (Some(1), Some("a")));
    assert_eq!(state(&mut h, "comment.prev")["enabled"], false, "nothing before the first");
    let second = h.call("cmd.run", json!({"doc": doc, "id": "comment.next"}))["value"].clone();
    assert_eq!(second["text"], "b", "the second press goes on");
    assert_eq!(state(&mut h, "comment.next")["enabled"], false, "the last one");
    assert!(h.try_call("cmd.run", json!({"doc": doc, "id": "comment.next"})).is_err());
    assert_eq!(state(&mut h, "comment.prev")["enabled"], true);
    assert_eq!(h.call("cmd.run", json!({"doc": doc, "id": "comment.prev"}))["value"]["text"], "a");

    assert_eq!(state(&mut h, "proof.check")["checked"], true);
    let p = h.call("proof.check", json!({"doc": doc, "value": false}))["patch"].clone();
    assert_eq!(p["commands"]["proof.check"]["checked"], false, "{}", p["commands"]);
}

/// Change All in the Spelling dialog: every slide's words at once, one undo step.
#[test]
fn change_all_changes_every_slide_in_one_undo_step() {
    let mut h = H::new();
    let doc = h.open();
    let mut titles = vec![];
    for slide in [0usize, 1] {
        h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": slide}}));
        let shapes = h.shapes(doc, slide);
        let t = shapes.iter().find(|s| s["placeholder"] == "title" || s["placeholder"] == "ctrTitle").unwrap_or_else(|| panic!("{shapes:?}"))["id"]
            .as_u64()
            .unwrap();
        h.call("cmd.run", json!({"doc": doc, "id": "text.set", "params": {"id": t, "text": "We recieve and recieve"}}));
        titles.push(t);
    }
    let list = h.call("proof.list", json!({"doc": doc}));
    let ids: Vec<Value> = list.as_array().unwrap().iter().filter(|i| i["word"] == "recieve").map(|i| i["id"].clone()).collect();
    assert_eq!(ids.len(), 4, "{list}");
    let changes: Vec<Value> = ids.iter().map(|id| json!({"id": id, "text": "receive"})).collect();
    h.call("proof.replace", json!({"doc": doc, "changes": changes}));
    let text = |h: &mut H, slide: usize, id: u64| h.shapes(doc, slide).into_iter().find(|s| s["id"] == id).unwrap()["text"].clone();
    assert_eq!((text(&mut h, 0, titles[0]), text(&mut h, 1, titles[1])), (json!("We receive and receive"), json!("We receive and receive")));
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(
        (text(&mut h, 0, titles[0]), text(&mut h, 1, titles[1])),
        (json!("We recieve and recieve"), json!("We recieve and recieve")),
        "one undo step"
    );
}

/// Set Transparent Color, Draw Table and the table Eraser are pointer modes: the ribbon's
/// command turns one on, the pointer then does what it says, Esc puts it away.
#[test]
fn transparent_colour_draw_table_and_eraser_are_pointer_modes() {
    const RED: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
    let mut h = H::new();
    let doc = h.open();
    let run = |h: &mut H, id: &str, params: Value| h.call("cmd.run", json!({"doc": doc, "id": id, "params": params}));
    let press = |h: &mut H, x: f64, y: f64, to: (f64, f64)| {
        let down = h.call("pointer.down", json!({"doc": doc, "page": 0, "x": x, "y": y, "clicks": 1, "button": 0, "mods": {}}));
        h.call("pointer.move", json!({"doc": doc, "page": 0, "x": to.0, "y": to.1, "buttons": 1, "mods": {}}));
        let up = h.call("pointer.up", json!({"doc": doc, "page": 0, "x": to.0, "y": to.1, "mods": {}}));
        (down, up)
    };
    let state = |h: &mut H, id: &str| h.call("cmd.states", json!({"doc": doc, "ids": [id]}))[id]["checked"].clone();
    // Set Transparent Color: refused without a picture, then one click on it.
    run(&mut h, "edit.deselect", json!({}));
    assert!(h.try_call("cmd.run", json!({"doc": doc, "id": "picture.transparentColor", "params": {}})).is_err());
    let pic = run(&mut h, "insert.picture", json!({"data": RED, "name": "red.png", "rect": [100, 100, 200, 200]}))["value"]["id"].clone();
    run(&mut h, "edit.select", json!({"ids": [pic]}));
    run(&mut h, "picture.transparentColor", json!({}));
    assert_eq!(state(&mut h, "picture.transparentColor"), true);
    let hover = h.call("pointer.move", json!({"doc": doc, "page": 0, "x": 150, "y": 150, "buttons": 0, "mods": {}}));
    assert_eq!(hover["cursor"], "crosshair");
    press(&mut h, 150.0, 150.0, (150.0, 150.0));
    assert_eq!(state(&mut h, "picture.transparentColor"), false, "one click");
    let shape = h.call("query", json!({"doc": doc, "name": "shape.inspect", "params": {"id": pic}}));
    assert!(shape.to_string().contains("clearColor"), "{shape}");

    // Draw Table: a drag across a cell splits it; Eraser: a click on that border merges it again.
    let t = run(&mut h, "insert.table", json!({"rows": 2, "cols": 2, "rect": [300, 200, 200, 100]}))["value"]["id"].clone();
    let cells = |h: &mut H| {
        let v = h.call("query", json!({"doc": doc, "name": "shape.inspect", "params": {"id": t}}));
        v["shape"]["kind"]["Table"]["cols"].as_array().or_else(|| v["shape"]["kind"]["cols"].as_array()).map(Vec::len).unwrap_or(0)
    };
    let before = cells(&mut h);
    run(&mut h, "table.drawLine", json!({}));
    let (_, up) = press(&mut h, 350.0, 205.0, (350.0, 295.0));
    assert!(up["patch"].is_object());
    assert_eq!(cells(&mut h), before + 1, "a new column line");
    assert_eq!(state(&mut h, "table.drawLine"), true, "the pencil stays on");
    // On an empty part of the slide the pencil draws a box (a rectangle's preview), and a one-cell
    // table fills it; the pencil stays on and splits that table too.
    h.call("pointer.down", json!({"doc": doc, "page": 0, "x": 750, "y": 450, "clicks": 1, "button": 0, "mods": {}}));
    let mv = h.call("pointer.move", json!({"doc": doc, "page": 0, "x": 550, "y": 320, "buttons": 1, "mods": {}}));
    let fb = h.call("doc.state", json!({"doc": doc}))["feedback"]["preview"].clone();
    assert!(mv["patch"].is_object());
    assert_eq!(fb["preset"], "rect", "{fb}");
    assert_eq!((fb["rect"]["x"].as_f64(), fb["rect"]["w"].as_f64()), (Some(550.0), Some(200.0)), "{fb}");
    let up = h.call("pointer.up", json!({"doc": doc, "page": 0, "x": 550, "y": 320, "mods": {}}));
    assert!(up["patch"].is_object());
    let drawn = h.call("doc.state", json!({"doc": doc}))["selection"]["shapes"][0].clone();
    assert_ne!(drawn, t);
    let v = h.call("query", json!({"doc": doc, "name": "shape.inspect", "params": {"id": drawn}}));
    assert!(v.to_string().contains("Table"), "a table: {v}");
    assert_eq!(state(&mut h, "table.drawLine"), true, "the pencil stays on");
    let undo = h.call("query", json!({"doc": doc, "name": "document.inspect"}))["undo"].clone();
    assert_eq!(undo, "Draw Table");
    press(&mut h, 650.0, 325.0, (650.0, 455.0));
    let v = h.call("query", json!({"doc": doc, "name": "shape.inspect", "params": {"id": drawn}}));
    let cols = v["shape"]["kind"]["Table"]["cols"].as_array().or_else(|| v["shape"]["kind"]["cols"].as_array()).map(Vec::len);
    assert_eq!(cols, Some(2), "split by the pencil: {v}");
    // A click off the tables puts the pencil away.
    press(&mut h, 850.0, 500.0, (850.0, 500.0));
    assert_eq!(state(&mut h, "table.drawLine"), false);
    run(&mut h, "table.drawLine", json!({}));
    h.call("input.key", json!({"doc": doc, "key": "Escape", "code": "Escape", "mods": {}}));
    assert_eq!(state(&mut h, "table.drawLine"), false);
    run(&mut h, "table.eraseLine", json!({}));
    press(&mut h, 350.0, 230.0, (350.0, 230.0));
    assert_eq!(state(&mut h, "table.eraseLine"), true);
    let undo = h.call("query", json!({"doc": doc, "name": "document.inspect"}))["undo"].clone();
    assert_eq!(undo, "Table Eraser", "the cells either side of the line merged");
}

/// A show that jumps to a slide with Morph morphs from the slide it left, neighbour or not.
#[test]
fn morph_plays_between_slides_that_are_not_neighbours() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 2}}));
    h.call("cmd.run", json!({"doc": doc, "id": "transition.set", "params": {"kind": "morph", "duration": 1000}}));
    let show = h.call("show.start", json!({"doc": doc, "from": 0}))["show"].as_u64().unwrap();
    let s = h.call("show.goto", json!({"show": show, "slide": 2}));
    assert_eq!((s["transition"]["kind"].as_str(), s["transition"]["from"].as_u64()), (Some("morph"), Some(0)), "{s}");
    let frame = |h: &mut H, p: f64| {
        h.try_bin("show.frame", json!({"show": show, "width": 320, "height": 180, "transition": p}), &[]).unwrap().binary.unwrap()
    };
    let (start, mid, end) = (frame(&mut h, 0.0), frame(&mut h, 0.5), frame(&mut h, 1.0));
    assert_eq!(start.len(), 320 * 180 * 4);
    assert!(mid != start && mid != end, "halfway between the two slides");
}

/// Play From on the canvas: the slide's sequence on one clock, from the effect asked for.
#[test]
fn animations_preview_on_one_clock_without_a_show() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    assert!(h.try_call("show.preview", json!({"doc": doc, "slide": 1})).is_err(), "nothing to preview yet");
    let bx = h.shape(doc, 1, "Box");
    h.call("cmd.run", json!({"doc": doc, "id": "edit.select", "params": {"ids": [bx["id"]]}}));
    h.call("cmd.run", json!({"doc": doc, "id": "animation.add", "params": {"effect": "fade", "class": "entr", "duration": 500}}));
    h.call("cmd.run", json!({"doc": doc, "id": "animation.add", "params": {"effect": "spin", "class": "emph", "duration": 1000}}));
    let p = h.call("show.preview", json!({"doc": doc, "slide": 1}));
    assert_eq!((p["durationMs"].as_f64(), p["fromMs"].as_f64()), (Some(1500.0), Some(0.0)), "{p}");
    assert_eq!(h.call("show.preview", json!({"doc": doc, "slide": 1, "from": 1}))["fromMs"], 500.0);
    let frame = |h: &mut H, time: f64| {
        let r = h.try_bin("show.previewFrame", json!({"doc": doc, "slide": 1, "time": time, "width": 320, "height": 180}), &[]).unwrap();
        (r.result, r.binary.unwrap_or_default())
    };
    let (start, before) = frame(&mut h, 0.0);
    assert_eq!((start["w"].as_u64(), start["done"].as_bool()), (Some(320), Some(false)), "{start}");
    let (end, after) = frame(&mut h, 2.0);
    assert_eq!(end["done"], true);
    assert_ne!(before, after, "the box faded in");
}

/// Pixel `(x, y)` of straight RGBA8 `w` wide.
fn px(bytes: &[u8], w: u64, x: u64, y: u64) -> [u8; 4] {
    let i = ((y * w + x) * 4) as usize;
    [bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]
}

#[test]
fn a_show_steps_through_clicks_and_slides_with_frames_as_the_show_draws_them() {
    let mut h = H::new();
    let doc = h.open();
    // Slide 2 fades in and its box flies in on a click.
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    h.call("cmd.run", json!({"doc": doc, "id": "transition.set", "params": {"kind": "fade", "duration": 500}}));
    let bx = h.shape(doc, 1, "Box");
    h.call("cmd.run", json!({"doc": doc, "id": "edit.select", "params": {"ids": [bx["id"]]}}));
    h.call("cmd.run", json!({"doc": doc, "id": "animation.add", "params": {"effect": "appear", "class": "entr"}}));
    h.call("cmd.run", json!({"doc": doc, "id": "edit.deselect"}));
    let s = h.call("show.start", json!({"doc": doc, "from": 0}));
    let show = s["show"].as_u64().unwrap();
    assert_eq!((s["slide"].as_u64(), s["action"].as_str()), (Some(0), Some("slide")), "{s}");
    assert_eq!(s["order"], json!([0, 1, 2]));
    // A frame: the slide fitted in the window, no placeholder prompts.
    let f = h.try_bin("show.frame", json!({"show": show, "width": 480, "height": 480}), &[]).unwrap();
    assert_eq!((f.result["w"].as_u64(), f.result["h"].as_u64()), (Some(480), Some(270)));
    assert_eq!(f.binary.clone().unwrap().len(), 480 * 270 * 4);
    // Next: slide 2 with its fade from slide 1, the box not there yet.
    let s = h.call("show.next", json!({"show": show}));
    assert_eq!((s["slide"].as_u64(), s["action"].as_str(), s["steps"].as_u64()), (Some(1), Some("slide"), Some(1)), "{s}");
    assert_eq!(s["transition"]["kind"], "fade");
    assert_eq!((s["transition"]["durationMs"].as_u64(), s["transition"]["from"].as_u64()), (Some(500), Some(0)));
    let mid = h.try_bin("show.frame", json!({"show": show, "width": 960, "height": 540, "transition": 0.5}), &[]).unwrap();
    let end = h.try_bin("show.frame", json!({"show": show, "width": 960, "height": 540}), &[]).unwrap();
    assert_ne!(mid.binary.clone().unwrap(), end.binary.clone().unwrap(), "halfway through the fade differs from the slide");
    let b: Vec<f64> = bx["box"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    let (cx, cy) = ((b[0] + b[2] / 2.0) as u64, (b[1] + b[3] / 2.0) as u64);
    let before = px(&end.binary.clone().unwrap(), 960, cx, cy);
    // The presenter view's Next before the click: this slide with the box built.
    let ahead = h.try_bin("show.frame", json!({"show": show, "width": 960, "height": 540, "slide": 1, "next": true}), &[]).unwrap();
    assert_eq!((ahead.result["slide"].as_u64(), ahead.result["step"].as_u64()), (Some(1), Some(1)), "{}", ahead.result);
    let built_ahead = px(&ahead.binary.clone().unwrap(), 960, cx, cy);
    assert_ne!(built_ahead, before, "the next build shows the box");
    // The click plays the box's entrance; once it is done, the box shows.
    let s = h.call("show.next", json!({"show": show}));
    assert_eq!((s["action"].as_str(), s["playing"].as_bool()), (Some("playStep"), Some(true)), "{s}");
    assert!(s["stepMs"].as_f64().is_some());
    let s = h.call("show.stepDone", json!({"show": show}));
    assert_eq!((s["step"].as_u64(), s["playing"].as_bool()), (Some(1), Some(false)), "{s}");
    let built = h.try_bin("show.frame", json!({"show": show, "width": 960, "height": 540}), &[]).unwrap();
    assert_ne!(px(&built.binary.clone().unwrap(), 960, cx, cy), before, "the box appeared at ({cx}, {cy})");
    assert_eq!(px(&built.binary.clone().unwrap(), 960, cx, cy), built_ahead, "as the presenter view showed it coming");
    // The presenter view's next slide.
    let n = h.try_bin("show.frame", json!({"show": show, "width": 320, "height": 180, "slide": 2}), &[]).unwrap();
    assert_eq!((n.result["slide"].as_u64(), n.result["w"].as_u64()), (Some(2), Some(320)));
    // Back undoes the step; goto and the end of the show.
    assert_eq!(h.call("show.prev", json!({"show": show}))["action"], "stepBack");
    let s = h.call("show.goto", json!({"show": show, "slide": 2}));
    assert_eq!(s["slide"], 2);
    assert_eq!(h.call("show.next", json!({"show": show}))["action"], "end");
    let f = h.try_bin("show.frame", json!({"show": show, "width": 16, "height": 9}), &[]).unwrap();
    assert_eq!(f.result["ended"], true);
    assert_eq!(h.call("show.next", json!({"show": show}))["action"], "exit");
    h.call("show.end", json!({"show": show}));
    assert!(h.try_call("show.next", json!({"show": show})).is_err());
}

/// Real decks: `KEY_PPTX_CORPUS=<folder> cargo test … --test host -- --ignored --nocapture`.
#[test]
#[ignore]
fn real_decks_open_render_extract_and_round_trip() {
    let Ok(dir) = std::env::var("KEY_PPTX_CORPUS") else { return };
    let mut files: Vec<_> =
        std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "pptx")).collect();
    files.sort();
    let out = temp("corpus");
    for f in files {
        let t0 = std::time::Instant::now();
        let mut h = H::new();
        let v = h.call("doc.open", json!({"path": f.to_string_lossy()}));
        let doc = v["doc"].as_u64().unwrap();
        let n = v["slides"].as_array().unwrap().len();
        let opened = t0.elapsed();
        for i in 0..n {
            h.tile(doc, i).unwrap_or_else(|e| panic!("{} slide {i}: {e}", f.display()));
        }
        let drawn = t0.elapsed();
        let x = key_office_pptx::extract(&f).unwrap();
        let text = h.call("query.text", json!({"doc": doc}));
        assert_eq!(
            x["sections"].as_array().unwrap().iter().map(|s| s["anchor"].clone()).collect::<Vec<_>>(),
            text["sections"].as_array().unwrap().iter().map(|s| s["anchor"].clone()).collect::<Vec<_>>(),
            "{}: the index and the editor agree",
            f.display()
        );
        // An edit on every slide, saved and reopened.
        for i in 0..n {
            let _ = h.try_call("cmd.run", json!({"doc": doc, "id": "slide.notes", "params": {"index": i, "text": format!("Note {i}")}}));
        }
        let saved = out.join(f.file_name().unwrap());
        h.call("doc.save", json!({"doc": doc, "path": saved.to_string_lossy()}));
        let mut h2 = H::new();
        let v2 = h2.call("doc.open", json!({"path": saved.to_string_lossy()}));
        assert_eq!(v2["slides"].as_array().unwrap().len(), n);
        let keys = |v: &Value| v["slides"].as_array().unwrap().iter().map(|s| s["key"].clone()).collect::<Vec<_>>();
        assert_eq!(keys(&v2), keys(&v), "{}: keys survive the save", f.display());
        let cites = h2.call("cite.list", json!({"doc": v2["doc"]}));
        // Slides from Outline makes its slides on every deck, whatever its layouts.
        let made = h2.call("cmd.run", json!({"doc": v2["doc"], "id": "slide.fromOutline", "params": {"text": "Outline title\n\tA point\nSecond"}}));
        assert_eq!(made["value"]["slides"], 2, "{}: slides from the outline", f.display());
        println!(
            "{:<28} {n:>3} slides  open {opened:>9.1?}  drawn {drawn:>9.1?}  citations {}",
            f.file_name().unwrap().to_string_lossy(),
            cites.as_array().unwrap().len()
        );
    }
}

/// The runs of a shape as `shape.inspect` reports them: (text, lang, noProof).
fn run_langs(h: &mut H, doc: u64, id: u64) -> Vec<(String, Option<String>, bool)> {
    let v = h.call("query", json!({"doc": doc, "name": "shape.inspect", "params": {"id": id}}));
    let mut out = Vec::new();
    for p in v["shape"]["text"]["paragraphs"].as_array().cloned().unwrap_or_default() {
        for r in p["runs"].as_array().cloned().unwrap_or_default() {
            let text = r["text"].as_str().unwrap_or("").to_string();
            out.push((text, r["props"]["lang"].as_str().map(str::to_string), r["props"]["noProof"] == json!(true)));
        }
    }
    out
}

#[test]
fn proofing_language_and_do_not_check_save_as_drawingml_and_reopen() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let title = h.shape(doc, 1, "Title 1")["id"].as_u64().unwrap();
    // Every text French, then the title's first word German and not checked.
    h.call("cmd.run", json!({"doc": doc, "id": "format.languageAll", "params": {"lang": "fr-FR"}}));
    h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": title, "at": [0, 0]}}));
    h.call("cmd.run", json!({"doc": doc, "id": "text.select", "params": {"anchor": [0, 0], "caret": [0, 3]}}));
    h.call("cmd.run", json!({"doc": doc, "id": "format.language", "params": {"lang": "de-DE", "noProof": true}}));
    let runs = run_langs(&mut h, doc, title);
    assert_eq!(runs.first().map(|r| (r.1.as_deref(), r.2)), Some((Some("de-DE"), true)), "{runs:?}");
    assert!(runs.iter().skip(1).all(|r| r.1.as_deref() == Some("fr-FR") && !r.2), "{runs:?}");
    let dir = temp("lang");
    let out = dir.join("lang.pptx");
    h.call("doc.save", json!({"doc": doc, "path": out.to_string_lossy()}));
    let slide2 = zip_part(&std::fs::read(&out).unwrap(), "ppt/slides/slide2.xml");
    assert!(slide2.contains(r#"lang="de-DE""#) && slide2.contains(r#"noProof="1""#) && slide2.contains(r#"lang="fr-FR""#), "{slide2}");
    // Reopened: the same runs, and the deck's language is what unmarked text is checked in.
    let mut h2 = H::new();
    let d2 = h2.call("doc.open", json!({"path": out.to_string_lossy()}))["doc"].as_u64().unwrap();
    h2.call("cmd.run", json!({"doc": d2, "id": "slide.go", "params": {"index": 1}}));
    let t2 = h2.shape(d2, 1, "Title 1")["id"].as_u64().unwrap();
    assert_eq!(run_langs(&mut h2, d2, t2), runs);
    // Not checked: the German run has no marks however it is spelt.
    let listed = h2.call("proof.list", json!({"doc": d2}));
    assert!(listed.as_array().unwrap().iter().all(|i| !(i["slide"] == 1 && i["shape"] == json!(t2) && i["start"].as_u64() < Some(3))), "{listed}");
    // And the French ones are checked in French.
    assert!(
        listed.as_array().unwrap().iter().filter(|i| i["slide"] == 1).all(|i| i["lang"].as_str().unwrap().eq_ignore_ascii_case("fr-FR")),
        "{listed}"
    );
}

#[test]
fn a_deck_answers_the_shared_proofing_commands_and_the_engines_add_to_dictionary_is_keys() {
    let mut h = H::new();
    let doc = h.open();
    let langs = h.call("proof.languages", json!({"doc": doc}));
    assert_eq!(langs["languages"].as_array().unwrap().len(), key_office_kit::proof::LANGUAGES.len());
    assert_eq!(langs["languages"][0], json!({"tag": "en-US", "check": "dictionary"}));
    // DeckCraft's own Add to Dictionary (the command search finds it) adds to Key's dictionary.
    h.call("cmd.run", json!({"doc": doc, "id": "review.addToDictionary", "params": {"word": "Snorfblat"}}));
    let words = h.call("proof.dictionary", json!({"doc": doc}));
    assert!(words["words"].as_array().unwrap().iter().any(|w| w == "snorfblat"), "{words}");
    h.call("proof.dictionary", json!({"doc": doc, "remove": ["snorfblat"]}));
    assert!(!key_office_kit::proof::check_paragraph("a snorfblat", &[(0..11, key_office_kit::proof::ProofLang::En)]).is_empty());
}

/// R21: a PowerPoint comment written from Markdown keeps plain text in the file (citations as
/// their formatted text, hyperlinks with their address) and answers the rich comment as a
/// record keyed by the comment; the list gives the record's Markdown back while the file's text
/// is still what was written, and the file's text once it isn't.
#[test]
fn rich_comments_keep_plain_text_in_the_file_and_markdown_in_a_record() {
    let mut h = H::new();
    let doc = h.open();
    let md = "See **this** and [(Doe, 2020)](key://source/abc?cite=%5B%5D) at [the guide](https://example.org)";
    let added = h.call("cmd.run", json!({"doc": doc, "id": "comment.add", "params": {"markdown": md}}))["value"].clone();
    let rich = added["rich"].clone();
    assert_eq!(rich["collection"], "comments");
    assert_eq!(rich["data"]["markdown"], md);
    let text = "See this and (Doe, 2020) at the guide (https://example.org)";
    assert_eq!(rich["data"]["text"], text);
    let key = rich["id"].as_str().unwrap().to_string();
    let replied = h.call("cmd.run", json!({"doc": doc, "id": "comment.reply", "params": {"index": 0, "markdown": "Yes, *agreed*"}}))["value"].clone();
    let reply_key = replied["rich"]["id"].as_str().unwrap().to_string();
    assert!(reply_key.starts_with(&format!("{key}>")), "{reply_key}");
    assert_eq!(replied["rich"]["data"]["text"], "Yes, agreed");

    // The file holds the plain text.
    let out = temp("rich-comments").join("comments.pptx");
    h.call("doc.save", json!({"doc": doc, "path": out.to_string_lossy()}));
    let mut h2 = H::new();
    let d2 = h2.call("doc.open", json!({"path": out.to_string_lossy()}))["doc"].as_u64().unwrap();
    let records = json!({ key.clone(): rich["data"], reply_key.clone(): replied["rich"]["data"] });
    let list = h2.call("query", json!({"doc": d2, "name": "comment.list", "params": {"rich": records}}));
    let c = &list[0];
    assert_eq!(c["text"], text);
    assert_eq!((c["key"].as_str(), c["markdown"].as_str()), (Some(key.as_str()), Some(md)), "{c}");
    assert_eq!(c["replies"][0]["key"], json!(reply_key));
    assert_eq!(c["replies"][0]["markdown"], "Yes, *agreed*");
    assert!(c.get("staleRecord").is_none());

    // Changed outside Key: the file wins, read as Markdown, and the record is reported stale.
    let mut changed = records.clone();
    changed[&key]["text"] = json!("something else");
    let list = h2.call("cmd.run", json!({"doc": d2, "id": "comment.list", "params": {"rich": changed}}))["value"].clone();
    assert_eq!(list[0]["markdown"], json!("See this and (Doe, 2020) at the guide (https://example.org)"));
    assert_eq!(list[0]["staleRecord"], true);
    // Without records, plain text comes back escaped, so it reads as the same text.
    h2.call("cmd.run", json!({"doc": d2, "id": "comment.add", "params": {"text": "a *b* c"}}));
    let list = h2.call("query", json!({"doc": d2, "name": "comment.list"}));
    assert_eq!(list[1]["markdown"], "a \\*b\\* c");
    // `commands.list` documents the new parameter.
    let cmds = h2.call("commands.list", json!({}));
    let p = cmds.as_array().unwrap().iter().find(|x| x["id"] == "comment.add").unwrap()["params"].as_str().unwrap().to_string();
    assert!(p.contains("markdown"), "{p}");
}

#[test]
fn a_slide_citation_is_one_link_per_work_and_reads_back_as_one() {
    let mut h = H::new();
    let doc = h.open();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let body = h.shape(doc, 1, "Content Placeholder 2")["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": body, "at": [0, 11]}}));
    let items = vec![json!({"id": "a"}), json!({"id": "b", "locator": "4"})];
    let parts = [
        key_office_kit::cite::pieces::Part { text: " (".into(), item: None },
        key_office_kit::cite::pieces::Part { text: "A".into(), item: Some(0) },
        key_office_kit::cite::pieces::Part { text: "; ".into(), item: None },
        key_office_kit::cite::pieces::Part { text: "B, p. 4".into(), item: Some(1) },
        key_office_kit::cite::pieces::Part { text: ")".into(), item: None },
    ];
    let pieces = key_office_kit::cite::pieces::build_key(&items, "grp1", &parts, " (A; B, p. 4)").unwrap();
    assert_eq!(pieces.len(), 2);
    let href = pieces[0].href.clone().unwrap();
    let r = h.call("cite.insert", json!({"doc": doc, "href": href, "text": " (A; B, p. 4)", "pieces": pieces}));
    let list = h.call("cite.list", json!({"doc": doc}));
    assert_eq!(list.as_array().unwrap().len(), 1, "{list}");
    let c = &list[0];
    assert_eq!((c["id"].as_str(), c["text"].as_str(), c["group"].as_str()), (r["id"].as_str(), Some(" (A; B, p. 4)"), Some("grp1")));
    assert_eq!(c["items"], json!([{"id": "a"}, {"id": "b", "locator": "4"}]));
    // An older one-link citation reads as before and is written per work when rewritten.
    let old = "key://source/c?cite=%5B%7B%22id%22%3A%22c%22%7D%5D";
    h.call("cmd.run", json!({"doc": doc, "id": "text.select", "params": {"anchor": [0, 0], "caret": [0, 0]}}));
    let o = h.call("cite.insert", json!({"doc": doc, "href": old, "text": "(C) "}));
    let legacy = h.call("cite.list", json!({"doc": doc})).as_array().unwrap().iter().find(|x| x["id"] == o["id"]).unwrap().clone();
    assert_eq!((legacy["legacy"].as_bool(), legacy["items"][0]["id"].as_str()), (Some(true), Some("c")));
    let one = key_office_kit::cite::pieces::build_key(&[json!({"id": "c"})], "grp2", &[], "(C) ").unwrap();
    h.call("cite.apply", json!({"doc": doc, "updates": [{"id": o["id"], "text": "(C) ", "pieces": one}]}));
    let now = h.call("cite.list", json!({"doc": doc}));
    assert!(now.as_array().unwrap().iter().any(|x| x["group"] == "grp2" && x["legacy"].is_null()), "{now}");
    assert_eq!(now.as_array().unwrap().len(), 2);
}
