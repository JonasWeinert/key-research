//! The action register as the kernel holds it (plugins.md §2.4): which plugin owns each
//! action, where it executes, its facts (`mutates`, `destructive`), aliases and the sealed
//! seams' actions. Owners come from the manifests (`owns.actions`, `contributes.actions`);
//! the static facts from `key-actions` (the desktop and main catalogues, aliases, destructive);
//! the TypeScript owners' facts (UI, Office) from the catalogue main federates.
use key_actions::{ALIASES, PARAMETER_MAPPED, Target, desktop_catalogue, is_destructive, main_catalogue, resolve_alias};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

/// Where an action executes. Execution stays in today's processes; only the decision moved.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Route {
    /// A workspace's `key-desktop-host`.
    Desktop,
    /// The Office host (`office.*`).
    Office,
    /// Main's own handlers (`workspace.get`, `fill.driver.*`, …).
    Main,
    /// The shell in main or a window's renderer (`ui.*`, `os.*` presenters).
    Ui,
    /// A plugin's own runtime (WASM, JS worker): `<pluginId>.*` actions.
    Plugin,
}

/// Namespaces a workspace's desktop host executes (route by owner, not by caller).
pub const DESKTOP_NAMESPACES: &[&str] = &[
    "library.", "note.", "database.", "fill.", "metadata.", "search.", "history.", "annotation.", "link.", "scheduler.",
    "plugin.data.", "workspace.settings.", "workspace.uiState.", "models.",
];
pub const UI_NAMESPACES: &[&str] = &["ui.", "os."];

/// Actions of sealed seams: never intercepted (`action.run` skips them), never provided by a
/// plugin. Plugins may still call `os.dialog.*` and `os.drag.*` with the `os` permission.
pub const SEALED_ACTIONS: &[(&str, &str)] = &[
    ("history.", "kernel.history"),
    ("scheduler.", "kernel.scheduler"),
    ("secrets.", "kernel.secrets"),
    ("sync.conflicts.", "kernel.sync.conflicts"),
    ("kernel.", "kernel.plugins"),
    ("audit.", "kernel.audit"),
    ("os.dialog.", "os.dialogs"),
    ("os.drag.", "os.dragOut"),
];

/// The sealed seam an action belongs to, if any.
pub fn sealed_seam(name: &str) -> Option<&'static str> {
    SEALED_ACTIONS.iter().find(|(prefix, _)| name.starts_with(prefix)).map(|(_, seam)| *seam)
}

/// Facts about one action that policy needs.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Facts {
    #[serde(default)]
    pub mutates: bool,
    #[serde(default)]
    pub destructive: bool,
    /// The person's own act (a manifest's `personOnly`): any other caller's call asks the
    /// person in Key's sheet first. Never reported by main.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub person_only: bool,
    /// In Key's windows, only from a workspace shell (a manifest's `shellOnly`, which implies
    /// `personOnly`); other callers ask the person and main runs it in the frontmost window.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub shell_only: bool,
    /// A third-party plugin opted the action out of API, MCP, CLI and agent clients
    /// (`expose: false`): they neither see nor run it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    /// About the whole app, not one workspace (a manifest's `scope: "app"`): it takes no
    /// `workspaceId` and policy skips the workspace checks for it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub app_scope: bool,
}

/// Facts main reports for an action the TypeScript owners define (UI, Office), with its
/// target as the catalogue states it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpecFacts {
    pub name: String,
    #[serde(default)]
    pub mutates: bool,
    #[serde(default)]
    pub destructive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<Target>,
}

/// Office facts that understate their effect for external callers: exporting a copy writes a
/// file and closing discards the recovery copy.
pub const MUTATING_OVERRIDES: &[&str] = &["office.document.exportFor", "office.document.close"];

pub struct Register {
    /// Owner patterns every installed manifest declares, on or off: (pattern, plugin id).
    declared: Vec<(String, String)>,
    /// Patterns registered while the plugin is on (effects).
    owners: Vec<(String, String)>,
    /// Facts known in Rust (desktop and main catalogues) and synced from main.
    facts: BTreeMap<String, Facts>,
    main_names: Vec<String>,
    /// Actions of compiled-in (Rust runtime) plugin packages: their manifests' specs, executed
    /// by each workspace's desktop host, which registers the package (key-plugin).
    native: std::collections::BTreeSet<String>,
}

impl Register {
    pub fn new() -> Self {
        let mut facts = BTreeMap::new();
        for spec in desktop_catalogue().actions.into_iter().chain(main_catalogue().actions) {
            facts.insert(spec.name.clone(), Facts { mutates: spec.mutates, destructive: spec.destructive || is_destructive(&spec.name), ..Facts::default() });
        }
        let main_names = main_catalogue().actions.into_iter().map(|s| s.name).collect();
        Register { declared: Vec::new(), owners: Vec::new(), facts, main_names, native: Default::default() }
    }

    /// What an installed plugin's manifest says it owns; kept while it is off, so its
    /// actions are refused by name rather than unknown.
    pub(crate) fn declare(&mut self, plugin: &str, patterns: &[String]) {
        self.declared.retain(|(_, owner)| owner != plugin);
        self.declared.extend(patterns.iter().map(|p| (p.clone(), plugin.to_string())));
    }

    /// A compiled-in plugin's own actions (manifest `contributes.actions`): their facts come
    /// from the manifest and they run in the workspace's desktop host.
    /// Actions its main part runs (`target: main`) route to main.
    pub(crate) fn declare_native(&mut self, actions: &[key_plugin_api::ActionContribution]) {
        self.declare_facts(actions);
        for action in actions {
            if action.target == Some(key_plugin_api::ActionTarget::Main) {
                if !self.main_names.contains(&action.name) {
                    self.main_names.push(action.name.clone());
                }
            } else {
                self.native.insert(action.name.clone());
            }
        }
    }

    /// A plugin's actions' facts as its manifest states them (who may run and see them).
    pub(crate) fn declare_facts(&mut self, actions: &[key_plugin_api::ActionContribution]) {
        for action in actions {
            self.facts.insert(action.name.clone(), Facts { mutates: action.mutates, destructive: action.destructive, person_only: action.person_only || action.shell_only, shell_only: action.shell_only, hidden: !action.expose, app_scope: action.scope == key_plugin_api::ActionScope::App });
        }
    }

    pub(crate) fn claim(&mut self, plugin: &str, patterns: &[String]) {
        for p in patterns {
            self.owners.push((p.clone(), plugin.to_string()));
        }
    }

    pub(crate) fn release(&mut self, plugin: &str) {
        self.owners.retain(|(_, owner)| owner != plugin);
    }

    /// Takes the facts the TypeScript owners report; facts Rust already knows win.
    pub fn sync(&mut self, specs: &[SpecFacts]) {
        for spec in specs {
            let name = resolve_alias(&spec.name);
            self.facts.entry(name.to_string()).or_insert(Facts { mutates: spec.mutates, destructive: spec.destructive, ..Facts::default() });
        }
    }

    /// Facts for a current name: the register's own, else the ones reported with the call.
    /// `destructive` is the union of both with the register's table; Office's understated
    /// writes count as mutating.
    pub fn facts(&self, name: &str, reported: Option<&SpecFacts>) -> Option<Facts> {
        let known = self.facts.get(name).cloned();
        let reported = reported.map(|s| Facts { mutates: s.mutates, destructive: s.destructive, ..Facts::default() });
        let mut facts = known.or(reported)?;
        facts.destructive |= is_destructive(name);
        facts.mutates |= MUTATING_OVERRIDES.contains(&name) || facts.destructive;
        Some(facts)
    }

    /// The owner of an action: the most specific matching pattern; a third party's own
    /// namespace (`org.example.x.*`) always belongs to it.
    pub fn owner(&self, name: &str) -> Option<&str> {
        self.owners
            .iter()
            .chain(self.declared.iter())
            .filter(|(pattern, _)| crate::caller::pattern_matches(pattern, name))
            .max_by_key(|(pattern, _)| (pattern.len(), !pattern.ends_with(".*")))
            .map(|(_, owner)| owner.as_str())
    }

    /// Where a current name executes.
    pub fn route(&self, name: &str) -> Option<Route> {
        if UI_NAMESPACES.iter().any(|p| name.starts_with(p)) {
            return Some(Route::Ui);
        }
        if self.main_names.iter().any(|n| n == name) {
            return Some(Route::Main);
        }
        if name.starts_with("office.") {
            return Some(Route::Office);
        }
        if self.native.contains(name) || DESKTOP_NAMESPACES.iter().any(|p| name.starts_with(p)) {
            return Some(Route::Desktop);
        }
        let owner = self.owner(name)?;
        (name.starts_with(&format!("{owner}."))).then_some(Route::Plugin)
    }
}

impl Default for Register {
    fn default() -> Self {
        Self::new()
    }
}

/// A call under its current name, with a deprecated alias's parameters mapped
/// (`PARAMETER_MAPPED`). Unknown fields stay at the top level, so the new action's validator
/// still names them.
pub fn resolve_call(name: &str, params: Value) -> (String, Value) {
    let current = resolve_alias(name).to_string();
    let Value::Object(mut p) = params else { return (current, params) };
    match name {
        "ui.content.open" => {
            if let Some(content) = p.remove("content") {
                p.insert("target".into(), content);
            }
        }
        "ui.source.open" => {
            let mut target = Map::new();
            target.insert("section".into(), Value::from("source"));
            for key in ["sourceId", "title", "read", "pdf"] {
                if let Some(v) = p.remove(key) {
                    target.insert(key.into(), v);
                }
            }
            p.insert("target".into(), Value::Object(target));
        }
        "ui.tab.splitRight" => {
            p.insert("direction".into(), Value::from("right"));
        }
        // The Zotero-only field action: `office.citation.field` in Zotero's format.
        "office.citation.zoteroField" | "citations.zoteroField" => {
            p.entry("format").or_insert_with(|| Value::from("zotero"));
        }
        _ => {}
    }
    (current, Value::Object(p))
}

/// The routing table as data, for main's executor (`fixtures/routes.json`).
pub fn routes_table() -> Value {
    serde_json::json!({
        "version": 1,
        "desktopNamespaces": DESKTOP_NAMESPACES,
        "uiNamespaces": UI_NAMESPACES,
        "mainActions": main_catalogue().actions.into_iter().map(|s| s.name).collect::<Vec<_>>(),
        "officePrefix": "office.",
        "sealedActions": SEALED_ACTIONS.iter().map(|(p, s)| serde_json::json!({"prefix": p, "seam": s})).collect::<Vec<_>>(),
        "mutatingOverrides": MUTATING_OVERRIDES,
        "parameterMapped": PARAMETER_MAPPED,
        "aliases": ALIASES.len(),
    })
}
