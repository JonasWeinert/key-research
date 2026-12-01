// org.key.bibtex over a workspace host's real seams (docs/architecture/plugin-packages.md,
// "Tests"): linked .bib files and automatic exports through the host's own action path and
// plugin packages, compared with the host commands they run (moved from the host's
// files_tests), and a linked file's PDF attached through the host's `library.import` seam.
// The host compiles this file under cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use crate::actions::files_tests::{ok, outside};
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::{Value, json};

    #[test]
    fn bib_file_actions_match_their_commands_on_a_real_host() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            legacy("store_index_control", json!({"action":"pause"}));
            // A linked .bib file: link (imports it), pause, sync, unlink.
            let folder = outside();
            let bib = folder.path().join("refs.bib");
            std::fs::write(&bib, "@article{hopper1952,\n  title = {The Education of a Computer},\n  author = {Hopper, Grace},\n  year = {1952}\n}\n").unwrap();
            assert_eq!(run("library.bibFile.list", json!({})), legacy("store_bib_links", json!({})));
            let link = run("library.bibFile.link", json!({"path":bib,"collectionId":null}));
            let id = link["id"].as_str().map(str::to_string).unwrap_or_else(|| panic!("{link}"));
            assert_eq!(run("library.source.list", json!({}))["total"], 1);
            assert_eq!(run("library.bibFile.list", json!({})), legacy("store_bib_links", json!({})));
            assert_eq!(run("library.bibFile.update", json!({"id":id,"paused":true}))["paused"], true);
            let synced = run("library.bibFile.sync", json!({"id":id,"force":true}));
            assert!(synced.is_object(), "{synced}");
            run("library.bibFile.unlink", json!({"id":id}));
            assert_eq!(run("library.bibFile.list", json!({}))["links"], json!([]));
        });
    }

    #[test]
    fn auto_export_actions_match_their_commands_on_a_real_host() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            legacy("store_index_control", json!({"action":"pause"}));
            run("library.bibliography.import", json!({"text":"@article{lovelace1843,\n  title = {Notes on the Analytical Engine},\n  year = {1843}\n}\n","fileName":"refs.bib"}));
            // Automatic exports: add, run, list and remove.
            assert_eq!(run("library.autoExport.targets", json!({})), json!([]));
            let folder = outside();
            let auto = folder.path().join("auto.bib");
            let saved = run("library.autoExport.save", json!({"target":{"id":"","collectionId":null,"path":auto,"format":"bibtex"}}));
            let target = saved["id"].as_str().map(str::to_string).unwrap_or_else(|| panic!("{saved}"));
            assert_eq!(run("library.autoExport.targets", json!({})), legacy("store_autoexport_targets", json!({})));
            let all = run("library.autoExport.run", json!({"id":target}));
            assert!(all.is_array(), "{all}");
            assert!(std::fs::read_to_string(&auto).unwrap().contains("Analytical Engine"));
            assert_eq!(run("library.autoExport.remove", json!({"id":target})), json!(true));
            assert_eq!(run("library.autoExport.targets", json!({})), json!([]));
        });
    }

    /// Citation keys are the core citations plugin's: with BibTeX files off, every
    /// `library.citationKey.*` action still runs on the host, while the plugin's own are refused.
    #[test]
    fn citation_key_actions_work_while_bibtex_is_off() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            legacy("store_index_control", json!({"action":"pause"}));
            run("library.bibliography.import", json!({"text":"@article{lovelace1843,\n  title = {Notes on the Analytical Engine},\n  author = {Lovelace, Ada},\n  year = {1843}\n}\n","fileName":"refs.bib"}));
            let id = run("library.source.list", json!({}))["items"][0]["id"].as_str().unwrap().to_string();
            legacy("plugins_state", json!({"disabled":["org.key.bibtex"]}));
            // Its own actions are refused (the host's action path answers plugin_disabled).
            let refused = |action: &str| std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| reply(action, json!({})))).map_or(true, |r| r["ok"] != true);
            assert!(refused("library.autoExport.targets"), "its own actions are refused");
            assert!(refused("library.bibFile.list"), "its own actions are refused");
            assert!(run("library.citationKey.get", json!({"id":id})).is_object());
            run("library.citationKey.set", json!({"id":id,"key":"ada1843","pinned":true}));
            assert!(run("library.citationKey.get", json!({"id":id})).to_string().contains("ada1843"));
            assert_eq!(run("library.citationKey.sources", json!({"keys":["ada1843","nobody"]})), json!([id, null]));
            run("library.citationKey.pin", json!({"id":id,"pinned":false}));
            run("library.citationKey.regenerate", json!({"ids":[id]}));
            assert!(!run("library.citationKey.get", json!({"id":id})).to_string().contains("ada1843"));
            assert!(run("library.citationKey.pattern", json!({}))["pattern"].is_string());
            assert!(run("library.citationKey.preview", json!({"pattern":"auth.lower + year"})).is_object());
            assert_eq!(run("library.citationKey.setPattern", json!({"pattern":"auth + year","regenerate":true}))["pattern"], "auth + year");
            legacy("plugins_state", json!({"disabled":[]}));
            assert_eq!(run("library.autoExport.targets", json!({})), json!([]));
        });
    }

    #[test]
    fn a_linked_files_pdf_is_attached_through_the_librarys_seam() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            legacy("store_index_control", json!({"action":"pause"}));
            let folder = outside();
            std::fs::write(folder.path().join("paper.pdf"), b"%PDF-1.4\n%%EOF\n").unwrap();
            let bib = folder.path().join("refs.bib");
            std::fs::write(&bib, "@article{shannon1948,\n  title = {A Mathematical Theory of Communication},\n  year = {1948},\n  file = {paper.pdf}\n}\n").unwrap();
            run("library.bibFile.link", json!({"path":bib}));
            let sources = run("library.source.list", json!({}));
            let source = &sources["items"][0];
            assert_eq!(source["filePath"], json!(folder.path().join("paper.pdf")), "{source}");
        });
    }
}
