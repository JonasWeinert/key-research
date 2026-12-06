//! org.key.discovery's action prepares its command, which asks OpenAlex through the host's
//! `web.openalex` seam and answers with the network around the seeds.
use key_plugin::{Host, Plugins, ServiceError, Store};
use serde_json::{Value as Json, json};
use std::sync::{Arc, Mutex};

#[test]
fn the_network_action_reaches_openalex_through_the_seam() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    let mut fields = serde_json::Map::new();
    fields.insert("title".into(), json!("Seed"));
    fields.insert("openalexId".into(), json!("W9001"));
    let seed = store.insert_source(key_store::SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap().id;
    let asked: Arc<Mutex<Vec<String>>> = Arc::default();
    let log = asked.clone();
    let openalex = Arc::new(move |method: &str, args: &Json| -> Result<Json, ServiceError> {
        assert_eq!((method, args["path"].as_str()), ("get", Some("works")));
        let filter = args["params"].as_array().unwrap().iter().find(|p| p[0] == "filter").map(|p| p[1].as_str().unwrap().to_string()).unwrap();
        log.lock().unwrap().push(filter.clone());
        let work = |id: &str, refs: &[&str]| json!({"id": format!("https://openalex.org/{id}"), "display_name": format!("Work {id}"), "publication_year": 2020, "cited_by_count": 3, "referenced_works": refs.iter().map(|r| format!("https://openalex.org/{r}")).collect::<Vec<_>>()});
        Ok(match filter.as_str() {
            "openalex:W9001" => json!({"results": [work("W9001", &["W9002"])]}),
            "openalex:W9002" => json!({"results": [work("W9002", &[])]}),
            _ => json!({"results": []}),
        })
    });
    let plugins = Plugins::new(vec![key_discovery::plugin()], Host::new(store.clone()).provide("web.openalex", openalex));
    let call = plugins.prepare("library.source.network", json!({"workspaceId": "one", "seeds": [seed], "direction": "backward"})).unwrap().unwrap();
    assert_eq!(call.command, "discovery_network");
    let answer = plugins.dispatch("discovery_network", &json!({"seeds": [seed], "direction": "backward", "depth": 1})).unwrap().unwrap();
    let ids: Vec<&str> = answer["nodes"].as_array().unwrap().iter().map(|n| n["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["W9001", "W9002"]);
    assert_eq!((answer["nodes"][0]["sourceId"].as_str(), answer["nodes"][1]["citedBy"].as_i64()), (Some(seed.as_str()), Some(3)));
    assert_eq!(answer["edges"], json!([{"from": "W9001", "to": "W9002"}]));
    assert_eq!(*asked.lock().unwrap(), ["openalex:W9001", "openalex:W9002"]);
}
