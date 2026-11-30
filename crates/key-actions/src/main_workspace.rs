//! Main owns the registry cache and native menu plumbing; Rust owns the typed inputs.
//! Preparing these calls never executes them through the desktop action runner.
use crate::{
    ActionError, Catalogue, ErrorCode, PreparedCall, Target, VERSION,
    desktop::{Definition, input, spec},
};
use serde_json::{Value, json};

input!(WorkspaceInfo, info, "workspace_info", {});
input!(WorkspaceRename, rename, "workspace_rename", { pub name: String, });

fn info_schema() -> Value {
    json!({"type":"object","properties":{"id":{"type":"string"},"name":{"type":"string"},"root":{"type":"string"},"icon":{"type":["string","null"]},"color":{"type":["string","null"]}},"required":["id","name","root"]})
}
fn definitions() -> Vec<Definition> {
    let mut result = info_schema();
    result["type"] = json!(["object", "null"]);
    let mut info_spec = spec(
        "workspace.info",
        "Get workspace identity",
        "Read the named workspace's stored identity; null when it is not initialized. Does not create or focus a window.",
        false,
        json!({}),
        &[],
        result,
    );
    info_spec.target = Target::Main;
    let mut rename_spec = spec(
        "workspace.rename",
        "Rename workspace",
        "Rename the named workspace through the existing serialized registry operation, then refresh workspace menus and the launcher. The folder stays in place.",
        true,
        json!({"name":{"type":"string"}}),
        &["name"],
        info_schema(),
    );
    rename_spec.target = Target::Main;
    vec![
        Definition {
            spec: info_spec,
            command: "workspace_info",
            prepare: info,
        },
        Definition {
            spec: rename_spec,
            command: "workspace_rename",
            prepare: rename,
        },
    ]
}

pub fn main_catalogue() -> Catalogue {
    Catalogue {
        version: VERSION,
        actions: definitions().into_iter().map(|d| d.spec).collect(),
    }
}
pub fn prepare_main(name: &str, params: Value) -> Result<PreparedCall, ActionError> {
    let definition = definitions()
        .into_iter()
        .find(|d| d.spec.name == name)
        .ok_or_else(|| ActionError::new(name, ErrorCode::UnknownAction, "No such main action"))?;
    (definition.prepare)(params)
        .map_err(|message| ActionError::new(name, ErrorCode::InvalidParams, message))
}
