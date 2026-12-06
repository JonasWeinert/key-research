//! The library's typed actions (moved from key-actions' library.rs, mutations.rs and links.rs):
//! each prepares its host command with the arguments the command always took, checked against
//! the manifest, and runs it in the package.
use key_plugin::{Host, Plugins, Store};
use serde_json::{Value, json};

fn plugins() -> (tempfile::TempDir, Plugins) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, Plugins::new(vec![key_library_app::plugin()], Host::new(store)))
}

fn prepare(name: &str, params: Value) -> Result<(String, Value), String> {
    let (_dir, plugins) = plugins();
    match plugins.prepare(name, params) {
        Some(Ok(call)) => {
            assert_eq!(call.workspace_id, "one");
            Ok((call.command.to_string(), call.args))
        }
        Some(Err(e)) => Err(format!("{e:?}")),
        None => Err(format!("{name} is not the package's")),
    }
}
fn prepared(name: &str, args: Value) -> (String, Value) {
    let mut params = args.clone();
    params["workspaceId"] = json!("one");
    prepare(name, params).unwrap_or_else(|e| panic!("{name}: {e}"))
}
fn rejected(name: &str, args: Value) -> String {
    let mut params = args;
    params["workspaceId"] = json!("one");
    prepare(name, params).expect_err(name)
}

#[test]
fn library_actions_prepare_exact_existing_commands_and_arguments() {
    for (name, args, command) in [
        ("library.source.get", json!({"id":"merged-id"}), "store_source"),
        ("library.summary.get", json!({}), "store_summary"),
        ("library.itemType.list", json!({}), "store_item_types"),
        ("library.itemType.fields.set", json!({"itemType":"book","fields":["year"]}), "store_item_type_fields"),
        ("library.itemType.fields.set", json!({"itemType":"book","fields":null}), "store_item_type_fields"),
        ("library.source.selection", json!({"ids":["second","first","second"]}), "store_selection_overview"),
        ("library.source.selection", json!({"ids":[]}), "store_selection_overview"),
        ("library.source.trash", json!({"ids":["s"]}), "store_trash"),
        ("library.source.trash", json!({"ids":["s"],"trashed":false}), "store_trash"),
        ("library.source.delete", json!({"ids":[]}), "store_delete"),
        ("library.source.tag", json!({"ids":["s"],"add":[],"remove":["old"]}), "store_bulk_tag"),
        ("library.collection.list", json!({}), "store_collections"),
        ("library.collection.create", json!({"name":"A","parentId":"p"}), "store_collection_create"),
        // Missing leaves the parent alone; null moves the collection to the root.
        ("library.collection.update", json!({"id":"c"}), "store_collection_update"),
        ("library.collection.update", json!({"id":"c","parentId":null}), "store_collection_update"),
        ("library.collection.update", json!({"id":"c","parentId":"parent","name":""}), "store_collection_update"),
        ("library.collection.reorder", json!({"ids":["b","a"]}), "store_collection_reorder"),
        ("library.collection.delete", json!({"id":"c"}), "store_collection_delete"),
        ("library.collection.setMembership", json!({"collectionId":"c","ids":["s"],"present":false}), "store_membership"),
        ("link.highlightUses", json!({"sourceId":"s","highlightId":"h"}), "store_highlight_uses"),
    ] {
        assert_eq!(prepared(name, args.clone()), (command.to_string(), args), "{name}");
    }
}

#[test]
fn library_actions_reject_missing_wrong_extra_and_aggregate_inputs_before_dispatch() {
    for params in [
        json!({"id":"s"}),
        json!({"workspaceId":"all","id":"s"}),
        json!({"workspaceId":" ","id":"s"}),
        json!({"workspaceId":"one"}),
        json!({"workspaceId":"one","id":3}),
        json!({"workspaceId":"one","id":"s","current":true}),
        json!(null),
    ] {
        assert!(prepare("library.source.get", params.clone()).is_err(), "{params}");
    }
    for (name, args) in [
        ("library.source.trash", json!({"ids":["s"],"trashed":"false"})),
        ("library.source.tag", json!({"ids":["s"],"add":[3]})),
        ("library.collection.update", json!({"id":"c","parentId":3})),
        ("library.collection.create", json!({"name":"A","unknown":true})),
        ("library.collection.setMembership", json!({"ids":[]})),
        ("link.highlightUses", json!({"sourceId":"s"})),
        ("link.highlightUses", json!({"sourceId":"s","highlightId":"h","text":"quote"})),
    ] {
        rejected(name, args);
    }
    assert!(prepare("store_source", json!({"workspaceId":"one"})).is_err());
}

#[test]
fn library_specs_close_the_workspace_envelope_and_mark_what_destroys() {
    let specs = key_library_app::plugin().specs();
    assert_eq!(specs.len(), 100);
    for spec in &specs {
        assert_eq!(spec["params"]["additionalProperties"], false, "{}", spec["name"]);
        assert!(spec["params"]["required"].as_array().unwrap().contains(&json!("workspaceId")), "{}", spec["name"]);
        let destroys = [
            "library.source.delete",
            "library.collection.delete",
            "library.person.merge",
            "library.merge.apply",
            "library.merge.exact",
            "library.property.delete",
            "library.fileNames.renameApply",
        ]
        .contains(&spec["name"].as_str().unwrap());
        assert_eq!(spec["destructive"], destroys, "{}", spec["name"]);
    }
    for read in ["library.source.get", "library.summary.get", "library.source.selection", "library.collection.list", "link.highlightUses"] {
        assert_eq!(specs.iter().find(|s| s["name"] == read).unwrap()["mutates"], false, "{read}");
    }
}

#[test]
fn the_commands_run_in_the_package_as_they_did_in_the_host() {
    let (_dir, plugins) = plugins();
    let run = |command: &str, args: Value| plugins.dispatch(command, &args).expect(command).unwrap_or_else(|e| panic!("{command}: {e}"));
    let source = run("store_create", json!({"source":{"kind":"article","title":"A paper"}}));
    let id = source["id"].as_str().unwrap().to_string();
    assert_eq!(run("store_source", json!({"id": id}))["title"], "A paper");
    assert_eq!(run("store_summary", json!({}))["sources"], 1);
    let types = run("store_item_types", json!({}));
    assert_eq!((types["types"][0]["id"].as_str(), types["types"][0]["csl"].as_str()), (Some("article"), Some("article-journal")));
    let set = run("store_item_type_fields", json!({"itemType": "article", "fields": ["year", "originalTitle"]}));
    assert_eq!((set["fields"][0]["key"].as_str(), set["fields"][1]["key"].as_str()), (Some("year"), Some("originalTitle")));
    assert_eq!(run("store_item_types", json!({}))["types"][0]["ordered"], true);
    let edited = run("store_update", json!({"id": id, "patch": {"title": "A better paper"}, "byHand": true}));
    assert_eq!(edited["title"], "A better paper");
    let collection = run("store_collection_create", json!({"name": "Reading"}));
    let cid = collection["id"].as_str().unwrap().to_string();
    assert_eq!(run("store_membership", json!({"collectionId": cid, "ids": [id]})), json!(1));
    assert_eq!(run("store_collections", json!({})).as_array().unwrap().len(), 1);
    assert_eq!(run("store_bulk_tag", json!({"ids": [id], "add": ["method"]})), json!(1));
    assert!(run("store_tag_index", json!({})).to_string().contains("method"));
    assert_eq!(run("store_sources", json!({"tag": "method"}))["items"].as_array().unwrap().len(), 1);
    // `trashed: null` (as the typed action passes it through) trashes, as an omitted one does.
    assert_eq!(run("store_trash", json!({"ids": [id], "trashed": null})), json!(1));
    assert!(run("store_source", json!({"id": id}))["trashedAt"].is_number());
    assert_eq!(run("store_trash", json!({"ids": [id], "trashed": false})), json!(1));
    assert!(run("store_source", json!({"id": id}))["trashedAt"].is_null());
    run("store_collection_delete", json!({"id": cid}));
    assert!(run("store_collections", json!({})).as_array().unwrap().is_empty());
}
