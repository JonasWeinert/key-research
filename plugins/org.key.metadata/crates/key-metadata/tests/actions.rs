//! org.key.metadata's typed actions, prepared from its manifest: the cases key-actions'
//! library_lookups.rs, library_entities.rs and library_hygiene.rs held before the move.
use key_plugin::{PrepareError, prepare};
use serde_json::{Value, json};

fn call(name: &str, args: &Value) -> key_plugin::Prepared {
    let mut params = args.clone();
    params["workspaceId"] = json!("one");
    prepare(&[key_metadata::plugin()], name, params).expect("a metadata action").unwrap_or_else(|e| panic!("{name}: {e:?}"))
}

fn refused(name: &str, args: Value) -> bool {
    let mut params = args;
    params["workspaceId"] = json!("one");
    matches!(prepare(&[key_metadata::plugin()], name, params), Some(Err(PrepareError::Invalid(_))))
}

#[test]
fn actions_prepare_their_exact_commands_and_arguments() {
    for (name, command, args) in [
        ("metadata.enrich", "store_enrich", json!({"ids":["b","a","b"]})),
        ("metadata.enrich", "store_enrich", json!({"ids":[]})),
        ("metadata.metrics.get", "metadata_refresh_source", json!({"id":"s"})),
        ("metadata.metrics.get", "metadata_refresh_source", json!({"id":"p","force":null})),
        ("metadata.metrics.get", "metadata_refresh_source", json!({"id":"s","force":true})),
        ("metadata.person.refresh", "metadata_refresh_person", json!({"id":"p"})),
        ("metadata.person.refresh", "metadata_refresh_person", json!({"id":"p","force":true})),
        ("metadata.venue.refresh", "metadata_refresh_venue", json!({"id":"v","force":null})),
        ("metadata.citationsByYear.get", "store_openalex_extra", json!({"kind":"source","id":"s"})),
        ("metadata.preview", "store_refresh_metadata", json!({"ids":[]})),
        ("metadata.apply", "store_apply_metadata", json!({"items":[{"id":"a","fields":{"abstract":null,"year":2026}}]})),
        (
            "metadata.published.add",
            "store_add_published",
            json!({"id":"a","published":{"doi":"10.1234/p","title":null,"venue":"Journal","year":2026,"sourceId":null}}),
        ),
        ("metadata.retraction.list", "store_retractions", json!({})),
        ("metadata.retraction.markSeen", "store_retractions_seen", json!({})),
        ("metadata.retraction.dismiss", "store_retraction_dismiss", json!({"ids":["a"],"dismissed":false})),
        ("metadata.retraction.dismiss", "store_retraction_dismiss", json!({"ids":[],"dismissed":null})),
        ("metadata.retraction.check", "store_retraction_check", json!({"ids":[]})),
        ("metadata.retraction.check", "store_retraction_check", json!({"ids":null})),
        ("metadata.retraction.check", "store_retraction_check", json!({})),
    ] {
        let prepared = call(name, &args);
        assert_eq!(prepared.workspace_id, "one");
        assert_eq!(prepared.command, command, "{name}");
        assert_eq!(prepared.args, args, "{name}");
    }
}

#[test]
fn actions_refuse_invalid_and_open_envelopes() {
    for (name, args) in [
        ("metadata.enrich", json!({"ids":[3]})),
        ("metadata.enrich", json!({"ids":[],"current":true})),
        ("metadata.metrics.get", json!({})),
        ("metadata.metrics.get", json!({"kind":3,"id":"s"})),
        ("metadata.metrics.get", json!({"id":"s","force":1})),
        ("metadata.person.refresh", json!({"id":"p","kind":"venue"})),
        ("metadata.venue.refresh", json!({"id":"v","force":1})),
        ("metadata.citationsByYear.get", json!({"kind":"topic","id":"t"})),
        ("metadata.citationsByYear.get", json!({"id":"t"})),
        ("metadata.apply", json!({"items":[{"id":"a","fields":null}]})),
        ("metadata.apply", json!({"items":[{"id":"a","fields":{},"selected":true}]})),
        ("metadata.published.add", json!({"id":"a","published":{"doi":"10.1/p","year":1.5}})),
        ("metadata.published.add", json!({"id":"a","published":{"doi":"10.1/p","url":"https://example.test"}})),
        ("metadata.retraction.check", json!({"ids":"all"})),
        ("metadata.retraction.dismiss", json!({"ids":[],"dismissed":"false"})),
    ] {
        assert!(refused(name, args.clone()), "{name} {args}");
    }
    for name in ["metadata.retraction.list", "metadata.retraction.markSeen", "metadata.retraction.check"] {
        assert!(matches!(prepare(&[key_metadata::plugin()], name, json!({"workspaceId":"all"})), Some(Err(PrepareError::Invalid(_)))), "{name}");
    }
}
