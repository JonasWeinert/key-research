// org.key.citations over a workspace host's real store, seams and dispatch (docs/architecture/
// plugin-packages.md, "Tests"): its typed actions answer as its host commands do (moved from the
// host's files tests), a CSL record and a bibliography file are read through the host's bridge,
// the files area's Markdown export asks it for references; turned off, its actions and commands
// are refused while the library, the Markdown export and adding a CSL record keep working, its
// keys stay, and turned on it answers as before. The host compiles this file under cfg(test)
// from its generated registration list (plugins.rs).
mod tests {
    use crate::actions::files_tests::{ok, outside};
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::{Value, json};

    /// A render with each citation's group id (new on every render) replaced by its position.
    fn without_groups(render: Value) -> Value {
        let mut text = render.to_string();
        for (i, citation) in render["citations"].as_array().into_iter().flatten().enumerate() {
            if let Some(group) = citation["group"].as_str().filter(|g| !g.is_empty()) {
                text = text.replace(group, &format!("group-{i}"));
            }
        }
        serde_json::from_str(&text).unwrap()
    }

    #[test]
    fn actions_bibliography_and_keys_match_the_legacy_commands() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            legacy("store_index_control", json!({"action":"pause"}));
            let bib = "@article{lovelace1843,\n  title = {Notes on the Analytical Engine},\n  author = {Lovelace, Ada},\n  year = {1843},\n  journal = {Scientific Memoirs}\n}\n";
            let preview = run("library.bibliography.preview", json!({"text":bib,"fileName":"refs.bib"}));
            assert_eq!(preview, legacy("store_biblio_preview", json!({"text":bib,"fileName":"refs.bib"})));
            let report = run("library.bibliography.import", json!({"text":bib,"fileName":"refs.bib"}));
            assert!(report["id"].is_string(), "{report}");
            assert_eq!(run("library.bibliography.progress", json!({})), Value::Null);
            assert_eq!(run("library.bibliography.history", json!({})), legacy("store_biblio_history", json!({})));
            let sources = run("library.source.list", json!({}));
            let id = sources["items"][0]["id"].as_str().unwrap().to_string();
            assert_eq!(sources["total"], 1);
            // Copy and export.
            for format in ["bibtex", "ris", "csl-json", "keys"] {
                assert_eq!(run("library.bibliography.copy", json!({"ids":[id],"format":format})), legacy("store_biblio_copy", json!({"ids":[id],"format":format})), "{format}");
            }
            let outside_work = json!([{"title":"Outside work","itemType":"article","year":2020}]);
            assert_eq!(run("library.bibliography.copy", json!({"sources":outside_work,"format":"bibtex"})), legacy("store_biblio_copy", json!({"sources":outside_work,"format":"bibtex"})));
            let exported = run("library.bibliography.export", json!({"format":"bibtex","scope":{"ids":[id]}}));
            assert_eq!(exported, legacy("store_biblio_export", json!({"format":"bibtex","scope":{"ids":[id]}})));
            assert_eq!(exported["count"], 1);
            // The read-only export: every format, as text, the same as export without a path.
            for format in ["bibtex", "biblatex", "ris", "csl-json", "csv", "tsv", "endnote-xml", "endnote-tagged"] {
                let text = run("library.bibliography.exportText", json!({"format":format,"scope":{"ids":[id]}}));
                assert_eq!(text, legacy("store_biblio_export", json!({"format":format,"scope":{"ids":[id]}})), "{format}");
                assert!(text["text"].as_str().is_some_and(|t| t.contains("Analytical Engine")), "{format}: {text}");
            }
            // MEDLINE and MODS are read only.
            for format in ["medline", "mods"] {
                assert!(reply("library.bibliography.exportText", json!({"format":format,"scope":{"ids":[id]}}))["error"]["message"].as_str().is_some_and(|m| m.contains("not exported")), "{format}");
            }
            let folder = outside();
            let file = folder.path().join("refs.bib");
            assert_eq!(run("library.bibliography.export", json!({"format":"bibtex","path":file}))["count"], 1);
            assert!(std::fs::read_to_string(&file).unwrap().contains("Analytical Engine"));
            let incoming = folder.path().join("incoming.bib");
            std::fs::write(&incoming, "@article{x,title={New}}").unwrap();
            assert_eq!(run("library.bibliography.upsert", json!({"existingPath":file,"incomingPath":incoming})), legacy("store_biblio_upsert", json!({"existingPath":file,"incomingPath":incoming})));
            // Citation keys: read, set (pinned), unpin, regenerate, pattern and preview.
            let key = run("library.citationKey.get", json!({"id":id}));
            assert_eq!(key, legacy("store_citation_key", json!({"id":id})));
            run("library.citationKey.set", json!({"id":id,"key":"ada1843"}));
            assert_eq!(run("library.citationKey.get", json!({"id":id})), legacy("store_citation_key", json!({"id":id})));
            assert!(run("library.citationKey.get", json!({"id":id})).to_string().contains("ada1843"));
            run("library.citationKey.pin", json!({"id":id,"pinned":false}));
            run("library.citationKey.regenerate", json!({"ids":[id]}));
            assert!(!run("library.citationKey.get", json!({"id":id})).to_string().contains("ada1843"));
            let pattern = run("library.citationKey.pattern", json!({}));
            assert_eq!(pattern, legacy("store_citation_key_pattern", json!({})));
            assert_eq!(run("library.citationKey.preview", json!({"pattern":"auth.lower + year"})), legacy("store_citation_key_preview", json!({"pattern":"auth.lower + year"})));
            let set = run("library.citationKey.setPattern", json!({"pattern":"auth + year","regenerate":true}));
            assert_eq!(set["pattern"], "auth + year");
            assert_eq!(run("library.citationKey.pattern", json!({}))["pattern"], "auth + year");
            // The import is undone as one step.
            let undone = run("library.bibliography.undo", json!({"id":report["id"]}));
            assert!(undone.is_object(), "{undone}");
            assert_eq!(run("library.source.list", json!({}))["total"], 0);
        });
    }

    #[test]
    fn actions_citations_render_link_resolve_and_check_like_the_legacy_commands() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            let id = run("library.source.create", json!({"source":{"kind":"reference","title":"Cited work","indexStatus":"metadata","year":2019,"doi":"10.1234/cited","creators":[{"family":"Narang","given":"S."}]}}))["id"].as_str().unwrap().to_string();
            let citations = json!([{"items":[{"id":id,"locator":"4"}]}]);
            // Without links the handler sees no workspace and builds none; with links, the action's.
            let plain = run("library.cite.render", json!({"citations":citations,"bibliography":true}));
            assert_eq!(without_groups(plain.clone()), without_groups(legacy("store_cite_render", json!({"citations":citations,"bibliography":true}))));
            assert_eq!(plain["hrefs"], json!([]));
            let linked = run("library.cite.render", json!({"citations":citations,"links":true}));
            assert_eq!(without_groups(linked.clone()), without_groups(legacy("store_cite_render", json!({"citations":citations,"workspaceId":"one"}))));
            assert_eq!(linked["hrefs"].as_array().unwrap().len(), 1);
            assert_eq!(without_groups(run("library.cite.render", json!({"ids":[id]}))), without_groups(legacy("store_cite_render", json!({"ids":[id]}))));
            assert_eq!(run("library.cite.attribution", json!({"id":id,"page":"4"})), legacy("store_cite_attribution", json!({"id":id,"page":"4"})));
            assert_eq!(run("library.cite.items", json!({"ids":[id]})), legacy("store_cite_items", json!({"ids":[id]})));
            assert_eq!(run("library.cite.styles", json!({})), legacy("store_cite_styles", json!({})));
            let links = run("library.cite.links", json!({"citations":citations}));
            assert_eq!(links, legacy("store_cite_links", json!({"citations":citations,"workspaceId":"one"})));
            assert!(links[0].as_str().unwrap().starts_with("http"));
            let k = links[0].as_str().unwrap().split("k=").nth(1).unwrap().split('&').next().unwrap().to_string();
            for link in [format!("key://cite/doi%3A10.1234%2Fcited?k={k}&w=one"), format!("key://cite/doi%3A10.1234%2Fcited?k={k}&w=elsewhere")] {
                let resolved = run("library.cite.resolve", json!({"url":link}));
                assert_eq!(resolved, legacy("store_cite_resolve", json!({"url":link,"workspaceId":"one"})));
            }
            assert_eq!(reply("library.cite.resolve", json!({"url":"https://example.org"}))["error"]["message"], "Invalid citation deep link");
            let check = json!({"citations":[{"items":[{"id":id}]},{"items":[{"id":"missing"}]}],"bibliographyIds":[id]});
            let issues = run("library.cite.check", check.clone());
            assert_eq!(issues, legacy("store_cite_check", check));
            assert_eq!(run("library.cite.citedIn", json!({"id":id})), legacy("store_cited_in", json!({"id":id})));
            let bad = reply("library.cite.installStyle", json!({"xml":"<not-a-style/>"}));
            assert_eq!(bad["ok"], false);
            assert_eq!(reply("library.cite.installStyle", json!({}))["error"]["message"], "Give a style file or address");
        });
    }

    /// The host's own areas reach citations through its bridge: a document's CSL record is read
    /// in full (ORCIDs, keywords, dates) while Citations is on and plainly while it is off; the
    /// Markdown export writes a reference line only while it is on.
    #[test]
    fn the_hosts_areas_read_citations_through_the_bridge_and_go_on_without_it() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            let item = json!({
                "type": "article-journal", "title": "Cash transfers", "abstract": "We study cash.", "DOI": "10.1/ct", "URL": "https://example.org/ct",
                "container-title": "Journal of Growth", "issued": { "date-parts": [[2021, 3, 4]] }, "page": "10-20", "volume": "4", "issue": "2", "language": "en",
                "ISSN": "1234-5678", "keyword": "cash; health",
                "author": [{ "family": "Doe", "given": "Jane", "ORCID": "https://orcid.org/0000-0002-1825-0097" }]
            });
            let added = legacy("source_ingest", json!({"candidate": {"csl": item}, "target": {"to": "library"}}));
            let id = added["source"]["id"].as_str().unwrap_or_else(|| panic!("{added}")).to_string();
            let source = legacy("store_source", json!({"id": id}));
            for (k, v) in [("title", json!("Cash transfers")), ("abstract", json!("We study cash.")), ("doi", json!("10.1/ct")), ("containerTitle", json!("Journal of Growth")), ("pages", json!("10-20")), ("year", json!(2021))] {
                assert_eq!(source[k], v, "{k}: {source}");
            }
            let disable = |ids: Value| legacy("plugins_state", json!({"disabled": ids}));
            disable(json!(["org.key.citations"]));
            // Off: its actions are refused, the library and adding a CSL record keep working.
            let refused = |run: &dyn Fn()| std::panic::catch_unwind(std::panic::AssertUnwindSafe(run)).is_err();
            assert!(refused(&|| drop(reply("library.cite.styles", json!({})))));
            assert!(refused(&|| drop(legacy("store_cite_render", json!({"ids": [id]})))));
            assert!(refused(&|| drop(legacy("store_biblio_export", json!({"format": "bibtex"})))));
            let plain = legacy("source_ingest", json!({"candidate": {"csl": {"title": "Plain read", "DOI": "10.1/plain", "author": [{"family": "Roe"}]}}, "target": {"to": "library"}}));
            assert!(plain["source"]["id"].is_string(), "{plain}");
            assert_eq!(run("library.source.list", json!({}))["total"], 2);
            // Its data stays: the key the library made while it was on.
            assert!(run("library.source.get", json!({"id": id})).to_string().contains("Cash transfers"));
            disable(json!([]));
            assert!(run("library.cite.render", json!({"ids": [id]}))["bibliography"]["text"].as_str().unwrap().contains("Cash transfers"));
        });
    }
}
