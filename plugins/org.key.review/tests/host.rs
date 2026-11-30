// org.key.review over a workspace host's real seams (docs/architecture/plugin-packages.md,
// "Tests"): its typed actions and host commands as a workspace host runs them, a records file
// read through the host's `bibtex.records` seam, the library's undo through the
// `library_journal_step` hook, and the plugin turned off and on. The host compiles this file
// under cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use serde_json::{Value, json};

    // Reviews keep their handlers, journal and reads, by explicit review id, now through the
    // package's typed actions (the manifest) and its host commands.
    #[test]
    fn actions_reviews_create_import_screen_undo_and_read_like_the_legacy_commands() {
        crate::actions::tests::with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| {
                let result = reply(action, params);
                assert_eq!(result["ok"], true, "{action}: {result}");
                result["result"].clone()
            };
            let created = run("library.review.create", json!({"name":"Sleep and memory","ownerName":"Ada"}));
            let (review, actor) = (created["reviewId"].as_str().unwrap().to_string(), created["actor"].as_str().unwrap().to_string());
            assert_eq!(run("library.review.list", json!({})), legacy("review_list", json!({})));
            assert_eq!(run("library.review.list", json!({}))[0]["name"], "Sleep and memory");
            let both = |action: &str, command: &str, args: Value| {
                let mut with_review = args.clone();
                with_review["reviewId"] = json!(review);
                let typed = run(action, with_review.clone());
                assert_eq!(typed, legacy(command, with_review), "{action}");
                typed
            };
            let records = json!([{"title":"Sleep spindles and recall","year":2020},{"title":"Naps and learning","year":2021}]);
            let imported = run("library.review.importRecords", json!({"reviewId":review,"records":records,"batch":{"name":"Hand"},"actor":actor}));
            assert_eq!(imported["report"]["added"], 2, "{imported}");
            let stamp = both("library.review.stamp", "review_stamp", json!({}));
            let ids = both("library.review.queue", "review_queue", json!({"stage":"ta","viewer":actor,"filter":""}));
            assert_eq!(ids.as_array().unwrap().len(), 2, "{ids}");
            let first = ids[0].as_str().unwrap().to_string();
            run("library.review.decide", json!({"reviewId":review,"recordIds":[first],"stage":"ta","value":"exclude","reasons":[],"other":"","note":"Off topic","evidence":[],"actor":actor}));
            assert_ne!(run("library.review.stamp", json!({"reviewId":review})), stamp);
            both("library.review.record", "review_record", json!({"recordId":first,"stage":"ta","viewer":actor}));
            both("library.review.get", "review_get", json!({"viewer":actor}));
            both("library.review.records", "review_records", json!({"query":{},"viewer":actor}));
            let prisma = both("library.review.prisma", "review_prisma", json!({}));
            both("library.review.audit", "review_audit", json!({"offset":0,"limit":100}));
            // Undo takes the decision back; the queue has both records again.
            let undone = run("library.review.undo", json!({"reviewId":review,"actor":actor}));
            assert_eq!(undone["recordId"], first.as_str(), "{undone}");
            assert_eq!(both("library.review.queue", "review_queue", json!({"stage":"ta","viewer":actor,"filter":""})).as_array().unwrap().len(), 2);
            assert_ne!(run("library.review.prisma", json!({"reviewId":review})), prisma);
            // Notes and labels with null and omitted optional fields.
            run("library.review.note", json!({"reviewId":review,"recordId":first,"text":"Check the full text","noteId":null,"actor":actor}));
            run("library.review.labels", json!({"reviewId":review,"recordIds":[first],"add":["nap"],"remove":[],"actor":actor}));
            let view = both("library.review.record", "review_record", json!({"recordId":first,"stage":"ta","viewer":actor}));
            assert!(view.to_string().contains("Check the full text") && view.to_string().contains("nap"), "{view}");
            // Reads that need no review, and a rename and archive through the review id.
            assert_eq!(run("library.review.linksForSource", json!({"sourceId":"none"})), legacy("review_links_for_source", json!({"sourceId":"none"})));
            run("library.review.rename", json!({"reviewId":review,"name":"Sleep","actor":actor}));
            run("library.review.archive", json!({"reviewId":review,"archived":true,"actor":actor}));
            let listed = run("library.review.list", json!({}));
            assert_eq!((listed[0]["name"].clone(), listed[0]["archived"].clone()), (json!("Sleep"), json!(true)));
            // A failing handler stays a structured execution failure with its own message.
            let missing = reply("library.review.rename", json!({"reviewId":"missing","name":"x","actor":actor}));
            assert_eq!(missing["ok"], false, "{missing}");
            assert_eq!(missing["error"]["code"], "execution_failed");
            assert_eq!(run("library.review.delete", json!({"reviewId":review})), json!(true));
            assert_eq!(run("library.review.list", json!({})), json!([]));
        });
    }


    const RIS: &str = "TY  - JOUR
TI  - Walking groups and blood pressure
AU  - Rivera, Ana
PY  - 2016
DO  - 10.9999/walk.1
ER  - 
TY  - JOUR
TI  - Stretching at work
AU  - Okafor, Ben
PY  - 2019
ER  - 
";

    /// Records files are read by key-biblio in the host (the `bibtex.records` seam).
    #[test]
    fn review_files_are_read_through_the_hosts_records_seam() {
        crate::actions::tests::with_workspace_action_host(false, |_, legacy, _| {
            let created = legacy("review_create", json!({"name":"Movement","ownerName":"Ana"}));
            let (review, actor) = (created["reviewId"].clone(), created["actor"].clone());
            let preview = legacy("review_preview_file", json!({"reviewId":review,"text":RIS,"fileName":"search.ris"}));
            assert_eq!(preview["format"], "RIS", "{preview}");
            assert_eq!(preview["count"], 2, "{preview}");
            let imported = legacy("review_import_file", json!({"reviewId":review,"text":RIS,"fileName":"search.ris","batch":{"name":"Example database"},"actor":actor}));
            assert_eq!(imported["report"]["added"], 2, "{imported}");
        });
    }

    /// Turned off, its commands and actions are refused and the library's undo still steps;
    /// turned on again, the same reviews are there.
    #[test]
    fn review_turned_off_is_refused_and_its_data_waits() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::backend::Host::new(dir.path().to_path_buf()).unwrap();
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).build().unwrap();
        let call = |command: &str, args: Value| -> Result<Value, String> {
            match runtime.block_on(host.dispatch(command, &args, &[], &http::HeaderMap::new()))? {
                crate::ipc::Output::Json(v) => Ok(v),
                _ => panic!("binary"),
            }
        };
        call("review_create", json!({"name":"Movement","ownerName":"Ana"})).unwrap();
        assert_eq!(call("review_list", json!({})).unwrap().as_array().unwrap().len(), 1);
        assert!(host.plugins().prepare("library.review.list", json!({"workspaceId":"one"})).unwrap().is_ok());
        call("plugins_state", json!({"disabled":["org.key.review"]})).unwrap();
        assert_eq!(call("review_list", json!({})).unwrap_err(), "Systematic review is turned off in Settings › Plugins");
        assert!(host.plugins().prepare("library.review.list", json!({"workspaceId":"one"})).unwrap().is_err());
        assert!(!host.plugins().specs().is_empty(), "its specs stay listed for the kernel to refuse by name");
        // The library keeps working: its undo steps without the review's side.
        let undo = call("store_undo", json!({})).unwrap();
        assert!(undo.get("state").is_some(), "{undo}");
        call("plugins_state", json!({"disabled":[]})).unwrap();
        let listed = call("review_list", json!({})).unwrap();
        assert_eq!(listed[0]["name"], "Movement", "{listed}");
    }
}
