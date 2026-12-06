//! Turning org.key.citations off and on again (docs/architecture/plugin-packages.md,
//! "Disabling"): the kernel refuses its actions, the workspace host stops its instance and
//! refuses its commands, everything else keeps working (the .bib links, Markdown export and the
//! library), its data stays dormant (citation keys, the key pattern, the styles folder), and
//! turning it on restores all of it.
use key_kernel::policy::{Call, Verdict};
use key_kernel::{Audit, Caller, Kernel, PluginState, Registry, Route};
use key_plugin::{Host, Plugins};
use key_store::{SourceInput, Store};
use serde_json::{Value, json};
use std::path::PathBuf;

fn kernel() -> Kernel {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../first-party");
    let registry = Registry::load_dir(&dir).unwrap();
    assert!(registry.issues.is_empty(), "{:?}", registry.issues);
    let citations = registry.manifest("org.key.citations").expect("the package's manifest sits beside the first-party ones");
    assert_eq!(serde_json::to_value(&citations.layer).unwrap(), json!("core"));
    Kernel::new(registry, Audit::memory(), None)
}

fn decide(k: &mut Kernel, action: &str, params: Value) -> (Option<Route>, Option<String>, String) {
    let call: Call = serde_json::from_value(json!({"caller": Caller::Ui { window_id: 1 }, "action": action, "params": params})).unwrap();
    let d = k.decide(call);
    let verdict = match d.verdict {
        Verdict::Refuse { code, .. } => code,
        Verdict::Confirm { .. } => "confirm".into(),
        Verdict::Allow => "allow".into(),
    };
    (d.route, d.owner, verdict)
}

#[test]
fn the_kernel_refuses_citation_actions_while_citations_is_off() {
    let mut k = kernel();
    let w = json!({"workspaceId": "w1"});
    assert_eq!(decide(&mut k, "library.cite.styles", w.clone()), (Some(Route::Desktop), Some("org.key.citations".into()), "allow".into()));

    k.disable("org.key.citations").unwrap();
    assert_eq!(k.registry.state("org.key.citations"), Some(PluginState::Disabled));
    for (action, params) in [
        ("library.cite.render", json!({"workspaceId": "w1", "ids": ["s"]})),
        ("library.cite.styles", w.clone()),
        ("library.cite.links", json!({"workspaceId": "w1", "citations": []})),
        ("library.cite.installStyle", json!({"workspaceId": "w1", "url": "apa"})),
        ("library.bibliography.export", json!({"workspaceId": "w1", "format": "bibtex"})),
        ("library.bibliography.import", json!({"workspaceId": "w1", "text": "@a{x,}"})),
        ("library.citationKey.pattern", w.clone()),
        ("library.citationKey.set", json!({"workspaceId": "w1", "id": "s", "key": "k"})),
    ] {
        assert_eq!(decide(&mut k, action, params).2, "plugin_disabled", "{action}");
    }
    // The rest of the app: the library, notes, the .bib links and the Markdown export still run.
    assert_eq!(decide(&mut k, "library.summary.get", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "note.list", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.bibFile.list", w.clone()).2, "allow");
    assert_eq!(decide(&mut k, "library.export.markdown.status", w.clone()).2, "allow");

    k.enable("org.key.citations").unwrap();
    assert_eq!(decide(&mut k, "library.cite.styles", w).2, "allow");
}

#[test]
fn the_host_stops_citations_refuses_its_commands_and_keeps_its_data() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let mut fields = serde_json::Map::new();
    fields.insert("title".into(), json!("Sleep and memory"));
    fields.insert("year".into(), json!(2021));
    let source = store.insert_source(SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap();
    let plugins = Plugins::new(vec![key_citations::plugin()], Host::new(store.clone()));
    let set = plugins.prepare("library.citationKey.set", json!({"workspaceId": "w1", "id": source.id, "key": "rivera2021"})).unwrap().unwrap();
    plugins.dispatch(set.command, &set.args).unwrap().unwrap();
    let render = |plugins: &Plugins| plugins.dispatch("store_cite_render", &json!({"ids": [source.id]}));
    let rendered = render(&plugins).unwrap().unwrap();
    assert!(rendered["bibliography"]["text"].as_str().unwrap().contains("Sleep and memory"), "{rendered}");

    plugins.set_disabled(&["org.key.citations".into()]);
    assert_eq!(render(&plugins).unwrap(), Err("Citations is turned off in Settings › Plugins".into()));
    for command in ["store_cite_styles", "store_cite_links", "store_cited_in", "store_biblio_export", "store_biblio_import", "store_citation_key", "store_citation_key_set", "store_cite_reference_markdown", "store_biblio_read_records"] {
        assert!(plugins.dispatch(command, &json!({"id": source.id})).unwrap().is_err(), "{command}");
    }
    assert!(plugins.prepare("library.cite.render", json!({"workspaceId": "w1", "ids": []})).unwrap().is_err());
    // The host's bridge sees it as off (it asks only what a package that is on answers).
    assert!(!plugins.answers("store_cite_reference_markdown"));
    assert!(plugins.dispatch("store_note", &json!({})).is_none(), "notes are not the plugin's");
    // Its data stays, dormant: the pinned key (still the library's, for lists, filters and the
    // .bib links) and the pattern.
    assert_eq!(store.citation_key(&source.id).unwrap().key.as_deref(), Some("rivera2021"));
    assert_eq!(store.sources_for_citation_keys(&["rivera2021".into()]).unwrap(), vec![Some(source.id.clone())]);

    plugins.set_disabled(&[]);
    assert!(render(&plugins).unwrap().is_ok());
    assert!(plugins.answers("store_cite_reference_markdown"));
}

/// The host's bridge commands: a public link's items, a CSL record, a bibliography file.
#[test]
fn the_bridge_reads_links_csl_records_and_files() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let plugins = Plugins::new(vec![key_citations::plugin()], Host::new(store));
    let record = plugins.dispatch("store_biblio_read_csl", &json!({"item": {"type": "article-journal", "title": "Cash transfers", "DOI": "10.1/ct", "author": [{"family": "Doe", "given": "Jane"}], "issued": {"date-parts": [[2021, 3, 4]]}}})).unwrap().unwrap();
    assert_eq!(record["source"]["title"], "Cash transfers");
    assert_eq!(record["source"]["creators"][0]["family"], "Doe");
    let file = plugins.dispatch("store_biblio_read_records", &json!({"content": "@article{doe2021, title={Cash transfers}, year={2021}}", "fileName": "refs.bib"})).unwrap().unwrap();
    assert_eq!((file["format"].as_str(), file["records"].as_array().map(Vec::len)), (Some("BibTeX"), Some(1)));
    assert_eq!(plugins.dispatch("store_cite_link_items", &json!({"url": "https://example.org/paper"})).unwrap().unwrap(), Value::Null);
}

/// A citation renders as pieces, one link per work, each carrying the whole citation and its
/// group: reading the links back gives the same citation, and a given group is kept.
#[test]
fn a_citation_renders_one_link_per_work() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let add = |title: &str, family: &str, year: i64| {
        let mut fields = serde_json::Map::new();
        fields.insert("title".into(), json!(title));
        fields.insert("year".into(), json!(year));
        fields.insert("authors".into(), json!([{"family": family, "given": "A."}]));
        store.insert_source(SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap().id
    };
    let (doe, roe) = (add("Sleep", "Doe", 2020), add("Memory", "Roe", 2021));
    let plugins = Plugins::new(vec![key_citations::plugin()], Host::new(store));
    let items = json!([{"id": doe}, {"id": roe, "locator": "4"}]);
    let out = plugins.dispatch("store_cite_render", &json!({"citations": [{"items": items, "group": "g7"}], "bibliography": false})).unwrap().unwrap();
    let c = &out["citations"][0];
    assert_eq!(c["group"], "g7");
    let pieces: Vec<key_cite::links::pieces::Piece> = serde_json::from_value(c["pieces"].clone()).unwrap();
    assert_eq!(pieces.len(), 2, "{c}");
    assert_eq!(key_cite::links::pieces::to_text(&pieces), c["text"].as_str().unwrap());
    // The style orders the works (here by title): each link's text is its own work's.
    for p in &pieces {
        let title = if p.works == [0] { "Sleep" } else { "Memory, 2021, p. 4" };
        assert!(p.text.contains(title), "{pieces:?}");
    }
    let seen: Vec<_> = pieces.iter().map(|p| key_cite::links::pieces::Seen { href: p.href.clone().unwrap(), text: p.text.clone(), between: Some(String::new()) }).collect();
    let groups = key_cite::links::pieces::reconcile(&seen);
    assert_eq!(groups.len(), 1);
    assert_eq!(serde_json::json!(groups[0].items), items);
    // Written by the module for writers outside Key (the browser extension, the clipboard).
    let out = plugins.dispatch("store_cite_render", &json!({"citations": [{"items": items, "group": "g7"}], "bibliography": false, "as": ["html", "markdown"]})).unwrap().unwrap();
    let w = &out["citations"][0]["written"];
    assert_eq!(w["html"].as_str().unwrap(), key_cite::links::pieces::to_html(&pieces));
    assert_eq!(w["markdown"].as_str().unwrap().matches("](key://source/").count(), 2, "{w}");
    assert!(plugins.dispatch("store_cite_render", &json!({"citations": [{"items": items}], "as": ["rtf"]})).unwrap().is_err());
    // Read back by the action writers outside Key call: one citation.
    let links: Vec<_> = pieces.iter().enumerate().map(|(i, p)| json!({"href": p.href, "text": p.text, "between": if i == 0 { serde_json::Value::Null } else { json!("") }})).collect();
    let read = plugins.dispatch("store_cite_group", &json!({"links": links})).unwrap().unwrap();
    assert_eq!(read["groups"].as_array().unwrap().len(), 1, "{read}");
    assert_eq!((read["groups"][0]["group"].as_str(), read["groups"][0]["links"].clone()), (Some("g7"), json!([0, 1])));
}
