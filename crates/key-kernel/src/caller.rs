//! Callers and their grants (plugins.md §2.1, §2.7, §8). Main stamps every call with its
//! caller; a renderer, client or plugin never names itself. The kernel decides what a caller
//! may do from its grant.
use key_plugin_api::{Manifest, OsService, Permission};
use serde::{Deserialize, Serialize};
use std::fmt;

/// Who is calling. Main stamps it from the IPC sender, the authenticated token, the agent
/// session or the plugin's port.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum Caller {
    /// A window of Key: the person using it.
    Ui { window_id: u64 },
    /// A local API (REST or MCP) client, by its token's client id.
    Api { client_id: String },
    /// The `key` command-line tool: an API client.
    Cli { client_id: String },
    /// An agent session (org.key.agent), with the grant the kernel gave it when it opened.
    Agent { session_id: String },
    /// A plugin's own code (a worker, WASM instance or webview), with its manifest's grants.
    Plugin { plugin_id: String },
    /// Main's own code acting for the person (menus, deep links, residency, imports).
    Main,
}

impl Caller {
    /// Callers whose grants come from a credential: API clients, the CLI and agent sessions.
    pub fn is_external(&self) -> bool {
        matches!(self, Caller::Api { .. } | Caller::Cli { .. } | Caller::Agent { .. })
    }
    /// The person at the keyboard, through Key's own UI or main acting for them.
    pub fn is_person(&self) -> bool {
        matches!(self, Caller::Ui { .. } | Caller::Main)
    }
}

impl fmt::Display for Caller {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Caller::Ui { window_id } => write!(f, "ui:window:{window_id}"),
            Caller::Api { client_id } => write!(f, "api:client:{client_id}"),
            Caller::Cli { client_id } => write!(f, "cli:{client_id}"),
            Caller::Agent { session_id } => write!(f, "agent:session:{session_id}"),
            Caller::Plugin { plugin_id } => write!(f, "plugin:{plugin_id}"),
            Caller::Main => f.write_str("main"),
        }
    }
}

/// A caller's grant: the permission model's `actions`, `os`, `openExternalUrl`, workspace and
/// file-folder grants, as B2's clients and agent sessions hold them (`shared/local-api.ts`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    /// No action whose `mutates` fact is true.
    pub read_only: bool,
    /// Per-workspace grants; `None` is "All workspaces".
    pub workspace_ids: Option<Vec<String>>,
    /// `actions {patterns}`: exact names, `namespace.*` or `*`; `None` is every action.
    pub action_names: Option<Vec<String>>,
    /// Destructive actions run without asking each time. Sealed OS services always ask.
    pub preapproved_destructive: bool,
    /// `os {services}`.
    pub os: Vec<OsService>,
    /// `openExternalUrl`: `os.url.*` opens links.
    pub open_external_url: bool,
    /// Folders whose files Office and `os.file.*` actions may use.
    pub file_roots: Vec<String>,
}

impl Grant {
    /// Everything, asking nothing: the person through Key's own windows.
    pub fn person() -> Self {
        Grant {
            read_only: false,
            workspace_ids: None,
            action_names: None,
            preapproved_destructive: true,
            os: ALL_OS.to_vec(),
            open_external_url: true,
            file_roots: vec!["/".into()],
        }
    }

    /// An agent session: Key's actions in its one workspace. Destructive calls ask the
    /// session's owner, dialogs and drag-out ask in Key, links and other OS services are off,
    /// and the folder the person chose (canonical, never `/`) is its only file grant.
    pub fn agent_session(workspace_id: &str, folder: Option<&str>) -> Self {
        let folder = folder.filter(|f| f.starts_with('/') && *f != "/");
        Grant {
            read_only: false,
            workspace_ids: Some(vec![workspace_id.to_string()]),
            action_names: None,
            preapproved_destructive: false,
            os: if folder.is_some() {
                vec![OsService::Dialogs, OsService::DragOut, OsService::OpenWith]
            } else {
                vec![OsService::Dialogs, OsService::DragOut]
            },
            open_external_url: false,
            file_roots: folder.map(|f| vec![f.to_string()]).unwrap_or_default(),
        }
    }

    /// A plugin's grant from its manifest's permissions (first-party ones are granted at
    /// build time, third-party ones by the install sheet). It always runs its own actions.
    /// Per-workspace data grants (Q13) are not asked yet: plugins see every workspace.
    pub fn from_manifest(manifest: &Manifest) -> Self {
        let mut patterns = vec![format!("{}.*", manifest.id)];
        patterns.extend(manifest.contributes.actions.iter().map(|a| a.name.clone()));
        let (mut os, mut links, mut writes) = (Vec::new(), false, false);
        for request in &manifest.permissions {
            match &request.permission {
                Permission::Actions { patterns: p } => patterns.extend(p.iter().cloned()),
                Permission::Os { services } => os.extend(services.iter().copied()),
                Permission::OpenExternalUrl => links = true,
                Permission::ItemsWrite { .. } | Permission::FilesWrite | Permission::AnnotationsWrite => writes = true,
                _ => {}
            }
        }
        os.sort();
        os.dedup();
        Grant {
            read_only: !writes,
            workspace_ids: None,
            action_names: if patterns.iter().any(|p| p == "*") { None } else { Some(patterns) },
            preapproved_destructive: false,
            os,
            open_external_url: links,
            file_roots: Vec::new(),
        }
    }

    pub fn workspace_allowed(&self, workspace_id: &str) -> bool {
        self.workspace_ids.as_ref().is_none_or(|ids| ids.iter().any(|id| id == workspace_id))
    }

    pub fn action_allowed(&self, name: &str) -> bool {
        self.action_names.as_ref().is_none_or(|patterns| patterns.iter().any(|p| pattern_matches(p, name)))
    }
}

pub const ALL_OS: &[OsService] = &[
    OsService::Dialogs,
    OsService::DragOut,
    OsService::Share,
    OsService::Mail,
    OsService::Notifications,
    OsService::OpenWith,
    OsService::SystemServices,
];

/// `*` matches every name, `a.b.*` names under `a.b.`, anything else exactly (as manifests do).
pub fn pattern_matches(pattern: &str, name: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    match pattern.strip_suffix(".*") {
        Some(prefix) => name.len() > prefix.len() + 1 && name.starts_with(prefix) && name.as_bytes()[prefix.len()] == b'.',
        None => pattern == name,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn patterns_and_display() {
        assert!(pattern_matches("ui.tab.*", "ui.tab.open"));
        assert!(!pattern_matches("ui.tab.*", "ui.tabs"));
        assert!(pattern_matches("*", "anything.at.all"));
        assert_eq!(Caller::Agent { session_id: "s".into() }.to_string(), "agent:session:s");
        let json: Caller = serde_json::from_str(r#"{"kind":"ui","windowId":3}"#).unwrap();
        assert_eq!(json, Caller::Ui { window_id: 3 });
        let grant = Grant::agent_session("w1", Some("/"));
        assert!(grant.file_roots.is_empty() && !grant.os.contains(&OsService::OpenWith));
    }
}
