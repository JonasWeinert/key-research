// org.key.literature over a workspace host's real seams (docs/architecture/plugin-packages.md,
// "Tests"): the host routes database search's commands to the plugin, review reads search runs
// through them, and search results reach the library only through the host's `library.add`
// seam. The host compiles this file under cfg(test) from its generated registration list.
mod tests {
    use crate::backend::Host;
    use crate::ipc::Output;
    use serde_json::{Value as Json, json};

    fn call(runtime: &tokio::runtime::Runtime, host: &Host, command: &str, args: Json) -> Result<Json, String> {
        match runtime.block_on(host.dispatch(command, &args, &[], &http::HeaderMap::new()))? {
            Output::Json(value) => Ok(value),
            _ => panic!("binary answer to {command}"),
        }
    }

    #[test]
    fn the_host_routes_database_search_and_review_to_the_plugin_and_both_follow_its_switch() {
        let root = tempfile::tempdir().unwrap();
        let host = Host::new(root.path().to_path_buf()).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
        call(&runtime, &host, "db_saved_save", json!({"name": "Sleep and memory", "connectors": ["pubmed"], "query": {"concepts": [{"terms": [{"text": "sleep"}]}]}})).unwrap();
        assert_eq!(call(&runtime, &host, "db_saved_list", json!({})).unwrap()[0]["name"], "Sleep and memory");
        assert_eq!(call(&runtime, &host, "review_search_runs", json!({"limit": 5})).unwrap(), json!([]), "review lists runs through the plugin (review.search.runs)");
        // Cancelling is answered at once, outside the queue.
        assert_eq!(host.immediate("db_search_cancel", &json!({"runId": "none"})).unwrap().map(|o| matches!(o, Output::Json(Json::Bool(true)))), Ok(true));

        host.plugins().set_disabled(&["org.key.literature".into()]);
        let off = "Literature databases is turned off in Settings › Plugins".to_string();
        assert_eq!(call(&runtime, &host, "db_saved_list", json!({})), Err(off.clone()));
        assert_eq!(call(&runtime, &host, "review_search_runs", json!({"limit": 5})), Err(off));
        assert!(call(&runtime, &host, "store_sources", json!({"limit": 1})).is_ok(), "the library keeps working");

        host.plugins().set_disabled(&[]);
        assert_eq!(call(&runtime, &host, "db_saved_list", json!({})).unwrap()[0]["name"], "Sleep and memory");
    }

    #[test]
    fn search_results_reach_the_library_through_its_add_seam() {
        let root = tempfile::tempdir().unwrap();
        let host = Host::new(root.path().to_path_buf()).unwrap();
        let seam = crate::backend::seams::library_add(host.web.clone(), host.library.clone(), root.path().to_path_buf());
        let work = json!({"provider": "pubmed", "providerId": "123", "title": "Sleep spindles and overnight memory consolidation", "authors": ["Ana Ruiz", "Jan Born"], "year": 2026, "venue": "Journal of Sleep Research", "doi": "10.5555/spindles", "ids": {"pmid": "123"}, "type": "article"});
        assert_eq!(seam("has", &json!({"works": [work]})).unwrap(), json!({}), "the library does not have it yet");
        let added = seam("add", &json!({"work": work, "lookup": false, "more": {"issn": "0962-1105"}, "origin": {"kind": "database", "label": "Sleep", "runId": "r1"}})).unwrap();
        assert_eq!(added["existed"], false);
        let id = added["source"]["id"].as_str().unwrap().to_string();
        assert_eq!(seam("has", &json!({"works": [work]})).unwrap(), json!({"0": id}));
        seam("tag", &json!({"id": id, "tag": "Sleep"})).unwrap();
        assert!(host.library.store.source(&id).unwrap().unwrap().tags.contains(&"Sleep".to_string()));
        assert_eq!(seam("add", &json!({"work": work})).unwrap()["existed"], true, "a work the library has is never duplicated");
        assert!(seam("add", &json!({"work": 3})).is_err());
    }

    #[test]
    fn renamed_actions_answer_to_their_first_names_as_hidden_aliases() {
        let root = tempfile::tempdir().unwrap();
        let host = Host::new(root.path().to_path_buf()).unwrap();
        for (old, new, command) in [
            ("literature.search.resume", "literature.search.run", "db_search_more"),
            ("literature.term.suggest", "literature.term.list", "db_suggest_terms"),
            ("literature.problem.report", "literature.problem.create", "db_report_problem"),
            ("literature.query.parse", "literature.query.check", "db_query_parse"),
        ] {
            assert_eq!(key_actions::resolve_alias(old), new);
            let specs = host.plugins().specs();
            assert!(specs.iter().any(|s| s["name"] == new) && !specs.iter().any(|s| s["name"] == old), "{old} is hidden");
            let mut envelope = crate::ipc::Envelope { id: 1, command: "actions_run".into(), args: json!({"action": old, "params": {"workspaceId": "w1"}}), binary_length: 0, headers: Default::default() };
            // Parameters are checked against the new name's schema; a missing one is invalid, not unknown.
            match crate::actions::normalize(&mut envelope, &[], host.plugins()) {
                Ok(_) => assert_eq!(envelope.command, command),
                Err(error) => assert_eq!(error.code, key_actions::ErrorCode::InvalidParams, "{old}: {}", error.message),
            }
        }
    }
}
