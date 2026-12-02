//! The combined host: a Word document and a deck in one process, routed by document, drawn by
//! the one renderer (one cache, one budget), unchanged slides keeping their tiles.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use key_office_kit::host::{Router, StartBackend};
use key_office_kit::ipc::{self, Memory};
use serde_json::{Value, json};

const ENGINES: &[StartBackend] = &[key_office_docx::start, key_office_pptx::start];

struct Host {
    router: Router,
    sink: Arc<Memory>,
    next: std::cell::Cell<u64>,
}

impl Host {
    fn new() -> Host {
        let sink = Arc::new(Memory::default());
        Host { router: Router::new(sink.clone(), ENGINES), sink, next: std::cell::Cell::new(1) }
    }

    /// Sends a request and waits for its answer's header.
    fn call(&self, command: &str, args: Value) -> Value {
        let id = self.next.get();
        self.next.set(id + 1);
        let (env, bin) = ipc::parse_frame(&ipc::encode_request(id, command, &args, &[])).unwrap();
        self.router.handle(env, bin);
        let end = std::time::Instant::now() + std::time::Duration::from_secs(30);
        loop {
            for f in self.sink.0.lock().unwrap().iter() {
                let (h, _) = ipc::read_frame(&mut f.as_slice()).unwrap().unwrap();
                if h["id"].as_u64() == Some(id) {
                    assert_eq!(h["ok"], json!(true), "{command}: {h}");
                    return h["result"].clone();
                }
            }
            assert!(std::time::Instant::now() < end, "no answer to {command}");
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }

    fn stats(&self) -> Value {
        self.call("render.stats", json!({}))
    }
}

#[test]
fn a_document_and_a_deck_share_one_host_and_one_renderer() {
    let h = Host::new();
    let engines = h.call("host.engines", json!({}));
    assert_eq!(engines.as_array().unwrap().iter().map(|e| e["kind"].as_str().unwrap()).collect::<Vec<_>>(), ["docx", "pptx"]);

    // A request that names no format goes to DOCX, as it always did.
    let doc = h.call("doc.new", json!({}))["doc"].as_u64().unwrap();
    let deck = h.call("doc.new", json!({"format": "pptx"}));
    let (deck, slide_w) = (deck["doc"].as_u64().unwrap(), deck["pages"][0]["w"].as_f64().unwrap());
    assert_ne!(doc, deck, "ids are unique across engines");
    assert!(slide_w > 0.0);

    // Each request goes to its document's engine.
    h.call("input.text", json!({"doc": doc, "text": "Kilns"}));
    let state = h.call("doc.state", json!({"doc": doc}));
    assert_eq!(state["dirty"], json!(true));
    assert!(h.call("query.text", json!({"doc": deck}))["sections"].is_array());

    // One renderer draws both: a tile of each, then the same tiles from the one cache.
    let tile = |d: u64| json!({"doc": d, "page": 0, "scale": 1.0, "tx": 0, "ty": 0, "size": 256});
    for d in [doc, deck] {
        let t = h.call("render.tile", tile(d));
        assert_eq!((t["w"].as_u64(), t["h"].as_u64()), (Some(256), Some(256)));
    }
    let before = h.stats();
    assert_eq!(before["rendered"], json!(2));
    for d in [doc, deck] {
        h.call("render.tile", tile(d));
    }
    assert_eq!(h.stats()["cacheHits"], json!(2));

    // A new slide leaves slide 1 as it was: its tile is not drawn again.
    let added = h.call("cmd.run", json!({"doc": deck, "id": "slide.new"}));
    let changed: Vec<u64> = added["patch"]["changedPages"].as_array().unwrap().iter().filter_map(Value::as_u64).collect();
    assert!(!changed.contains(&0), "{changed:?}");
    h.call("render.tile", tile(deck));
    let after = h.stats();
    assert_eq!((after["rendered"].clone(), after["cacheHits"].clone()), (json!(2), json!(3)));
    assert!(h.call("render.thumb", json!({"doc": deck, "page": 1, "maxW": 240, "maxH": 240}))["w"].as_u64().unwrap() <= 240);

    // Putting a deck away drops its tiles from the shared cache, not the document's.
    h.call("render.release", json!({"doc": deck}));
    let tiles = h.stats()["cacheTiles"].as_u64().unwrap();
    assert_eq!(tiles, 1, "the document's tile stays");

    h.call("doc.close", json!({"doc": deck}));
    h.call("doc.close", json!({"doc": doc}));
    assert_eq!(h.stats()["cacheTiles"], json!(0));
    h.router.close();
}

#[test]
fn a_deck_saves_and_reopens_by_path() {
    let h = Host::new();
    let deck = h.call("doc.new", json!({"format": "pptx"}))["doc"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": deck, "id": "slide.new"}));
    let dir = std::env::temp_dir().join(format!("key-office-host-tests-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("deck.pptx");
    let saved = h.call("doc.save", json!({"doc": deck, "path": path.to_str().unwrap()}));
    assert!(saved["bytes"].as_u64().unwrap() > 0);
    // The extension picks the engine.
    let back = h.call("doc.open", json!({"path": path.to_str().unwrap()}));
    assert_eq!((back["format"].as_str(), back["pages"].as_array().map(Vec::len)), (Some("pptx"), Some(2)));
    h.router.close();
    let _ = std::fs::remove_dir_all(&dir);
}

/// A slide show's frames are drawn on the render workers (as tiles are), not on the deck's
/// command thread, and answer their requests like any other call.
#[test]
fn show_frames_come_from_the_render_workers() {
    let h = Host::new();
    let deck = h.call("doc.new", json!({"format": "pptx"}))["doc"].as_u64().unwrap();
    let show = h.call("show.start", json!({"doc": deck, "from": 0}))["show"].as_u64().unwrap();
    let rendered = h.stats()["rendered"].as_u64().unwrap();
    let f = h.call("show.frame", json!({"doc": deck, "show": show, "width": 320, "height": 180}));
    assert_eq!((f["w"].as_u64(), f["slide"].as_u64()), (Some(320), Some(0)), "{f}");
    // Not a tile: nothing cached or counted.
    assert_eq!(h.stats()["rendered"].as_u64(), Some(rendered));
    h.call("show.end", json!({"show": show, "doc": deck}));
}
