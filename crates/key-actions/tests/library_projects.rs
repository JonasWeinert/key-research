use key_actions::{ErrorCode, prepare};
use serde_json::{Value, json};
fn params(mut args: Value) -> Value {
    args["workspaceId"] = json!("one");
    args
}
#[test]
fn projects_preserve_names_ids_and_explicit_membership() {
    for (name, command, args) in [
        ("library.project.list", "workspace_projects", json!({})),
        (
            "library.project.create",
            "workspace_create_project",
            json!({"name":"  Research α  "}),
        ),
        (
            "library.project.setMembership",
            "workspace_set_project_membership",
            json!({"projectId":"p","recordId":"r","present":true}),
        ),
        (
            "library.project.setMembership",
            "workspace_set_project_membership",
            json!({"projectId":"p","recordId":"r","present":false}),
        ),
    ] {
        let call = prepare(name, params(args.clone())).unwrap();
        assert_eq!(call.workspace_id, "one");
        assert_eq!(call.command, command);
        assert_eq!(call.args, args);
    }
}
#[test]
fn projects_reject_implicit_workspaces_and_incomplete_or_open_envelopes() {
    for (name, args) in [
        ("library.project.list", json!({"current":true})),
        ("library.project.create", json!({})),
        ("library.project.create", json!({"name":null})),
        (
            "library.project.create",
            json!({"name":"Research","folder":"/tmp/other"}),
        ),
        (
            "library.project.setMembership",
            json!({"projectId":"p","recordId":"r"}),
        ),
        (
            "library.project.setMembership",
            json!({"projectId":"p","recordId":"r","present":null}),
        ),
        (
            "library.project.setMembership",
            json!({"projectId":"p","recordId":"r","present":1}),
        ),
        (
            "library.project.setMembership",
            json!({"projectId":"p","recordId":7,"present":true}),
        ),
        (
            "library.project.setMembership",
            json!({"projectId":"p","recordId":"r","present":true,"all":true}),
        ),
    ] {
        assert_eq!(
            prepare(name, params(args)).unwrap_err().code,
            ErrorCode::InvalidParams
        );
    }
    for workspace in [Value::Null, json!(""), json!("  "), json!("all"), json!(1)] {
        assert_eq!(
            prepare("library.project.list", json!({"workspaceId":workspace}))
                .unwrap_err()
                .code,
            ErrorCode::InvalidParams
        );
    }
}
#[test]
fn projects_advertise_closed_schemas_and_existing_route_mutation_semantics() {
    let catalogue = key_actions::desktop_catalogue();
    catalogue.validate().unwrap();
    let specs: Vec<_> = catalogue
        .actions
        .iter()
        .filter(|s| s.name.starts_with("library.project."))
        .collect();
    assert_eq!(specs.len(), 3);
    for spec in specs {
        assert_eq!(spec.mutates, spec.name != "library.project.list");
        assert_eq!(spec.params["additionalProperties"], false);
        assert_eq!(spec.params["required"][0], "workspaceId");
    }
}
