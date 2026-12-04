//! Key's Vim layer on decks: the text being edited as lines, and one command's steps as one undo
//! step, on the synthetic deck `fixtures/basic.pptx`.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use key_office_kit::ipc::{Memory, Reply};
use key_office_kit::render::{CACHE_BYTES, Renderer};
use key_office_pptx::Core;
use key_office_pptx::render::{PptxTiles, Snaps};
use serde_json::{Value, json};

const BASIC: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/basic.pptx");

struct H {
    core: Core,
    next: u64,
}

impl H {
    fn new() -> H {
        let sink = Arc::new(Memory::default());
        let renderer = Arc::new(Renderer::new(sink.clone(), CACHE_BYTES));
        let snaps = Arc::new(Snaps::default());
        renderer.register("pptx", Arc::new(PptxTiles(snaps.clone())));
        H { core: Core::new(snaps, renderer, sink, Default::default()), next: 1 }
    }
    fn try_call(&mut self, cmd: &str, args: Value) -> Result<Value, String> {
        self.next += 1;
        let r = self.core.request(self.next, cmd, &args, &[]).unwrap_or_else(|| Ok(Reply::json(json!({}))));
        self.core.flush_events();
        r.map(|r| r.result)
    }
    fn call(&mut self, cmd: &str, args: Value) -> Value {
        self.try_call(cmd, args.clone()).unwrap_or_else(|e| panic!("{cmd} {args}: {e}"))
    }
    fn title(&mut self, doc: u64) -> String {
        let shapes = self.call("query", json!({"doc": doc, "name": "slide.inspect", "params": {"index": 1}}));
        let title = shapes["shapes"].as_array().unwrap().iter().find(|s| s["name"] == json!("Title 1")).unwrap().clone();
        title["text"].as_str().unwrap().to_string()
    }
}

#[test]
fn the_edited_text_reads_as_lines_and_a_command_is_one_undo_step() {
    let mut h = H::new();
    let doc = h.call("doc.open", json!({"path": BASIC}))["doc"].as_u64().unwrap();
    assert_eq!(h.call("vim.text", json!({"doc": doc})), Value::Null, "no text is being edited");
    assert!(h.try_call("vim.edit", json!({"doc": doc, "base": {"first": 0}, "steps": []})).is_err());
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let shapes = h.call("query", json!({"doc": doc, "name": "slide.inspect", "params": {"index": 1}}));
    let id = shapes["shapes"].as_array().unwrap().iter().find(|s| s["name"] == json!("Title 1")).unwrap()["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": id, "end": true}}));
    let t = h.call("vim.text", json!({"doc": doc}));
    assert_eq!(t["lines"], json!(["Results"]));
    assert_eq!((t["head"].clone(), t["anchor"].clone()), (json!([0, 7]), json!([0, 7])));
    // `ciw` + "Findings", as `.` replays it: select, cut, type, in one step.
    let r = h.call(
        "vim.edit",
        json!({"doc": doc, "base": t["base"], "steps": [{"select": {"anchor": [0, 0], "head": [0, 7]}}, {"id": "edit.cut"}, {"id": "text.insert", "params": {"text": "Findings"}}, {"select": {"anchor": [0, 7], "head": [0, 7]}}]}),
    );
    assert_eq!(r["clipboard"]["text"], "Results");
    assert_eq!(h.title(doc), "Findings");
    assert_eq!(h.call("vim.text", json!({"doc": doc}))["head"], json!([0, 7]));
    // `o`: a new paragraph below.
    h.call("vim.edit", json!({"doc": doc, "base": t["base"], "steps": [{"select": {"anchor": [0, 8], "head": [0, 8]}}, {"id": "text.insert", "params": {"text": "\nmore"}}]}));
    assert_eq!(h.call("vim.text", json!({"doc": doc}))["lines"], json!(["Findings", "more"]));
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(h.call("vim.text", json!({"doc": doc}))["lines"], json!(["Findings"]));
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(h.title(doc), "Results", "the change and its typing undo as one step");
    // A failing step leaves nothing behind.
    assert!(
        h.try_call(
            "vim.edit",
            json!({"doc": doc, "base": t["base"], "steps": [{"select": {"anchor": [0, 0], "head": [0, 3]}}, {"id": "edit.cut"}, {"id": "no.such"}]})
        )
        .is_err()
    );
    assert_eq!(h.title(doc), "Results");
}

#[test]
fn a_change_and_its_typing_undo_together_and_j_reads_drawn_lines() {
    let mut h = H::new();
    let doc = h.call("doc.open", json!({"path": BASIC}))["doc"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "slide.go", "params": {"index": 1}}));
    let shapes = h.call("query", json!({"doc": doc, "name": "slide.inspect", "params": {"index": 1}}));
    let id = shapes["shapes"].as_array().unwrap().iter().find(|s| s["name"] == json!("Title 1")).unwrap()["id"].as_u64().unwrap();
    h.call("cmd.run", json!({"doc": doc, "id": "text.edit", "params": {"id": id, "end": true}}));
    let t = h.call("vim.text", json!({"doc": doc, "display": 1}));
    // One drawn line: `j` and `k` stay where they are.
    assert_eq!((t["display"]["down"].clone(), t["display"]["up"].clone()), (json!([0, 7]), json!([0, 7])));
    assert!(t["display"]["goal"].as_f64().is_some());
    // `cw` with `insert`: the typing that follows joins its undo step until the next Vim command.
    let r = h.call(
        "vim.edit",
        json!({"doc": doc, "base": t["base"], "insert": true, "steps": [{"select": {"anchor": [0, 0], "head": [0, 7]}}, {"id": "edit.cut"}, {"select": {"anchor": [0, 0], "head": [0, 0]}}]}),
    );
    let next = r["patch"]["selection"]["caret"]["next"].as_f64();
    assert!(next.is_none(), "an empty line has nothing after the caret");
    h.call("input.text", json!({"doc": doc, "text": "Find"}));
    h.call("input.text", json!({"doc": doc, "text": "ings"}));
    assert_eq!(h.title(doc), "Findings");
    h.call("vim.text", json!({"doc": doc}));
    h.call("cmd.run", json!({"doc": doc, "id": "edit.undo"}));
    assert_eq!(h.title(doc), "Results", "one undo takes back the change and its typing");
    // The caret before a character: the block covers that character's width.
    let t = h.call("vim.text", json!({"doc": doc}));
    let r = h.call("vim.edit", json!({"doc": doc, "base": t["base"], "steps": [{"select": {"anchor": [0, 0], "head": [0, 0]}}]}));
    let next = r["patch"]["selection"]["caret"]["next"].as_f64().expect("a width under the caret");
    assert!(next > 1.0, "{next}");
}
