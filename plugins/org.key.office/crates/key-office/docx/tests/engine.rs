//! Key's choice of spell checker in the DOCX back-end (`src/spell.rs`, the kit's `proof::Engine`):
//! with the browser's, English is spelled by the answers Key's app gives (`proof.wanted`,
//! `proof.verdicts`), not craft-proof's dictionary, and a word is marked once its answer came;
//! with the system's, English is spelled by macOS. Its own binary: the engine is process-wide.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::sync::Arc;
use std::time::{Duration, Instant};

use key_office_docx::host::Core;
use key_office_docx::ipc::Memory;
use key_office_docx::render::Snapshots;
use key_office_kit::proof::{self, Engine};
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

fn run(c: &mut Core, doc: u64, id: &str, params: Value) -> Value {
    call(c, "cmd.run", json!({"doc": doc, "id": id, "params": params}))["value"].clone()
}

/// The words the layout underlines as misspelled.
fn squiggled(c: &mut Core, d: u64) -> Vec<String> {
    let e = c.docs.get_mut(&d).unwrap();
    let l = e.s.layout();
    let mut out = Vec::new();
    for page in &l.pages {
        for it in &page.items {
            if let wordcraft_layout::Placed::Lines { para, path, story, .. } = it {
                let text = e.s.doc.para(*story, path).map(|p| p.text.clone()).unwrap_or_default();
                for &(a, b, grammar) in &para.issues {
                    if !grammar {
                        out.push(text.get(a..b).unwrap_or("").to_string());
                    }
                }
            }
        }
    }
    out.sort();
    out.dedup();
    out
}

fn until(what: &str, mut f: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(30);
    while !f() {
        assert!(Instant::now() < end, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn the_chosen_engine_spells_english_in_documents() {
    key_office_docx::spell::install();
    proof::set_spelling(Some(Engine::Browser), Some(true), Some(true));
    let mut c = core();
    let d = call(&mut c, "doc.new", json!({}))["doc"].as_u64().unwrap();
    call(&mut c, "input.text", json!({"doc": d, "text": "We recieve the results and a zorblaxx tomorrow. "}));
    run(&mut c, d, "review.language", json!({"lang": "en-US", "scope": "document"}));
    // craft-proof would mark "recieve" at once; with the browser's checker nothing is marked
    // before Key's app answered, and the words are wanted.
    assert!(squiggled(&mut c, d).is_empty());
    let wanted = proof::router_command("proof.wanted", &json!({})).unwrap().unwrap();
    let words: Vec<String> = wanted["words"].as_array().unwrap().iter().filter_map(|w| w.as_str().map(str::to_string)).collect();
    assert!(words.contains(&"recieve".to_string()) && words.contains(&"zorblaxx".to_string()), "{words:?}");
    // The browser takes "recieve" as right (it doesn't, but this one here does) and "zorblaxx" as wrong.
    let verdicts: Vec<Value> = words.iter().map(|w| json!({"word": w, "misspelled": w == "zorblaxx", "suggestions": ["zorblax"]})).collect();
    proof::router_command("proof.verdicts", &json!({"words": verdicts})).unwrap().unwrap();
    until("the marks", || {
        c.idle();
        squiggled(&mut c, d) == ["zorblaxx"]
    });
    // The commands and the suggestions are the browser's too; grammar is off with it.
    let issues = run(&mut c, d, "review.issues", json!({}));
    let issue = issues.as_array().unwrap().iter().find(|i| i["text"] == "zorblaxx").expect("listed").clone();
    let s = run(&mut c, d, "review.suggestions", json!({"pos": issue["start"]}));
    assert_eq!(s["suggestions"], json!(["zorblax"]));
    assert_eq!(c.docs.get(&d).unwrap().proof_options, (true, false));

    // macOS's checker, when it spells English here: "recieve" is marked again, by macOS.
    if !proof::system::system().is_some_and(|s| s.spells(proof::ProofLang::En)) {
        eprintln!("skipped the system half: no system spell checker for English here");
        return;
    }
    assert!(proof::set_spelling(Some(Engine::System), None, None));
    until("macOS's marks", || {
        c.idle();
        let marks = squiggled(&mut c, d);
        marks.contains(&"recieve".to_string()) && marks.contains(&"zorblaxx".to_string())
    });
    assert_eq!(c.docs.get(&d).unwrap().proof_options, (true, true), "grammar follows Key's option again");
    proof::set_spelling(Some(Engine::Builtin), None, None);
}
