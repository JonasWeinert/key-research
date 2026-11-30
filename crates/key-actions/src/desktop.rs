use crate::{ActionError, Catalogue, ErrorCode, Spec, Target, VERSION};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

/// An explicitly named workspace, never the aggregate "all" scope or focused window.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(try_from = "String", into = "String")]
pub struct WorkspaceId(String);
impl TryFrom<String> for WorkspaceId {
    type Error = String;
    fn try_from(id: String) -> Result<Self, String> {
        if id.trim().is_empty() || id == "all" {
            return Err("workspaceId must name one workspace".into());
        }
        Ok(Self(id))
    }
}
impl From<WorkspaceId> for String {
    fn from(id: WorkspaceId) -> Self {
        id.0
    }
}
impl WorkspaceId {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PreparedCall {
    pub workspace_id: String,
    pub command: &'static str,
    pub args: Value,
}
impl PreparedCall {
    pub(crate) fn new(workspace: WorkspaceId, command: &'static str, args: Value) -> Self {
        Self {
            workspace_id: workspace.into(),
            command,
            args,
        }
    }
}

pub(crate) struct Definition {
    pub spec: Spec,
    pub command: &'static str,
    pub prepare: fn(Value) -> Result<PreparedCall, String>,
}
// Validate closed typed envelopes while retaining the original JSON. In particular,
// omission, null and false must reach each existing host handler unchanged.
macro_rules! input {
    ($name:ident, $run:ident, $command:literal, {$($fields:tt)*}) => {
        #[derive(Debug, serde::Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        #[allow(dead_code)]
        pub struct $name { pub workspace_id: $crate::WorkspaceId, $($fields)* }
        pub fn $run(mut params: serde_json::Value) -> Result<$crate::PreparedCall, String> {
            let input: $name = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
            params.as_object_mut().unwrap().remove("workspaceId");
            Ok($crate::PreparedCall::new(input.workspace_id, $command, params))
        }
    }
}
pub(crate) use input;
pub(crate) fn typed<T: DeserializeOwned>(
    params: Value,
    run: fn(T) -> PreparedCall,
) -> Result<PreparedCall, String> {
    serde_json::from_value(params)
        .map(run)
        .map_err(|error| error.to_string())
}
pub(crate) fn spec(
    name: &str,
    title: &str,
    description: &str,
    mutates: bool,
    properties: Value,
    required: &[&str],
    result: Value,
) -> Spec {
    let mut props = properties.as_object().cloned().unwrap_or_default();
    props.insert("workspaceId".into(), json!({"type":"string", "pattern":"\\S", "not":{"const":"all"}, "description":"The explicit workspace id; never the aggregate all scope"}));
    let required: Vec<&str> = std::iter::once("workspaceId")
        .chain(required.iter().copied())
        .collect();
    Spec {
        name: name.into(),
        title: title.into(),
        description: description.into(),
        kinds: vec!["library".into()],
        mutates,
        destructive: crate::is_destructive(name),
        params: json!({"type":"object", "properties":props, "required":required, "additionalProperties":false}),
        result,
        contexts: vec!["workspace".into()],
        target: Target::Desktop,
    }
}
fn definitions() -> Vec<Definition> {
    let mut definitions = crate::library::definitions();
    definitions.extend(crate::mutations::definitions());
    definitions.extend(crate::notes::definitions());
    definitions.extend(crate::queries::definitions());
    definitions.extend(crate::control::definitions());
    definitions.extend(crate::hygiene::definitions());
    definitions.extend(crate::tags::definitions());
    definitions.extend(crate::reading::definitions());
    definitions.extend(crate::properties::definitions());
    definitions.extend(crate::formulas::definitions());
    definitions.extend(crate::lookups::definitions());
    definitions.extend(crate::fill_recipes::definitions());
    definitions.extend(crate::fill_runs::definitions());
    definitions.extend(crate::fill_cells::definitions());
    definitions.extend(crate::links::definitions());
    definitions.extend(crate::projects::definitions());
    definitions.extend(crate::records::definitions());
    definitions.extend(crate::analysis::definitions());
    definitions.extend(crate::settings::definitions());
    definitions.extend(crate::property_fill::definitions());
    definitions.extend(crate::entities::definitions());
    definitions.extend(crate::documents::definitions());
    definitions.extend(crate::databases::definitions());
    // Item 13: files, terminal, media, import and citations.
    definitions.extend(crate::files::definitions());
    definitions.extend(crate::folders::definitions());
    definitions.extend(crate::export::definitions());
    definitions.extend(crate::media::definitions());
    definitions.extend(crate::biblio::definitions());
    definitions.extend(crate::cite::definitions());
    definitions.extend(crate::managers::definitions());
    // Item 15: canvases, source details and reviews.
    definitions.extend(crate::canvases::definitions());
    definitions.extend(crate::source_details::definitions());
    definitions.extend(crate::reviews::definitions());
    // Item 12: the selection inbox, search everywhere and scholarly lookups.
    definitions.extend(crate::inbox::definitions());
    definitions.extend(crate::find::definitions());
    definitions.extend(crate::scheduler::definitions());
    // K2: plugin data, owned by the kernel.
    definitions.extend(crate::plugin_data::definitions());
    definitions
}
pub fn desktop_catalogue() -> Catalogue {
    Catalogue {
        version: VERSION,
        actions: definitions().into_iter().map(|d| d.spec).collect(),
    }
}
/// Transport scheduling metadata, not another TS-maintained action/command map.
pub fn desktop_routes() -> std::collections::BTreeMap<String, &'static str> {
    definitions()
        .into_iter()
        .map(|d| (d.spec.name, d.command))
        .collect()
}

/// Validate typed inputs before dispatching anything. There is no arbitrary command action.
/// A call with no caller identity: actions that run as a plugin fail (see `prepare_as`).
pub fn prepare(name: &str, params: Value) -> Result<PreparedCall, ActionError> {
    prepare_as(name, params, None)
}

/// `prepare` with the plugin the call runs as, which main or the kernel stamps from the
/// caller's identity (never the client). Actions that run as a plugin need one and get it
/// as `callerPlugin`; other actions ignore it.
pub fn prepare_as(
    name: &str,
    params: Value,
    caller: Option<&crate::plugin_data::PluginCaller>,
) -> Result<PreparedCall, ActionError> {
    let name = crate::resolve_alias(name);
    let mut call = prepare_unstamped(name, params)?;
    if crate::plugin_data::needs_plugin_caller(name) {
        let caller = caller.ok_or_else(|| {
            ActionError::new(
                name,
                ErrorCode::InvalidParams,
                "This action runs as a plugin, and no plugin called it",
            )
        })?;
        if let Some(args) = call.args.as_object_mut() {
            args.insert(
                crate::plugin_data::CALLER_ARG.into(),
                Value::String(caller.as_str().into()),
            );
        }
    }
    Ok(call)
}

fn prepare_unstamped(name: &str, params: Value) -> Result<PreparedCall, ActionError> {
    let definition = definitions()
        .into_iter()
        .find(|d| d.spec.name == name)
        .ok_or_else(|| {
            ActionError::new(name, ErrorCode::UnknownAction, "No such desktop action")
        })?;
    (definition.prepare)(params)
        .map_err(|message| ActionError::new(name, ErrorCode::InvalidParams, message))
}
