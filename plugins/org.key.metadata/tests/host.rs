// org.key.metadata over a workspace host's real dispatch and seams (docs/architecture/
// plugin-packages.md, "Tests"): its typed actions reach the package through the host's plugin
// list, the host's own ways in (`metadata_*`) answer through it, and while it is off the library
// keeps working with what was found: pages, saved fields and retraction flags, adding a source,
// a page preview from the page alone, and no PDF address. The host compiles this file under
// cfg(test) from its generated registration list (plugins.rs).
mod tests {
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::json;

    #[test]
    fn metadata_answers_through_the_host_and_goes_quiet_while_off() {
        with_workspace_action_host(false, |root, legacy, reply| {
            let created = reply("library.source.create", json!({"source":{"kind":"reference","title":"Flagged","doi":"10.5555/flagged"}}));
            assert_eq!(created["ok"], true, "{created}");
            let id = created["result"]["id"].as_str().unwrap().to_string();
            legacy("store_update", json!({"id": id, "patch": {"retracted": 1}}));
            let list = reply("metadata.retraction.list", json!({}));
            assert_eq!(list["result"]["flagged"], 1, "{list}");
            assert_eq!(list["result"], legacy("store_retractions", json!({})), "the command main and the renderer used answers the same");
            // The host's own way in: the PDF address Find PDF and access use.
            assert_eq!(legacy("metadata_direct_pdf", json!({"url": "https://arxiv.org/abs/1706.03762v7"})), "https://arxiv.org/pdf/1706.03762v7");

            legacy("plugins_state", json!({"disabled": ["org.key.metadata"]}));
            for (action, params) in [("metadata.retraction.list", json!({})), ("metadata.enrich", json!({"ids": [&id]})), ("metadata.preview", json!({"ids": [&id]}))] {
                let refused = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| reply(action, params)));
                assert!(refused.is_err(), "{action} is refused while Metadata is off");
            }
            for command in ["store_retractions", "store_enrich", "metadata_direct_pdf"] {
                let refused = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| legacy(command, json!({"ids": [&id], "url": "https://arxiv.org/abs/1"}))));
                assert!(refused.is_err(), "{command} is refused while Metadata is off");
            }
            // The library keeps what was found and keeps working.
            let source = reply("library.source.get", json!({"id": id}));
            assert_eq!(source["result"]["retracted"], 1, "{source}");
            assert_eq!(reply("library.source.graph", json!({"id": id}))["ok"], true);
            let added = reply("library.source.create", json!({"source":{"kind":"reference","title":"Added while off","doi":"10.5555/off"}}));
            assert_eq!(added["ok"], true, "{added}");
            // A page preview reads only the page: no registry lookup, no site icon.
            let page = root.join("page.html");
            std::fs::write(&page, "<meta name=citation_title content=Work><meta name=citation_doi content=10.1234/work>").unwrap();
            let preview = legacy("web_clip_preview", json!({"htmlPath": page, "url": "https://publisher.test/work", "kind": "page"}));
            assert_eq!((&preview["candidate"]["title"], &preview["candidate"]["doi"]), (&json!("Work"), &json!("10.1234/work")), "{preview}");
            assert_eq!(preview["enrichment"]["status"], "disabled", "{preview}");
            assert!(preview["siteIcon"].is_null(), "{preview}");

            legacy("plugins_state", json!({"disabled": []}));
            assert_eq!(reply("metadata.retraction.list", json!({}))["result"]["flagged"], 1);
        });
    }
}
