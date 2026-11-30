//! Key's Vim layer on documents: `vim.text` reads the lines around the caret, `vim.edit` runs a
//! command's steps as one undo step, in UTF-16 columns.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;

use key_office_docx::host::Core;
use key_office_docx::ipc::Memory;
use key_office_docx::render::Snapshots;
use serde_json::{Value, json};

fn core() -> Core {
    let snaps = Arc::new(Snapshots::default());
    let sink = Arc::new(Memory::default());
    let r = key_office_docx::render::start_renderer(snaps.clone(), sink.clone());
    Core::new(snaps, r, sink)
}

fn call(c: &mut Core, cmd: &str, args: Value) -> Value {
    match c.dispatch_safe(cmd, &args, &[]) {
        Ok(r) => r.result,
        Err(e) => panic!("{cmd}: {e}"),
    }
}

fn doc_with(c: &mut Core, paras: &[&str]) -> u64 {
    let d = call(c, "doc.new", json!({}))["doc"].as_u64().unwrap();
    call(c, "cmd.run", json!({"doc": d, "id": "text.insert", "params": {"text": paras.join("\n"), "paragraphs": true}}));
    d
}

fn lines(c: &mut Core, d: u64) -> Vec<String> {
    let t = call(c, "vim.text", json!({"doc": d}));
    t["lines"].as_array().unwrap().iter().map(|l| l.as_str().unwrap().to_string()).collect()
}

#[test]
fn the_caret_story_reads_as_lines_with_utf16_columns() {
    let mut c = core();
    let d = doc_with(&mut c, &["Alpha beta", "\u{1F600} gamma", "delta"]);
    let t = call(&mut c, "vim.text", json!({"doc": d}));
    assert_eq!(t["lines"], json!(["Alpha beta", "\u{1F600} gamma", "delta"]));
    assert_eq!(t["head"], json!([2, 5]), "the caret is after the typed text");
    assert_eq!(t["anchor"], t["head"]);
    assert_eq!((t["atStart"].as_bool(), t["atEnd"].as_bool()), (Some(true), Some(true)));
    // A selection on the emoji line: columns count the surrogate pair as two.
    call(&mut c, "vim.edit", json!({"doc": d, "base": t["base"], "steps": [{"select": {"anchor": [1, 0], "head": [1, 3]}}]}));
    let t = call(&mut c, "vim.text", json!({"doc": d}));
    assert_eq!((t["anchor"].clone(), t["head"].clone()), (json!([1, 0]), json!([1, 3])));
    // A narrow window says it doesn't reach the story's ends.
    let t = call(&mut c, "vim.text", json!({"doc": d, "radius": 0}));
    assert_eq!((t["lines"].as_array().unwrap().len(), t["atStart"].as_bool(), t["base"]["first"].as_u64()), (1, Some(false), Some(1)));
}

#[test]
fn a_command_is_one_undo_step_and_reports_what_it_cut() {
    let mut c = core();
    let d = doc_with(&mut c, &["one two three", "four"]);
    let base = call(&mut c, "vim.text", json!({"doc": d}))["base"].clone();
    // `dw`: select the word, cut it, the caret where it was.
    let r = call(
        &mut c,
        "vim.edit",
        json!({"doc": d, "base": base, "steps": [{"select": {"anchor": [0, 0], "head": [0, 4]}}, {"id": "edit.cut"}, {"select": {"anchor": [0, 0], "head": [0, 0]}}]}),
    );
    assert_eq!(r["clipboard"]["text"], "one ");
    assert_eq!(r["patch"]["dirty"], true);
    assert_eq!(lines(&mut c, d), ["two three", "four"]);
    // `o` and typed text in one step: a new paragraph below and its text.
    call(
        &mut c,
        "vim.edit",
        json!({"doc": d, "base": base, "steps": [{"select": {"anchor": [0, 9], "head": [0, 9]}}, {"id": "text.newParagraph"}, {"id": "text.insert", "params": {"text": "new"}}]}),
    );
    assert_eq!(lines(&mut c, d), ["two three", "new", "four"]);
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert_eq!(lines(&mut c, d), ["two three", "four"], "the open line and its text undo together");
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert_eq!(lines(&mut c, d), ["one two three", "four"], "the cut is its own step");
    // A yank changes nothing and is no undo step: undo goes on to the typing before it.
    let r = call(
        &mut c,
        "vim.edit",
        json!({"doc": d, "base": base, "steps": [{"select": {"anchor": [1, 0], "head": [1, 4]}}, {"id": "edit.copy"}, {"select": {"anchor": [1, 0], "head": [1, 0]}}]}),
    );
    assert_eq!(r["clipboard"]["text"], "four");
    let t = call(&mut c, "vim.text", json!({"doc": d}));
    assert_eq!(t["head"], json!([1, 0]));
}

#[test]
fn whole_lines_go_and_a_failing_step_changes_nothing() {
    let mut c = core();
    // Capitalised: Word's AutoCorrect would capitalise "a" once the caret leaves it.
    let d = doc_with(&mut c, &["Ab", "Bc", "Cd"]);
    let base = call(&mut c, "vim.text", json!({"doc": d}))["base"].clone();
    // `dd` on "b": from its start to the next line's start.
    call(&mut c, "vim.edit", json!({"doc": d, "base": base, "steps": [{"select": {"anchor": [1, 0], "head": [2, 0]}}, {"id": "edit.cut"}]}));
    assert_eq!(lines(&mut c, d), ["Ab", "Cd"]);
    let before = lines(&mut c, d);
    let r = c.dispatch_safe(
        "vim.edit",
        &json!({"doc": d, "base": base, "steps": [{"select": {"anchor": [0, 0], "head": [0, 1]}}, {"id": "edit.cut"}, {"id": "no.such"}]}),
        &[],
    );
    assert!(r.is_err());
    assert_eq!(lines(&mut c, d), before, "nothing of a failed command stays");
}
