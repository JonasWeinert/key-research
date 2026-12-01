//! Relevance is intersected with a session grant. It never grants authority.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum View {
    Home,
    Library,
    Database,
    Source,
    Note,
    Document,
    Files,
    Terminal,
    Agent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Selection {
    pub resource_ids: Vec<String>,
    pub text: Option<String>,
}
impl Selection {
    pub fn is_empty(&self) -> bool {
        self.resource_ids.iter().all(|id| id.trim().is_empty())
            && self.text.as_ref().is_none_or(|text| text.trim().is_empty())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Context {
    pub workspace_id: Option<String>,
    pub view: View,
    pub document_kind: Option<String>,
    pub active_resource_id: Option<String>,
    pub selection: Option<Selection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window_id: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    pub workspace_id: String,
    /// Action names as B2 grants them: exact, `namespace.*`, or `*` for every action.
    pub actions: BTreeSet<String>,
    pub allow_mutations: bool,
}
impl Grant {
    pub fn allows(&self, action: &str) -> bool {
        self.actions.iter().any(|pattern| {
            pattern == "*"
                || pattern == action
                || pattern
                    .strip_suffix('*')
                    .is_some_and(|prefix| prefix.ends_with('.') && action.starts_with(prefix))
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Target {
    Desktop,
    Office,
    Main,
    Renderer,
}

/// B1/B2 action discovery, also accepting the original unfederated Office shape.
/// No action names, schema descriptions or categories are used as heuristics.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActionSpec {
    pub name: String,
    pub title: String,
    pub description: String,
    pub kinds: Vec<String>,
    pub mutates: bool,
    /// B1's `destructive` fact: B2 asks before every such call unless pre-approved.
    #[serde(default, skip_serializing_if = "is_false")]
    pub destructive: bool,
    pub params: Value,
    pub result: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contexts: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<Target>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub requires_selection: bool,
}
fn is_false(value: &bool) -> bool {
    !value
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Discovery {
    pub version: u32,
    pub actions: Vec<ActionSpec>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Tool {
    pub name: String,
    pub title: String,
    pub description: String,
    pub input_schema: Value,
    pub output_schema: Value,
    pub annotations: ToolAnnotations,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToolAnnotations {
    pub read_only_hint: bool,
}

impl Discovery {
    pub fn validate(&self) -> Result<(), String> {
        if self.version != 1 {
            return Err("Unsupported action discovery version".into());
        }
        let mut names = BTreeSet::new();
        for action in &self.actions {
            if action.name.is_empty()
                || action.name.len() > 128
                || !action
                    .name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                || !names.insert(&action.name)
            {
                return Err("Invalid or duplicate action name".into());
            }
            if action.params.get("type").and_then(Value::as_str) != Some("object")
                || !action.result.is_object()
            {
                return Err(format!("Invalid discovery schemas for {}", action.name));
            }
        }
        Ok(())
    }
}

pub fn select_tools(
    discovery: &Discovery,
    context: &Context,
    grant: &Grant,
) -> Result<Vec<Tool>, String> {
    discovery.validate()?;
    if grant.workspace_id.trim().is_empty()
        || grant.workspace_id == "all"
        || context.workspace_id.as_deref() != Some(grant.workspace_id.as_str())
    {
        return Ok(vec![]);
    }
    Ok(discovery
        .actions
        .iter()
        .filter(|action| {
            if !grant.allows(&action.name) || (action.mutates && !grant.allow_mutations) {
                return false;
            }
            // B2 contexts describe scope as well as specific views. A workspace
            // action can be relevant across the app; a window action needs a
            // concrete window. Unknown scope names grant no visibility.
            let view = match context.view {
                View::Home => "home",
                View::Library => "library",
                View::Database => "database",
                View::Source => "source",
                View::Note => "note",
                View::Document => "document",
                View::Files => "files",
                View::Terminal => "terminal",
                View::Agent => "agent",
            };
            let relevant = match &action.contexts {
                Some(scopes) => scopes.iter().any(|scope| match scope.as_str() {
                    "workspace" => true, // workspace identity was checked above
                    "window" => context
                        .window_id
                        .is_some_and(|id| id > 0 && id <= crate::protocol::MAX_SAFE_ID),
                    "selection" => context.selection.as_ref().is_some_and(|s| !s.is_empty()),
                    scope => scope == view,
                }),
                None => {
                    context.view == View::Document
                        && !action.kinds.is_empty()
                        && action
                            .kinds
                            .iter()
                            .all(|kind| matches!(kind.as_str(), "docx" | "pptx"))
                }
            };
            let document_matches = context.view == View::Document
                && context
                    .active_resource_id
                    .as_ref()
                    .is_some_and(|id| !id.trim().is_empty())
                && context
                    .document_kind
                    .as_ref()
                    .is_some_and(|kind| action.kinds.contains(kind));
            let kind_matches = match action.target {
                Some(Target::Office) => document_matches,
                Some(Target::Desktop | Target::Main) => {
                    action.kinds.is_empty() || action.kinds.iter().all(|kind| kind == "library")
                }
                Some(Target::Renderer) => action.kinds.is_empty(),
                None => action.kinds.is_empty() || document_matches,
            };
            relevant
                && kind_matches
                && (!action.requires_selection
                    || context.selection.as_ref().is_some_and(|s| !s.is_empty()))
        })
        .map(|action| Tool {
            name: action.name.clone(),
            title: action.title.clone(),
            description: action.description.clone(),
            input_schema: action.params.clone(),
            output_schema: action.result.clone(),
            annotations: ToolAnnotations {
                read_only_hint: !action.mutates,
            },
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn fixture() -> Discovery {
        serde_json::from_str(include_str!("../tests/fixtures/discovery.json")).unwrap()
    }
    pub fn context(view: View) -> Context {
        Context {
            workspace_id: Some("workspace-a".into()),
            view,
            document_kind: Some("docx".into()),
            active_resource_id: Some("doc-7".into()),
            selection: None,
            window_id: None,
        }
    }
    fn grant(discovery: &Discovery) -> Grant {
        Grant {
            workspace_id: "workspace-a".into(),
            actions: discovery.actions.iter().map(|a| a.name.clone()).collect(),
            allow_mutations: true,
        }
    }
    #[test]
    fn tools_grant_patterns_and_destructive_fact() {
        let mut discovery = fixture();
        let mut grant = grant(&discovery);
        grant.actions = ["*".to_string()].into();
        let all = select_tools(&discovery, &context(View::Document), &grant)
            .unwrap()
            .len();
        assert!(all > 0);
        let first = discovery.actions[0].name.clone();
        let namespace = format!("{}.*", first.split('.').next().unwrap());
        grant.actions = [namespace].into();
        assert!(
            select_tools(&discovery, &context(View::Document), &grant)
                .unwrap()
                .iter()
                .any(|tool| tool.name == first)
        );
        for pattern in ["", "doc*", ".*", "x.*"] {
            grant.actions = [pattern.to_string()].into();
            assert!(!grant.allows(&first), "{pattern}");
        }
        discovery.actions[0].destructive = true;
        let round: Discovery =
            serde_json::from_value(serde_json::to_value(&discovery).unwrap()).unwrap();
        assert!(round.actions[0].destructive);
    }
    #[test]
    fn tools_cover_every_view_and_preserve_office_schema() {
        let discovery = fixture();
        let grant = grant(&discovery);
        for view in [
            View::Home,
            View::Library,
            View::Database,
            View::Source,
            View::Note,
            View::Document,
            View::Files,
            View::Terminal,
            View::Agent,
        ] {
            let tools = select_tools(&discovery, &context(view), &grant).unwrap();
            let names: Vec<_> = tools.iter().map(|t| t.name.as_str()).collect();
            assert_eq!(
                names,
                match view {
                    View::Document => vec!["document.outline", "text.insert"],
                    View::Library | View::Source => vec!["library.list"],
                    _ => vec!["workspace.info"],
                }
            );
        }
        let tools = select_tools(&discovery, &context(View::Document), &grant).unwrap();
        assert_eq!(tools[1].input_schema, discovery.actions[1].params);
        assert_eq!(tools[1].output_schema, discovery.actions[1].result);
        assert!(!tools[1].annotations.read_only_hint);
        assert!(tools[0].annotations.read_only_hint);
    }
    #[test]
    fn tools_require_workspace_grants_kind_and_resource() {
        let discovery = fixture();
        let mut grant = grant(&discovery);
        let mut context = context(View::Document);
        context.workspace_id = None;
        assert!(
            select_tools(&discovery, &context, &grant)
                .unwrap()
                .is_empty()
        );
        context.workspace_id = Some("workspace-b".into());
        assert!(
            select_tools(&discovery, &context, &grant)
                .unwrap()
                .is_empty()
        );
        context.workspace_id = Some("workspace-a".into());
        context.document_kind = Some("unknown".into());
        assert!(
            select_tools(&discovery, &context, &grant)
                .unwrap()
                .is_empty()
        );
        context.document_kind = Some("docx".into());
        context.active_resource_id = None;
        assert!(
            select_tools(&discovery, &context, &grant)
                .unwrap()
                .is_empty()
        );
        context.active_resource_id = Some("doc-7".into());
        grant.allow_mutations = false;
        assert_eq!(select_tools(&discovery, &context, &grant).unwrap().len(), 1);
        grant.actions.clear();
        assert!(
            select_tools(&discovery, &context, &grant)
                .unwrap()
                .is_empty()
        );
        grant.workspace_id = "all".into();
        context.workspace_id = Some("all".into());
        grant.actions.insert("document.outline".into());
        assert!(
            select_tools(&discovery, &context, &grant)
                .unwrap()
                .is_empty()
        );
    }
    #[test]
    fn tools_selection_is_required_and_unclassified_actions_stay_hidden() {
        let discovery = fixture();
        let grant = grant(&discovery);
        let mut context = context(View::Source);
        assert_eq!(select_tools(&discovery, &context, &grant).unwrap().len(), 1);
        context.selection = Some(Selection {
            resource_ids: vec![],
            text: Some("  ".into()),
        });
        assert_eq!(select_tools(&discovery, &context, &grant).unwrap().len(), 1);
        context
            .selection
            .as_mut()
            .unwrap()
            .resource_ids
            .push("annotation-1".into());
        assert_eq!(select_tools(&discovery, &context, &grant).unwrap().len(), 2);
        assert!(
            !select_tools(&discovery, &context, &grant)
                .unwrap()
                .iter()
                .any(|t| t.name == "unclassified.run")
        );
    }
    #[test]
    fn tools_reject_ambiguous_discovery_and_unknown_context() {
        let mut discovery = fixture();
        discovery.actions.push(discovery.actions[0].clone());
        assert!(select_tools(&discovery, &context(View::Document), &grant(&discovery)).is_err());
        discovery.actions.pop();
        discovery.version = 2;
        assert!(discovery.validate().is_err());
        discovery.version = 1;
        discovery.actions[0].params = json!({"type":"string"});
        assert!(discovery.validate().is_err());
        assert!(serde_json::from_value::<View>(json!("unknown")).is_err());
    }
    #[test]
    fn tools_consume_actual_b2_scope_contexts_targets_and_library_kinds() {
        let value: Value =
            serde_json::from_str(include_str!("../tests/fixtures/b2-discovery.json")).unwrap();
        let discovery: Discovery = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(serde_json::to_value(&discovery).unwrap(), value);
        let grant = grant(&discovery);
        let mut ctx = context(View::Library);
        let names = |ctx: &Context| {
            select_tools(&discovery, ctx, &grant)
                .unwrap()
                .into_iter()
                .map(|tool| tool.name)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            names(&ctx),
            [
                "library.source.get",
                "library.source.selection",
                "workspace.info"
            ]
        );
        ctx.window_id = Some(3);
        assert_eq!(names(&ctx).last().unwrap(), "ui.tab.open");
        ctx.window_id = Some(0);
        assert_eq!(names(&ctx).len(), 3);
        ctx.view = View::Document;
        assert_eq!(names(&ctx).len(), 3);
        ctx.workspace_id = Some("other".into());
        assert!(names(&ctx).is_empty());
    }
}
