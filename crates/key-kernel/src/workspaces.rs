//! Per-workspace grants for plugin callers (plugins.md §2.7, Q13): a third-party plugin's calls
//! reach only the workspaces the person allowed it, asked once in each workspace, with "All
//! workspaces" offered in the same sheet. First-party plugins are granted at build time. The
//! choices persist in `<data-dir>/workspace-grants.json` and are dropped when a plugin is
//! uninstalled (never when it is only turned off).
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginWorkspaces {
    /// "All workspaces".
    #[serde(default)]
    pub all: bool,
    #[serde(default)]
    pub workspaces: BTreeSet<String>,
}

#[derive(Default)]
pub struct WorkspaceGrants {
    grants: BTreeMap<String, PluginWorkspaces>,
    path: Option<PathBuf>,
}

impl WorkspaceGrants {
    pub fn open(path: Option<PathBuf>) -> Self {
        let grants = path.as_ref().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        WorkspaceGrants { grants, path }
    }

    fn save(&self) {
        let Some(path) = &self.path else { return };
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let tmp = path.with_extension("tmp");
        if let Ok(text) = serde_json::to_string_pretty(&self.grants)
            && std::fs::write(&tmp, text).is_ok()
        {
            let _ = std::fs::rename(&tmp, path);
        }
    }

    pub fn get(&self, plugin: &str) -> PluginWorkspaces {
        self.grants.get(plugin).cloned().unwrap_or_default()
    }

    /// The workspaces a grant names: `None` is all of them.
    pub fn workspace_ids(&self, plugin: &str) -> Option<Vec<String>> {
        let g = self.get(plugin);
        (!g.all).then(|| g.workspaces.into_iter().collect())
    }

    pub fn allowed(&self, plugin: &str, workspace: &str) -> bool {
        self.grants.get(plugin).is_some_and(|g| g.all || g.workspaces.contains(workspace))
    }

    /// Allows (or stops allowing) one workspace, or all of them when `workspace` is `None`.
    pub fn set(&mut self, plugin: &str, workspace: Option<&str>, granted: bool) {
        let g = self.grants.entry(plugin.to_string()).or_default();
        match workspace {
            None => {
                g.all = granted;
                if !granted {
                    g.workspaces.clear();
                }
            }
            Some(w) if granted => {
                g.workspaces.insert(w.to_string());
            }
            Some(w) => {
                g.workspaces.remove(w);
                g.all = false;
            }
        }
        if !g.all && g.workspaces.is_empty() {
            self.grants.remove(plugin);
        }
        self.save();
    }

    /// The plugin was uninstalled: its grants go.
    pub fn forget(&mut self, plugin: &str) {
        if self.grants.remove(plugin).is_some() {
            self.save();
        }
    }
}
