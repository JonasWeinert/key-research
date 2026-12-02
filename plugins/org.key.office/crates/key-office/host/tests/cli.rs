//! The headless CLI: the catalogue, one action on a file written elsewhere, steps on a deck
//! saved in place, and how failures and wrong usage end.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::process::Command;

use serde_json::{Value, json};

const BIN: &str = env!("CARGO_BIN_EXE_key-office-host");
const DECK: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../pptx/tests/fixtures/basic.pptx");
const ZOTERO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../docx/tests/fixtures/citations/zotero-intext.docx");

fn tmp(name: &str) -> String {
    let dir = std::env::temp_dir().join(format!("key-office-cli-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(name).to_string_lossy().to_string()
}

/// Runs the binary: exit code, stdout as JSON (null when empty), stderr.
fn run(args: &[&str]) -> (i32, Value, String) {
    let out = Command::new(BIN).args(args).env_remove("KEY_DOCX_RECOVERY_DIR").output().unwrap();
    let stdout = String::from_utf8_lossy(&out.stdout);
    let v = if stdout.trim().is_empty() { Value::Null } else { serde_json::from_str(stdout.trim()).unwrap_or_else(|e| panic!("{e}: {stdout}")) };
    (out.status.code().unwrap_or(-1), v, String::from_utf8_lossy(&out.stderr).to_string())
}

#[test]
fn the_cli_lists_and_runs_actions_headless() {
    let (code, catalog, _) = run(&["actions"]);
    assert_eq!(code, 0);
    let names: Vec<&str> = catalog["actions"].as_array().unwrap().iter().map(|a| a["name"].as_str().unwrap()).collect();
    for n in ["document.open", "text.replaceAll", "slides.add", "citations.convert", "engine.command"] {
        assert!(names.contains(&n), "{n}");
    }
    assert!(catalog["actions"][0]["params"]["properties"].is_object());

    // One action on a file, written elsewhere; the original stays as it was.
    let out = tmp("replaced.docx");
    let (code, v, err) = run(&["run", "text.replaceAll", ZOTERO, "--json", r#"{"text": "the", "with": "THE"}"#, "--out", &out]);
    assert_eq!(code, 0, "{err}");
    assert!(v["result"]["replaced"].as_u64().unwrap() > 0, "{v}");
    assert_eq!(v["saved"], out.as_str());
    let (_, text, _) = run(&["run", "document.text", &out]);
    assert!(text["result"]["sections"].to_string().contains("THE"));
    assert!(text.get("unsaved").is_none() && text.get("saved").is_none(), "reading changes nothing: {text}");
    let (_, original, _) = run(&["run", "document.text", ZOTERO]);
    assert!(!original["result"]["sections"].to_string().contains("THE "));

    // Steps on a copy of a deck, saved in place.
    let deck = tmp("deck.pptx");
    std::fs::copy(DECK, &deck).unwrap();
    let steps = json!([
        {"action": "slides.add", "params": {"title": "Kilns", "notes": "Fired at night."}},
        {"action": "slides.delete", "params": {"slide": 0}},
    ]);
    let (code, v, err) = run(&["run", "--steps", &steps.to_string(), &deck, "--save"]);
    assert_eq!(code, 0, "{err}");
    assert_eq!(v["result"]["results"][1]["result"]["slides"], 3);
    let (_, outline, _) = run(&["run", "document.outline", &deck]);
    let titles: Vec<&str> = outline["result"]["items"].as_array().unwrap().iter().map(|i| i["text"].as_str().unwrap()).collect();
    assert_eq!(titles, ["Results", "Picture and table", "Kilns"]);

    // Changes without --save or --out are dropped, and said so.
    let (_, v, _) = run(&["run", "slides.delete", &deck, "--json", r#"{"slide": 0}"#]);
    assert_eq!(v["unsaved"], json!(true));

    // A new document, made and saved.
    let made = tmp("made.pptx");
    let (code, _, err) = run(&["run", "document.new", "--json", r#"{"kind": "pptx"}"#, "--out", &made]);
    assert_eq!(code, 0, "{err}");
    assert!(std::fs::metadata(&made).unwrap().len() > 1000);

    // Failures: the action's message and 1; wrong usage: 2.
    let (code, _, err) = run(&["run", "slides.add", ZOTERO]);
    assert_eq!(code, 1);
    assert!(err.contains("works on pptx documents"), "{err}");
    let (code, _, err) = run(&["run", "text.find", ZOTERO, "--json", "{"]);
    assert_eq!(code, 2);
    assert!(err.contains("--json"), "{err}");
}
