use key_actions::{ErrorCode, desktop_catalogue, desktop_routes, prepare, reviews::action_name};
use serde_json::{Value, json};

fn reviews() -> Vec<key_actions::Spec> {
    desktop_catalogue()
        .actions
        .into_iter()
        .filter(|spec| spec.name.starts_with("library.review."))
        .collect()
}

#[test]
fn review_actions_are_named_after_their_host_commands() {
    assert_eq!(
        action_name("review_fulltext_to_library"),
        "library.review.fulltextToLibrary"
    );
    assert_eq!(action_name("review_get"), "library.review.get");
    let routes = desktop_routes();
    let specs = reviews();
    assert_eq!(specs.len(), 145);
    for spec in &specs {
        let command = routes[&spec.name];
        assert_eq!(action_name(command), spec.name);
        assert!(command.starts_with("review_"), "{command}");
        assert_eq!(spec.params["additionalProperties"], false);
    }
    // Main asks the AI service between two host calls; the bytes are a binary reply.
    for kept in [
        "review_ai_suggest",
        "review_ai_extract",
        "review_fulltext_bytes",
    ] {
        assert!(!routes.contains_key(&action_name(kept)), "{kept}");
    }
    // Only the workspace-wide calls work without naming a review.
    let unscoped: Vec<&str> = specs
        .iter()
        .filter(|spec| {
            !spec.params["required"]
                .as_array()
                .unwrap()
                .contains(&json!("reviewId"))
        })
        .map(|spec| spec.name.as_str())
        .collect();
    assert_eq!(
        unscoped,
        [
            "library.review.list",
            "library.review.create",
            "library.review.importReview",
            "library.review.lookup",
            "library.review.linksForSource",
            "library.review.linkSuggestionsForSource"
        ]
    );
}

#[test]
fn review_actions_pass_exact_json_through_including_null_and_omission() {
    for (name, command, args) in [
        ("library.review.list", "review_list", json!({})),
        (
            "library.review.create",
            "review_create",
            json!({"name":"Sleep","ownerName":"Ada"}),
        ),
        (
            "library.review.create",
            "review_create",
            json!({"name":"Sleep","ownerName":"Ada","template":null}),
        ),
        (
            "library.review.stamp",
            "review_stamp",
            json!({"reviewId":"r"}),
        ),
        (
            "library.review.decide",
            "review_decide",
            json!({"reviewId":"r","recordIds":["a","b"],"stage":"ta","value":"include","reasons":[],"other":"","note":"","evidence":[{"quote":"x"}],"actor":"u"}),
        ),
        (
            "library.review.note",
            "review_note",
            json!({"reviewId":"r","recordId":"a","text":"t","actor":"u"}),
        ),
        (
            "library.review.note",
            "review_note",
            json!({"reviewId":"r","recordId":"a","text":"t","noteId":null,"actor":"u"}),
        ),
        (
            "library.review.studyLink",
            "review_study_link",
            json!({"reviewId":"r","recordId":"a","studyOf":null,"actor":"u"}),
        ),
        (
            "library.review.extract",
            "review_extract",
            json!({"reviewId":"r","recordId":"a","formId":"f","fieldId":"x","value":{"n":3},"page":null,"final":true,"actor":"u"}),
        ),
        (
            "library.review.importLibrary",
            "review_import_library",
            json!({"reviewId":"r","query":{"text":"sleep"},"batch":{},"actor":"u"}),
        ),
        (
            "library.review.linkChanges",
            "review_link_changes",
            json!({"reviewId":"r","since":0}),
        ),
        (
            "library.review.robAnswer",
            "review_rob_answer",
            json!({"reviewId":"r","studyId":"s","result":"o","domain":"d1","question":null,"value":"low","actor":"u","reason":"ok"}),
        ),
        (
            "library.review.linksForSource",
            "review_links_for_source",
            json!({"sourceId":"s"}),
        ),
    ] {
        let mut params = args.clone();
        params["workspaceId"] = json!("one");
        let call = prepare(name, params).unwrap();
        assert_eq!(
            (call.workspace_id.as_str(), call.command, &call.args),
            ("one", command, &args),
            "{name}"
        );
    }
}

#[test]
fn review_actions_reject_open_envelopes_wrong_types_and_missing_reviews() {
    for (name, params) in [
        ("library.review.get", json!({"viewer":"u"})),
        (
            "library.review.get",
            json!({"reviewId":"r","viewer":"u","extra":1}),
        ),
        (
            "library.review.decide",
            json!({"reviewId":"r","recordIds":"a","stage":"ta","value":"include","reasons":[],"other":"","note":"","evidence":[],"actor":"u"}),
        ),
        (
            "library.review.archive",
            json!({"reviewId":"r","archived":"yes","actor":"u"}),
        ),
        (
            "library.review.pairs",
            json!({"reviewId":"r","offset":"0","limit":50}),
        ),
        ("library.review.list", json!({"reviewId":"r"})),
        ("library.review.rename", json!({"reviewId":"r","name":"x"})),
    ] {
        let mut params = params;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare(name, params).unwrap_err().code,
            ErrorCode::InvalidParams,
            "{name}"
        );
    }
    assert_eq!(
        prepare("library.review.list", json!({"workspaceId":"all"}))
            .unwrap_err()
            .code,
        ErrorCode::InvalidParams
    );
    assert_eq!(
        prepare("library.review.aiSuggest", json!({"workspaceId":"one"}))
            .unwrap_err()
            .code,
        ErrorCode::UnknownAction
    );
}

#[test]
fn every_review_schema_example_prepares_its_own_command() {
    fn example(schema: &Value) -> Value {
        match schema["type"]
            .as_str()
            .or_else(|| schema["type"].as_array().and_then(|a| a[0].as_str()))
        {
            Some("string") => json!("x"),
            Some("boolean") => json!(false),
            Some("number") => json!(1),
            Some("array") => json!([]),
            Some("object") => json!({}),
            _ => json!({"any":true}),
        }
    }
    let routes = desktop_routes();
    for spec in reviews() {
        let mut params = json!({});
        for key in spec.params["required"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
        {
            params[key] = if key == "workspaceId" {
                json!("one")
            } else {
                example(&spec.params["properties"][key])
            };
        }
        let call = prepare(&spec.name, params).unwrap_or_else(|e| panic!("{}: {e:?}", spec.name));
        assert_eq!(call.command, routes[&spec.name]);
    }
}
