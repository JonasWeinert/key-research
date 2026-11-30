// The review's typed actions: the manifest's specs (contributes.actions) and the host command
// each runs (key_plugin::register! in src/lib.rs), checked as the desktop host checks them.
use key_plugin::{PrepareError, Prepared};
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// The desktop host's review actions (the manifest's, less the ones main runs).
fn reviews() -> Vec<Value> {
    key_review::plugin().specs()
}

fn prepare(name: &str, params: Value) -> Option<Result<Prepared, PrepareError>> {
    key_plugin::prepare(&[key_review::plugin()], name, params)
}

fn routes() -> BTreeMap<&'static str, &'static str> {
    key_review::plugin().actions.iter().copied().collect()
}

/// `review_fulltext_to_library` → `library.review.fulltextToLibrary`.
fn action_name(command: &str) -> String {
    let mut out = String::from("library.review.");
    let mut upper = false;
    for c in command.strip_prefix("review_").unwrap_or(command).chars() {
        if c == '_' {
            upper = true;
        } else if upper {
            out.extend(c.to_uppercase());
            upper = false;
        } else {
            out.push(c);
        }
    }
    out
}

#[test]
fn review_actions_are_named_after_their_host_commands() {
    assert_eq!(action_name("review_fulltext_to_library"), "library.review.fulltextToLibrary");
    assert_eq!(action_name("review_get"), "library.review.get");
    let routes = routes();
    let specs = reviews();
    assert_eq!(specs.len(), 145);
    assert_eq!(routes.len(), 145);
    for spec in &specs {
        let name = spec["name"].as_str().unwrap();
        let command = routes[name];
        assert_eq!(action_name(command), name);
        assert!(command.starts_with("review_"), "{command}");
        assert_eq!(spec["params"]["additionalProperties"], false);
        assert_eq!(spec["target"], "desktop");
    }
    // Main's part runs these: it asks the AI service between two host calls, and reads the
    // file a full text is.
    let manifest: Value = serde_json::from_str(key_review::plugin().manifest).unwrap();
    let main: Vec<&str> = manifest["contributes"]["actions"].as_array().unwrap().iter().filter(|a| a["target"] == "main").map(|a| a["name"].as_str().unwrap()).collect();
    assert_eq!(main, ["library.review.aiSuggest", "library.review.aiExtract", "library.review.fulltextBytes"]);
    for kept in ["review_ai_suggest", "review_ai_extract", "review_fulltext_bytes"] {
        assert!(!routes.contains_key(action_name(kept).as_str()), "{kept}");
    }
    // Only the workspace-wide calls work without naming a review.
    let unscoped: Vec<&str> = specs
        .iter()
        .filter(|spec| !spec["params"]["required"].as_array().unwrap().contains(&json!("reviewId")))
        .map(|spec| spec["name"].as_str().unwrap())
        .collect();
    assert_eq!(unscoped, ["library.review.list", "library.review.create", "library.review.importReview", "library.review.lookup", "library.review.linksForSource", "library.review.linkSuggestionsForSource"]);
}

#[test]
fn review_actions_pass_exact_json_through_including_null_and_omission() {
    for (name, command, args) in [
        ("library.review.list", "review_list", json!({})),
        ("library.review.create", "review_create", json!({"name":"Sleep","ownerName":"Ada"})),
        ("library.review.create", "review_create", json!({"name":"Sleep","ownerName":"Ada","template":null})),
        ("library.review.stamp", "review_stamp", json!({"reviewId":"r"})),
        ("library.review.decide", "review_decide", json!({"reviewId":"r","recordIds":["a","b"],"stage":"ta","value":"include","reasons":[],"other":"","note":"","evidence":[{"quote":"x"}],"actor":"u"})),
        ("library.review.note", "review_note", json!({"reviewId":"r","recordId":"a","text":"t","actor":"u"})),
        ("library.review.note", "review_note", json!({"reviewId":"r","recordId":"a","text":"t","noteId":null,"actor":"u"})),
        ("library.review.studyLink", "review_study_link", json!({"reviewId":"r","recordId":"a","studyOf":null,"actor":"u"})),
        ("library.review.extract", "review_extract", json!({"reviewId":"r","recordId":"a","formId":"f","fieldId":"x","value":{"n":3},"page":null,"final":true,"actor":"u"})),
        ("library.review.importLibrary", "review_import_library", json!({"reviewId":"r","query":{"text":"sleep"},"batch":{},"actor":"u"})),
        ("library.review.linkChanges", "review_link_changes", json!({"reviewId":"r","since":0})),
        ("library.review.robAnswer", "review_rob_answer", json!({"reviewId":"r","studyId":"s","result":"o","domain":"d1","question":null,"value":"low","actor":"u","reason":"ok"})),
        ("library.review.linksForSource", "review_links_for_source", json!({"sourceId":"s"})),
    ] {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(name, params).unwrap().unwrap();
        assert_eq!((call.workspace_id.as_str(), call.command, &call.args), ("one", command, &args), "{name}");
    }
}

#[test]
fn review_actions_reject_open_envelopes_wrong_types_and_missing_reviews() {
    for (name, params) in [
        ("library.review.get", json!({"viewer":"u"})),
        ("library.review.get", json!({"reviewId":"r","viewer":"u","extra":1})),
        ("library.review.decide", json!({"reviewId":"r","recordIds":"a","stage":"ta","value":"include","reasons":[],"other":"","note":"","evidence":[],"actor":"u"})),
        ("library.review.archive", json!({"reviewId":"r","archived":"yes","actor":"u"})),
        ("library.review.pairs", json!({"reviewId":"r","offset":"0","limit":50})),
        ("library.review.list", json!({"reviewId":"r"})),
        ("library.review.rename", json!({"reviewId":"r","name":"x"})),
    ] {
        let mut params = params;
        params["workspaceId"] = json!("one");
        assert!(matches!(prepare(name, params), Some(Err(PrepareError::Invalid(_)))), "{name}");
    }
    assert!(matches!(prepare("library.review.list", json!({"workspaceId":"all"})), Some(Err(PrepareError::Invalid(_)))));
    // Main's actions are not the host's to prepare.
    assert!(prepare("library.review.aiSuggest", json!({"workspaceId":"one"})).is_none());
}

#[test]
fn every_review_schema_example_prepares_its_own_command() {
    fn example(schema: &Value) -> Value {
        match schema["type"].as_str().or_else(|| schema["type"].as_array().and_then(|a| a[0].as_str())) {
            Some("string") => json!("x"),
            Some("boolean") => json!(false),
            Some("number") => json!(1),
            Some("array") => json!([]),
            Some("object") => json!({}),
            _ => json!({"any":true}),
        }
    }
    let routes = routes();
    for spec in reviews() {
        let name = spec["name"].as_str().unwrap();
        let mut params = json!({});
        for key in spec["params"]["required"].as_array().unwrap().iter().filter_map(Value::as_str) {
            params[key] = if key == "workspaceId" { json!("one") } else { example(&spec["params"]["properties"][key]) };
        }
        let call = prepare(name, params).unwrap().unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_eq!(call.command, routes[name]);
    }
}
