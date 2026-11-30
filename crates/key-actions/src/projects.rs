//! Logical workspace projects adapt key-library's existing folder and membership paths.
use crate::desktop::{Definition, input, spec};
use serde_json::json;

input!(List, list, "workspace_projects", {});
input!(Create, create, "workspace_create_project", { name: String, });
input!(Membership, membership, "workspace_set_project_membership", { project_id: String, record_id: String, present: bool, });

pub(crate) fn definitions() -> Vec<Definition> {
    let string = json!({"type":"string"});
    let project = json!({"type":"object","properties":{"id":string,"name":string,"folder":string},"required":["id","name","folder"]});
    vec![
        Definition {
            spec: spec(
                "library.projects.list",
                "List workspace projects",
                "Read projects in the existing name/id order for one explicit workspace.",
                false,
                json!({}),
                &[],
                json!({"type":"array","items":project.clone()}),
            ),
            command: "workspace_projects",
            prepare: list,
        },
        Definition {
            spec: spec(
                "library.projects.create",
                "Create workspace project",
                "Create a project and its content folder through the existing workspace validation and transaction. The workspace must already be initialized.",
                true,
                json!({"name":string}),
                &["name"],
                project,
            ),
            command: "workspace_create_project",
            prepare: create,
        },
        Definition {
            spec: spec(
                "library.projects.membership",
                "Set project membership",
                "Explicitly add or remove one workspace record from one project through the existing idempotent membership operation.",
                true,
                json!({"projectId":string,"recordId":string,"present":{"type":"boolean"}}),
                &["projectId", "recordId", "present"],
                json!({"type":"null"}),
            ),
            command: "workspace_set_project_membership",
            prepare: membership,
        },
    ]
}
