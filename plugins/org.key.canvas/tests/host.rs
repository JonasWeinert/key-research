// org.key.canvas over a workspace host's real store and dispatch (docs/architecture/
// plugin-packages.md, "Tests"): its typed actions reach the package through the host's plugin
// list, as a client calls them, and answer like its host commands; a saved document rewrites the
// canvas's links and a canvas that comes back mends the links to it. The host compiles this file
// under cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::{Value, json};

        #[test]
        fn canvas_actions_keep_links_mending_and_legacy_results_on_the_real_store() {
            with_workspace_action_host(false, |_, legacy, reply| {
                let run = |action: &str, params: Value| {
                    let result = reply(action, params);
                    assert_eq!(result["ok"], true, "{action}: {result}");
                    result["result"].clone()
                };
                let source = run(
                    "library.source.create",
                    json!({"source":{"kind":"reference","title":"Canvas card","indexStatus":"metadata","tags":["maps"]}}),
                )["id"].as_str().unwrap().to_string();
                let collection = run("library.collection.create", json!({"name":"Reading"}))["id"].as_str().unwrap().to_string();
                run("library.collection.setMembership", json!({"ids":[source],"collectionId":collection,"present":true}));
                // Create: the blank document, with or without a title.
                let blank = run("library.canvas.create", json!({}));
                assert_eq!(blank["title"], "");
                assert_eq!(blank["doc"], json!({"version":1,"nodes":[],"edges":[]}));
                let canvas = run("library.canvas.create", json!({"title":"Plan"}));
                let id = canvas["id"].as_str().unwrap().to_string();
                assert_eq!(canvas["title"], "Plan");
                assert_eq!(run("library.canvas.list", json!({})), legacy("store_canvases", json!({})));
                assert_eq!(run("library.canvas.list", json!({})).as_array().unwrap().len(), 2);
                // Save: a title alone keeps the document; a document rewrites the canvas's links.
                let doc = json!({"version":1,"nodes":[{"id":"n1","ref":{"kind":"source","id":source},"title":"Card"}],"edges":[]});
                run("library.canvas.save", json!({"id":id,"doc":doc}));
                let renamed = run("library.canvas.save", json!({"id":id,"title":"Plan B","doc":null}));
                assert_eq!(renamed["doc"], doc);
                assert_eq!(renamed["title"], "Plan B");
                assert_eq!(run("library.canvas.get", json!({"id":id})), legacy("store_canvas", json!({"id":id})));
                assert_eq!(run("library.canvas.get", json!({"id":"missing"})), Value::Null);
                let links = |kind: &str, item: &str| legacy("store_links", json!({"kind":kind,"id":item}));
                let backlinks = links("source", &source);
                assert!(backlinks.to_string().contains(&id), "{backlinks}");
                // Delete, then save it back under the same id (undo): the document and links return.
                assert_eq!(run("library.canvas.delete", json!({"id":id})), Value::Null);
                assert_eq!(run("library.canvas.get", json!({"id":id})), Value::Null);
                assert!(!links("source", &source).to_string().contains(&format!("\"{id}\"")));
                run("library.canvas.save", json!({"id":id,"title":"Plan B","doc":doc}));
                assert_eq!(run("library.canvas.get", json!({"id":id}))["doc"], doc);
                assert!(links("source", &source).to_string().contains(&id));
            });
    }

    /// Turned off in the running host, the canvas's commands and actions are refused; its
    /// canvases stay, and turned on again they answer as before.
    #[test]
    fn a_turned_off_canvas_is_refused_by_the_host_and_its_canvases_stay() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let created = reply("library.canvas.create", json!({"title":"Research map"}));
            assert_eq!(created["ok"], true, "{created}");
            let disable = |ids: Value| legacy("plugins_state", json!({"disabled": ids}));
            disable(json!(["org.key.canvas"]));
            // Refused as an action (normalize) and as a host command, without touching the store.
            let refused = |run: &dyn Fn()| std::panic::catch_unwind(std::panic::AssertUnwindSafe(run)).is_err();
            assert!(refused(&|| drop(reply("library.canvas.list", json!({})))));
            assert!(refused(&|| drop(legacy("store_canvases", json!({})))));
            disable(json!([]));
            let listed = reply("library.canvas.list", json!({}));
            assert_eq!(listed["result"][0]["title"], "Research map", "{listed}");
        });
    }
}
