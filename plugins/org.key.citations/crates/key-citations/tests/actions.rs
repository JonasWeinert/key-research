//! Citations' typed actions (moved from key-actions' cite.rs and biblio.rs): each prepares its
//! host command with the arguments the command always took, checked against the manifest.
use key_plugin::{Host, Plugins, Store};
use serde_json::{Value, json};

fn plugins() -> (tempfile::TempDir, Plugins) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    (dir, Plugins::new(vec![key_citations::plugin()], Host::new(store)))
}

fn call(plugins: &Plugins, name: &str, mut params: Value) -> (String, Value) {
    params["workspaceId"] = json!("one");
    let call = plugins.prepare(name, params).unwrap().unwrap();
    assert_eq!(call.workspace_id, "one");
    (call.command.to_string(), call.args)
}

fn exact(plugins: &Plugins, cases: &[(&str, &str, Value)]) {
    for (name, command, params) in cases {
        assert_eq!(call(plugins, name, params.clone()), (command.to_string(), params.clone()), "{name}");
    }
}

fn rejected(plugins: &Plugins, cases: &[(&str, Value)]) {
    for (name, params) in cases {
        let mut params = params.clone();
        params["workspaceId"] = json!("one");
        assert!(matches!(plugins.prepare(name, params), Some(Err(_))), "{name} should be refused");
    }
}

#[test]
fn citation_actions_prepare_exact_existing_commands() {
    let (_dir, plugins) = plugins();
    exact(&plugins, &[
        ("library.cite.attribution", "store_cite_attribution", json!({"id":"s","page":"4"})),
        ("library.cite.items", "store_cite_items", json!({"ids":["s"]})),
        ("library.cite.styles", "store_cite_styles", json!({})),
        ("library.cite.installStyle", "store_cite_style_install", json!({"url":"apa"})),
        ("library.cite.removeStyle", "store_cite_style_remove", json!({"id":"apa"})),
        ("library.cite.check", "store_cite_check", json!({"citations":[{"items":[{"id":"s"}]}],"bibliographyIds":null})),
        ("library.cite.citedIn", "store_cited_in", json!({"id":"s"})),
    ]);
}

/// Public links name the workspace they come from: those actions hand the caller's workspace on.
#[test]
fn citation_links_carry_the_explicit_workspace_to_the_handler() {
    let (_dir, plugins) = plugins();
    assert_eq!(call(&plugins, "library.cite.resolve", json!({"url":"key://cite/doi%3A10.1%2Fx"})), ("store_cite_resolve".into(), json!({"url":"key://cite/doi%3A10.1%2Fx","callerWorkspaceId":"one"})));
    assert_eq!(call(&plugins, "library.cite.links", json!({"citations":[{"items":[{"id":"s"}]}]})).1, json!({"citations":[{"items":[{"id":"s"}]}],"callerWorkspaceId":"one"}));
    // Rendering adds public links only when asked (`links`, which the handler reads).
    assert_eq!(call(&plugins, "library.cite.render", json!({"ids":["s"],"links":true})).1, json!({"ids":["s"],"links":true,"callerWorkspaceId":"one"}));
    assert_eq!(call(&plugins, "library.cite.render", json!({"citations":[{"items":[{"id":"s","locator":"4"}]}],"bibliography":false})).0, "store_cite_render");
}

#[test]
fn citation_actions_reject_open_inputs() {
    let (_dir, plugins) = plugins();
    rejected(&plugins, &[
        ("library.cite.render", json!({"workspace":"other"})),
        ("library.cite.resolve", json!({})),
        ("library.cite.links", json!({"citations":{}})),
        ("library.cite.attribution", json!({"page":"1"})),
        ("library.cite.installStyle", json!({"file":"/x.csl"})),
        ("library.cite.check", json!({"citations":"s"})),
        // The workspace cannot be smuggled in twice.
        ("library.cite.links", json!({"citations":[],"workspace":"two"})),
        ("library.cite.links", json!({"citations":[],"callerWorkspaceId":"two"})),
    ]);
}

#[test]
fn bibliography_and_key_actions_prepare_exact_existing_commands() {
    let (_dir, plugins) = plugins();
    exact(&plugins, &[
        ("library.bibliography.preview", "store_biblio_preview", json!({"path":null,"text":"@a{x,}","fileName":null,"format":null})),
        ("library.bibliography.import", "store_biblio_import", json!({"text":"[]","fileName":"c.json","format":"csl-json","options":{"collectionId":"c"}})),
        ("library.bibliography.progress", "store_biblio_progress", json!({})),
        ("library.bibliography.history", "store_biblio_history", json!({})),
        ("library.bibliography.undo", "store_biblio_undo", json!({"id":"i"})),
        ("library.bibliography.export", "store_biblio_export", json!({"format":"ris","scope":{"ids":["s"]},"path":"/x.ris"})),
        ("library.bibliography.exportText", "store_biblio_export", json!({"format":"endnote-xml","scope":{"ids":["s"]},"options":null})),
        ("library.bibliography.copy", "store_biblio_copy", json!({"ids":["s"],"format":"bibtex"})),
        ("library.bibliography.copy", "store_biblio_copy", json!({"sources":[{"title":"T"}],"format":"bibtex"})),
        ("library.bibliography.upsert", "store_biblio_upsert", json!({"existingPath":"/a.bib","incomingPath":"/b.bib"})),
        ("library.citationKey.get", "store_citation_key", json!({"id":"s"})),
        ("library.citationKey.set", "store_citation_key_set", json!({"id":"s","key":"k","pinned":true})),
        ("library.citationKey.pin", "store_citation_key_pin", json!({"id":"s","pinned":false})),
        ("library.citationKey.regenerate", "store_citation_key_regenerate", json!({"ids":["s"]})),
        ("library.citationKey.pattern", "store_citation_key_pattern", json!({})),
        ("library.citationKey.setPattern", "store_citation_key_pattern", json!({"pattern":"[auth][year]","regenerate":true})),
        ("library.citationKey.preview", "store_citation_key_preview", json!({"pattern":"[auth]"})),
    ]);
}

#[test]
fn bibliography_actions_reject_ambiguous_or_open_inputs() {
    let (_dir, plugins) = plugins();
    rejected(&plugins, &[
        ("library.bibliography.copy", json!({"ids":["s"]})),
        ("library.bibliography.export", json!({"scope":{}})),
        // Text only: it can't be given a path to write.
        ("library.bibliography.exportText", json!({"format":"ris","path":"/x.ris"})),
        ("library.bibliography.import", json!({"text":"x","dryRun":true})),
        ("library.citationKey.pattern", json!({"pattern":"[auth]"})),
        ("library.citationKey.setPattern", json!({})),
        ("library.citationKey.pin", json!({"id":"s"})),
    ]);
}
