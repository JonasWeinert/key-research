//! Golden tests: `--help` text and the stable `--json` shapes. After a deliberate change, run
//! `UPDATE_GOLDEN=1 cargo test --test golden` and review the diff in tests/golden/.

use key_cli::api::Spec;
use key_cli::commands::{db, generic, library, watch};
use key_cli::error::{Class, CliError, from_api};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::process::Command;

fn golden(name: &str, actual: &str) {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/golden")
        .join(name);
    if std::env::var_os("UPDATE_GOLDEN").is_some() {
        std::fs::write(&path, actual).unwrap();
        return;
    }
    let expected = std::fs::read_to_string(&path)
        .unwrap_or_else(|_| panic!("{} is missing; run with UPDATE_GOLDEN=1", path.display()));
    assert_eq!(
        actual, expected,
        "{name} changed; run with UPDATE_GOLDEN=1 if that's intended"
    );
}

fn help(args: &[&str]) -> String {
    let output = Command::new(env!("CARGO_BIN_EXE_key"))
        .args(args)
        .env("NO_COLOR", "1")
        .env_remove("COLUMNS")
        .output()
        .unwrap();
    assert!(output.status.success(), "{args:?} failed");
    String::from_utf8(output.stdout).unwrap()
}

#[test]
fn help_texts() {
    let commands: &[&[&str]] = &[
        &["--help"],
        &["login", "--help"],
        &["status", "--help"],
        &["search", "--help"],
        &["add", "--help"],
        &["open", "--help"],
        &["cite", "--help"],
        &["bib", "export", "--help"],
        &["collections", "--help"],
        &["tags", "--help"],
        &["notes", "--help"],
        &["db", "--help"],
        &["db", "query", "--help"],
        &["watch", "--help"],
        &["actions", "--help"],
        &["describe", "--help"],
        &["run", "--help"],
        &["completion", "--help"],
        &["mcp", "--help"],
    ];
    for args in commands {
        let name = args
            .iter()
            .filter(|a| !a.starts_with('-'))
            .cloned()
            .collect::<Vec<_>>()
            .join("-");
        golden(
            &format!("help-{}.txt", if name.is_empty() { "key" } else { &name }),
            &help(args),
        );
    }
}

#[test]
fn usage_errors_exit_2_and_have_a_json_shape() {
    let output = Command::new(env!("CARGO_BIN_EXE_key"))
        .args(["search", "--json"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    let value: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(value["error"]["class"], "usage");
    assert_eq!(value["error"]["exitCode"], 2);
    let output = Command::new(env!("CARGO_BIN_EXE_key"))
        .args(["frobnicate"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    assert_eq!(
        Command::new(env!("CARGO_BIN_EXE_key"))
            .arg("--version")
            .output()
            .unwrap()
            .status
            .code(),
        Some(0)
    );
}

fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap() + "\n"
}

fn spec() -> Spec {
    Spec::from_json(&json!({
        "name": "library.source.get", "title": "Get source", "description": "Read a source by id, following merge aliases; null when absent.",
        "target": "desktop", "mutates": false, "kinds": ["library"],
        "params": {"type": "object", "additionalProperties": false, "required": ["workspaceId", "id"],
            "properties": {"workspaceId": {"type": "string", "pattern": "\\S"}, "id": {"type": "string"}}},
        "result": {"type": ["object", "null"], "required": ["id", "kind"], "properties": {"id": {"type": "string"}, "kind": {"type": "string"}}}
    }))
    .unwrap()
}

#[test]
fn json_shapes() {
    let source = json!({"id": "s1", "kind": "reference", "itemType": "article", "title": "Sleep and memory consolidation", "year": 2017, "containerTitle": "Nature", "doi": "10.1000/s1",
        "creators": [{"family": "Walker", "given": "M."}, {"family": "Stickgold", "given": "R."}]});
    let search = json!({"hits": [{"sourceId": "s1", "title": "Sleep and memory consolidation", "score": 0.9, "source": source, "passages": [{"snippet": "during [[sleep]]", "page": 3}]}]});
    golden(
        "json-search.json",
        &pretty(&library::search_json("sleep", &search)),
    );
    golden(
        "json-describe.json",
        &pretty(&generic::describe_json(&spec())),
    );
    golden(
        "json-actions.json",
        &pretty(&generic::actions_json(&[&spec()])),
    );
    golden(
        "json-tags.json",
        &pretty(&library::tags_json(
            &json!({"tags": [{"name": "sleep", "count": 2}, {"name": "rem", "count": 1}], "tree": {"rem": {"parent": "sleep"}}}),
        )),
    );
    let columns = db::columns(
        &json!({"columns": [{"id": "title", "name": "Title", "type": "title"}, {"id": "c1", "name": "Pages", "type": "number"}]}),
    );
    golden(
        "json-db-query.json",
        &pretty(&db::rows_json(
            &columns,
            &json!({"total": 1, "rows": [{"id": "r1", "cells": {"title": "Walker 2017", "c1": 12}}]}),
        )),
    );
    let event = watch::Event {
        id: Some("7".into()),
        event: "change".into(),
        data: "{\"workspaceId\":\"w1\",\"name\":\"library.sources\"}".into(),
    };
    golden("json-watch.json", &pretty(&watch::event_json(&event)));
    let errors: Vec<Value> = vec![
        CliError::new(Class::NotRunning, "not_running", "Key isn't running")
            .hint("Open Key, or run the command again with --launch.")
            .to_json(),
        CliError::new(
            Class::Unauthorized,
            "no_token",
            "This command line isn't paired with Key yet",
        )
        .to_json(),
        from_api(403, "scope_denied", "This API client is read-only").to_json(),
        from_api(400, "invalid_params", "Unknown field extra").to_json(),
        from_api(404, "unknown_action", "No such action").to_json(),
        from_api(409, "target_unavailable", "The specified window is closed").to_json(),
    ];
    golden("json-errors.json", &pretty(&Value::Array(errors)));
}

#[test]
fn human_describe_text() {
    let text = generic::describe_text(
        &key_cli::output::Output::plain(key_cli::output::Mode::Human),
        &spec(),
    );
    golden("describe-library.source.get.txt", &text);
}
