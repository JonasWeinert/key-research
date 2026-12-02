// The library's typed actions, moved with their commands from key-actions (whose tests these
// were): each is prepared against this package's manifest.
mod common;
use common::{ErrorCode, prepare};
use serde_json::{Value, json};
fn call(name: &str, args: Value) -> common::Prepared {
    let mut params = args.clone();
    params["workspaceId"] = json!("one");
    let result = prepare(name, params).unwrap();
    assert_eq!(result.workspace_id, "one");
    assert_eq!(result.args, args);
    result
}
#[test]
fn queries_preserve_every_legacy_filter_sort_and_explicit_default() {
    let args = json!({"collectionId":null,"tag":"reading/methods","tagExact":false,"kind":null,
        "itemType":"article","scope":"starred","ids":["b","a","b"],"text":"sleep",
        "yearFrom":1900,"yearTo":2026,"sort":"year","descending":false,
        "sorts":[{"field":"property:Rating","descending":true},{"field":"title"}],
        "group":"property:Status","offset":40,"limit":0,
        "filters":[{"field":"any","value":"","negate":false,"any":[
            {"field":"property","value":"3","op":"gte","key":"Rating","valueType":"number"},
            {"field":"year","value":"2024","op":"is","negate":true}]}]});
    assert_eq!(
        call("library.source.list", args.clone()).command,
        "store_sources"
    );
    assert_eq!(call("library.source.facets", args.clone()).command, "store_facets");
    let mut search = args;
    search["mode"] = json!("keyword");
    search["passagesPerSource"] = json!(0);
    assert_eq!(
        call("library.source.search", search).command,
        "store_search"
    );
    call("library.source.list", json!({}));
    call("library.source.search", json!({"text":""}));
}
#[test]
fn invalid_queries_fail_before_dispatch_including_nested_unknown_fields() {
    for args in [
        json!({"offset":-1}),
        json!({"limit":1.5}),
        json!({"tagExact":null}),
        json!({"descending":"false"}),
        json!({"sorts":[{"field":"title","unknown":true}]}),
        json!({"filters":[{"field":"any","value":"","any":[{"field":"year","value":"2024","bad":1}]}]}),
        json!({"filters":null}),
        json!({"ids":[1]}),
        json!({"$supersede":"query"}),
        json!({"mode":"keyword"}),
        json!({"current":true}),
    ] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare("library.source.list", params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
    for args in [
        json!({}),
        json!({"text":null}),
        json!({"text":3}),
        json!({"text":"a","passagesPerSource":-1}),
    ] {
        let mut params = args;
        params["workspaceId"] = json!("one");
        assert_eq!(
            prepare("library.source.search", params).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
}
#[test]
fn source_creation_preserves_extensible_metadata_and_requires_a_kind() {
    let args = json!({"source":{"kind":"reference","title":"","itemType":"article","creators":[{"family":"Rivera"}],
        "properties":{"Rating":0,"Done":false,"Empty":null},"collections":["parent"],"customMetadata":{"raw":[1,null]}}});
    assert_eq!(call("library.source.create", args).command, "store_create");
    for source in [json!({}), json!({"kind":null}), json!([])] {
        assert!(
            prepare(
                "library.source.create",
                json!({"workspaceId":"one","source":source})
            )
            .is_err()
        );
    }
    assert!(
        prepare(
            "library.source.create",
            json!({"workspaceId":"all","source":{"kind":"reference"}})
        )
        .is_err()
    );
}
