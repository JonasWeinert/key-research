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

#[test]
fn a_change_and_what_is_typed_after_it_are_one_undo_step() {
    let mut c = core();
    let d = doc_with(&mut c, &["One two", "Three"]);
    let base = call(&mut c, "vim.text", json!({"doc": d}))["base"].clone();
    // `cw` on "One", then "Uno", Enter and "X" typed in insert mode, then Escape (the next Vim command).
    let cw = json!({"doc": d, "base": base, "insert": true, "steps": [{"select": {"anchor": [0, 0], "head": [0, 3]}}, {"id": "edit.cut"}, {"select": {"anchor": [0, 0], "head": [0, 0]}}]});
    call(&mut c, "vim.edit", cw);
    call(&mut c, "input.text", json!({"doc": d, "text": "Uno"}));
    call(&mut c, "input.key", json!({"doc": d, "key": "Enter", "code": "Enter"}));
    call(&mut c, "input.text", json!({"doc": d, "text": "X"}));
    assert_eq!(lines(&mut c, d), ["Uno", "X two", "Three"]);
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert_eq!(lines(&mut c, d), ["One two", "Three"], "one undo takes back the change and its typing");
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.redo"}));
    assert_eq!(lines(&mut c, d), ["Uno", "X two", "Three"]);
    // A caret key ends the insert: typing after it is a step of its own.
    let base = call(&mut c, "vim.text", json!({"doc": d}))["base"].clone();
    call(
        &mut c,
        "vim.edit",
        json!({"doc": d, "base": base, "insert": true, "steps": [{"select": {"anchor": [2, 0], "head": [2, 5]}}, {"id": "edit.cut"}, {"select": {"anchor": [2, 0], "head": [2, 0]}}]}),
    );
    call(&mut c, "input.text", json!({"doc": d, "text": "Four"}));
    call(&mut c, "input.key", json!({"doc": d, "key": "ArrowLeft", "code": "ArrowLeft"}));
    call(&mut c, "input.text", json!({"doc": d, "text": "Z"}));
    assert_eq!(lines(&mut c, d)[2], "FouZr");
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert_eq!(lines(&mut c, d)[2], "Four");
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert_eq!(lines(&mut c, d)[2], "Three");
    // A change that stays in normal mode (`dw`) is its own step: typing after it is not joined.
    let base = call(&mut c, "vim.text", json!({"doc": d}))["base"].clone();
    call(&mut c, "vim.edit", json!({"doc": d, "base": base, "steps": [{"select": {"anchor": [0, 0], "head": [0, 3]}}, {"id": "edit.cut"}]}));
    call(&mut c, "input.text", json!({"doc": d, "text": "Q"}));
    assert_eq!(lines(&mut c, d)[0], "Q");
    call(&mut c, "cmd.run", json!({"doc": d, "id": "edit.undo"}));
    assert_eq!(lines(&mut c, d)[0], "", "the typing undid alone");
}

#[test]
fn j_and_k_go_by_drawn_line_and_keep_their_column() {
    let mut c = core();
    let long = "Lorem ipsum dolor sit amet consectetur adipiscing elit ".repeat(8);
    let d = doc_with(&mut c, &[long.trim_end(), "End"]);
    let base = call(&mut c, "vim.text", json!({"doc": d}))["base"].clone();
    call(&mut c, "vim.edit", json!({"doc": d, "base": base, "steps": [{"select": {"anchor": [0, 4], "head": [0, 4]}}]}));
    let t = call(&mut c, "vim.text", json!({"doc": d, "display": 1}));
    let down = t["display"]["down"].as_array().unwrap().clone();
    assert_eq!(down[0], json!(0), "the next drawn line of the same paragraph");
    assert!(down[1].as_u64().unwrap() > 40, "{down:?}");
    assert_eq!(t["display"]["up"], json!([0, 4]), "nothing above the first line: it stays");
    let goal = t["display"]["goal"].as_f64().unwrap();
    // Twenty lines down reaches the next paragraph, and no further.
    let t = call(&mut c, "vim.text", json!({"doc": d, "display": 20, "goal": goal}));
    assert_eq!(t["display"]["down"][0], json!(1));
    // Without `display` there is nothing about drawn lines.
    assert!(call(&mut c, "vim.text", json!({"doc": d}))["display"].is_null());
}

#[test]
fn the_window_reaches_well_past_five_thousand_paragraphs() {
    let mut c = core();
    // Typed in batches (`text.insert` takes at most 10,000 paragraphs a call).
    let paras: Vec<String> = (0..20_000).map(|i| format!("P{i}")).collect();
    let refs: Vec<&str> = paras.iter().map(String::as_str).collect();
    let d = doc_with(&mut c, &refs[..9_999]);
    let rest = format!("\n{}", refs[9_999..19_998].join("\n"));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "text.insert", "params": {"text": rest, "paragraphs": true}}));
    let rest = format!("\n{}", refs[19_998..].join("\n"));
    call(&mut c, "cmd.run", json!({"doc": d, "id": "text.insert", "params": {"text": rest, "paragraphs": true}}));
    // `gg` from the end: the renderer asks for the whole story (office.ts `MAX_RADIUS`).
    let started = std::time::Instant::now();
    let t = call(&mut c, "vim.text", json!({"doc": d, "radius": 1_000_000}));
    let took = started.elapsed();
    eprintln!("vim.text over 20,000 paragraphs: {took:?}");
    assert_eq!(t["lines"].as_array().unwrap().len(), 20_000);
    assert_eq!((t["atStart"].as_bool(), t["atEnd"].as_bool()), (Some(true), Some(true)));
    assert_eq!(t["head"], json!([19_999, 6]));
    assert!(took < std::time::Duration::from_secs(5), "{took:?}");
    call(&mut c, "vim.edit", json!({"doc": d, "base": t["base"], "steps": [{"select": {"anchor": [0, 0], "head": [0, 0]}}]}));
    assert_eq!(call(&mut c, "vim.text", json!({"doc": d, "radius": 0}))["lines"], json!(["P0"]));
    // The default window is still a few hundred either side.
    assert_eq!(call(&mut c, "vim.text", json!({"doc": d}))["lines"].as_array().unwrap().len(), 401);
}

#[test]
fn the_caret_says_how_wide_the_character_after_it_is() {
    let mut c = core();
    let d = doc_with(&mut c, &["Wide"]);
    let base = call(&mut c, "vim.text", json!({"doc": d}))["base"].clone();
    let r = call(&mut c, "vim.edit", json!({"doc": d, "base": base, "steps": [{"select": {"anchor": [0, 0], "head": [0, 0]}}]}));
    let next = r["patch"]["selection"]["caret"]["next"].as_f64().expect("a width under the caret");
    assert!(next > 3.0 && next < 30.0, "{next}");
    let r = call(&mut c, "vim.edit", json!({"doc": d, "base": base, "steps": [{"select": {"anchor": [0, 4], "head": [0, 4]}}]}));
    assert!(r["patch"]["selection"]["caret"]["next"].is_null(), "nothing after the line's end");
}
