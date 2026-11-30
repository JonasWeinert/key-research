mod common;
use common::{exact, rejected};
use key_actions::prepare;
use serde_json::json;

#[test]
fn citation_actions_prepare_exact_existing_commands() {
    exact(&[
        (
            "library.cite.render",
            "store_cite_render",
            json!({"citations":[{"items":[{"id":"s","locator":"4"}]}],"bibliography":false}),
        ),
        (
            "library.cite.render",
            "store_cite_render",
            json!({"ids":["s"],"style":"apa","locale":null}),
        ),
        (
            "library.cite.attribution",
            "store_cite_attribution",
            json!({"id":"s","page":"4"}),
        ),
        (
            "library.cite.items",
            "store_cite_items",
            json!({"ids":["s"]}),
        ),
        ("library.cite.styles", "store_cite_styles", json!({})),
        (
            "library.cite.installStyle",
            "store_cite_style_install",
            json!({"url":"apa"}),
        ),
        (
            "library.cite.removeStyle",
            "store_cite_style_remove",
            json!({"id":"apa"}),
        ),
        (
            "library.cite.check",
            "store_cite_check",
            json!({"citations":[{"items":[{"id":"s"}]}],"bibliographyIds":null}),
        ),
        ("library.cite.citedIn", "store_cited_in", json!({"id":"s"})),
    ]);
}

#[test]
fn citation_links_carry_the_explicit_workspace_to_the_handler() {
    let call = prepare(
        "library.cite.resolve",
        json!({"workspaceId":"one","url":"key://cite/doi%3A10.1%2Fx"}),
    )
    .unwrap();
    assert_eq!(
        (call.command, call.args),
        (
            "store_cite_resolve",
            json!({"url":"key://cite/doi%3A10.1%2Fx","workspaceId":"one"})
        )
    );
    let call = prepare(
        "library.cite.links",
        json!({"workspaceId":"one","citations":[{"items":[{"id":"s"}]}]}),
    )
    .unwrap();
    assert_eq!(
        call.args,
        json!({"citations":[{"items":[{"id":"s"}]}],"workspaceId":"one"})
    );
    // Rendering adds public links only when asked, for the action's own workspace.
    let with = prepare(
        "library.cite.render",
        json!({"workspaceId":"one","ids":["s"],"links":true}),
    )
    .unwrap();
    assert_eq!(with.args, json!({"ids":["s"],"workspaceId":"one"}));
    let without = prepare(
        "library.cite.render",
        json!({"workspaceId":"one","ids":["s"],"links":false}),
    )
    .unwrap();
    assert_eq!(without.args, json!({"ids":["s"]}));
}

#[test]
fn citation_actions_reject_open_inputs() {
    rejected(&[
        ("library.cite.render", json!({"workspace":"other"})),
        ("library.cite.resolve", json!({})),
        ("library.cite.links", json!({"citations":{}})),
        ("library.cite.attribution", json!({"page":"1"})),
        ("library.cite.installStyle", json!({"file":"/x.csl"})),
        ("library.cite.check", json!({"citations":"s"})),
    ]);
    // The workspace cannot be smuggled in twice.
    assert!(
        prepare(
            "library.cite.links",
            json!({"workspaceId":"one","citations":[],"workspace":"two"})
        )
        .is_err()
    );
}
