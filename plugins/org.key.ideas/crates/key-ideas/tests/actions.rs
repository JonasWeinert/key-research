//! org.key.ideas: promoting highlights makes an idea note quoting them, linked to each highlight;
//! attaching adds each highlight once; the list and the reader's promoted marks read the links.
use key_plugin::{Host, Plugins, Store};
use serde_json::{Value, json};

fn setup() -> (tempfile::TempDir, Store, Plugins) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_ideas::plugin()], Host::new(store.clone()));
    (dir, store, plugins)
}

fn run(plugins: &Plugins, action: &str, mut params: Value) -> Result<Value, String> {
    params["workspaceId"] = json!("w1");
    let prepared = plugins
        .prepare(action, params)
        .unwrap()
        .map_err(|e| format!("{e:?}"))?;
    plugins.dispatch(prepared.command, &prepared.args).unwrap()
}

#[test]
fn promote_attach_list_and_promoted_marks() {
    let (_dir, store, plugins) = setup();
    let source = |title: &str| {
        store
            .insert_source(
                serde_json::from_value(json!({"kind": "reference", "title": title})).unwrap(),
            )
            .unwrap()
            .id
    };
    let (a, b) = (source("Sleep and memory"), source("Mood"));
    let text = |id: &str, words: &str, page: i64| json!({"id": id, "color": "blue", "text": words, "anchor": {"kind": "pdf-text", "pages": [{"page": page, "bounds": []}]}});
    store
        .apply_annotations(
            &a,
            &[
                text("h1", "Sleep helps \"memory\" consolidate.", 2),
                text("h2", "Naps help too.", 4),
            ],
            &[],
        )
        .unwrap();
    store
        .apply_annotations(&b, &[text("h3", "Mood follows sleep.", 0)], &[])
        .unwrap();

    let idea = run(&plugins, "ideas.promote", json!({"annotationIds": ["h1"]})).unwrap();
    assert_eq!(idea["added"], 1);
    assert_eq!(idea["title"], "Sleep helps \"memory\" consolidate.");
    let id = idea["id"].as_str().unwrap().to_string();
    let note = store.note(&id).unwrap().unwrap();
    assert!(note.body.contains(r#"highlight="h1""#), "{}", note.body);
    assert!(note.body.contains(r#"page="2""#), "{}", note.body);

    let attached = run(
        &plugins,
        "ideas.attach",
        json!({"ideaId": id, "annotationIds": ["h1", "h3"]}),
    )
    .unwrap();
    assert_eq!(attached["added"], 1, "h1 is quoted already");
    assert_eq!(
        run(
            &plugins,
            "ideas.attach",
            json!({"ideaId": id, "annotationIds": ["h3"]})
        )
        .unwrap()["added"],
        0
    );

    let list = run(&plugins, "ideas.list", json!({})).unwrap();
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(
        (list[0]["highlights"].as_u64(), list[0]["sources"].as_u64()),
        (Some(2), Some(2))
    );

    let marks = run(&plugins, "ideas.promoted", json!({"sourceId": a})).unwrap();
    assert_eq!(
        marks,
        json!([{"highlightId": "h1", "ideaId": id, "ideaTitle": "Sleep helps \"memory\" consolidate."}])
    );

    // A plain note quoting a highlight is not an idea.
    store
        .save_note(
            None,
            None,
            "Plain",
            "```quote source=\"x\" highlight=\"h2\"\nNaps\n```",
            None,
        )
        .unwrap();
    assert_eq!(
        run(&plugins, "ideas.list", json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn promote_refuses_nothing_and_unknown_params() {
    let (_dir, _store, plugins) = setup();
    assert!(run(&plugins, "ideas.promote", json!({"annotationIds": []})).is_err());
    assert!(
        run(
            &plugins,
            "ideas.promote",
            json!({"annotationIds": ["gone"]})
        )
        .is_err()
    );
    let mut params = json!({"annotationIds": ["a"], "extra": 1});
    params["workspaceId"] = json!("w1");
    assert!(plugins.prepare("ideas.promote", params).unwrap().is_err());
}
