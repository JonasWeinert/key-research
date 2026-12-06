//! The plugin registry (plugins.md §2.2): manifests, the dependency graph and layers, states,
//! and reversible registration. Every registration a plugin makes is an effect the registry
//! keeps; disabling or unloading the plugin undoes them in reverse order (Cordis
//! `ctx.effect()`). Kernel and shell are always on.
use key_plugin_api::{Layer, Manifest, seam_definition};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PluginState {
    /// Known from its manifest; contributions not shown, nothing registered.
    Declared,
    /// Contributions visible and registrations in place; no code has run yet.
    Enabled,
    /// An instance is loaded and serving.
    Active,
    /// Was active; unloaded after idling. Wakes again on demand.
    Idle,
    /// Turned off: its actions are refused and its registrations undone. Data is kept.
    Disabled,
}

/// One registration a plugin made, undone when the plugin is disabled or unloaded.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Effect {
    /// Provides a seam.
    Seam { seam: String },
    /// Consumes a seam.
    Consumer { seam: String },
    /// Owns these action names or patterns in the register.
    Actions { patterns: Vec<String> },
    /// Intercepts a hook.
    Hook { hook: String },
    /// A registration another component keeps (a main-process service, a UI contribution),
    /// named so the registry can report it; the component undoes it on `plugin.stateChanged`.
    External { label: String },
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    /// The manifest's description and publisher name: what Settings › Plugins shows for an
    /// installed plugin the shell has no copy of.
    pub description: String,
    pub publisher: String,
    pub layer: Layer,
    pub state: PluginState,
    pub always_on: bool,
    /// Required dependencies: `dependencies` and the providers of required `consumes`.
    pub requires: Vec<String>,
    /// Plugins that require this one.
    pub required_by: Vec<String>,
    pub effects: usize,
    /// Why Key will not load it (an installed package whose files changed since it was
    /// installed, M2); it stays listed, turned off.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadIssue {
    pub file: String,
    pub message: String,
}

pub(crate) struct Entry {
    pub manifest: Manifest,
    pub state: PluginState,
    pub effects: Vec<Effect>,
    pub blocked: Option<String>,
}

pub(crate) fn always_on(layer: Layer) -> bool {
    matches!(layer, Layer::Kernel | Layer::Shell)
}

fn layer_rank(layer: Layer) -> u8 {
    match layer {
        Layer::Kernel => 0,
        Layer::Shell => 1,
        Layer::Core => 2,
        Layer::App => 3,
        Layer::User => 4,
    }
}

/// First-party plugin packages next to the first-party manifests (docs/architecture/
/// plugin-packages.md): `plugins/first-party/*.json` are the areas not yet moved, and
/// `plugins/org.key.<name>/manifest.json` the ones that are.
pub fn first_party_packages(first_party: &Path) -> Vec<std::path::PathBuf> {
    let Some(root) = first_party.parent() else { return Vec::new() };
    let mut found: Vec<_> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().starts_with("org.key."))
        .map(|e| e.path().join("manifest.json"))
        .filter(|p| p.is_file())
        .collect();
    found.sort();
    found
}

#[derive(Default)]
pub struct Registry {
    pub(crate) plugins: BTreeMap<String, Entry>,
    /// Load order: dependencies before dependents, lower layers first.
    order: Vec<String>,
    pub issues: Vec<LoadIssue>,
    /// The folder the manifests were read from; a plugin's package files (theme fonts) sit
    /// in `<dir>/<id>/`.
    pub dir: Option<std::path::PathBuf>,
    /// Each package's own folder when it is not `<dir>/<id>/` (first-party and developer
    /// packages read from their `manifest.json`).
    pub(crate) roots: BTreeMap<String, std::path::PathBuf>,
}

impl Registry {
    /// Reads and validates every `*.json` manifest in `dir`. Invalid ones are reported in
    /// `issues` and not loaded; the rest are declared.
    pub fn load_dir(dir: &Path) -> std::io::Result<Self> {
        Self::load(dir, &[])
    }

    /// `load_dir`, plus third-party plugin packages (developer mode, K5): each folder's
    /// `manifest.json`, which must be a `user`-layer plugin. Like every third-party plugin it
    /// starts off until the person turns it on (Q10).
    pub fn load(dir: &Path, packages: &[std::path::PathBuf]) -> std::io::Result<Self> {
        Self::load_with(dir, packages, &[])
    }

    /// As `load`, plus Key's own plugin packages (first-party WASM plugins, K8), which may be
    /// core or app plugins.
    pub fn load_with(dir: &Path, packages: &[std::path::PathBuf], first_party: &[std::path::PathBuf]) -> std::io::Result<Self> {
        let mut names: Vec<_> = std::fs::read_dir(dir)?
            .filter_map(|e| e.ok())
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|e| e == "json"))
            .chain(first_party_packages(dir))
            .collect();
        names.sort();
        let packaged = packages.iter().map(|p| (p.join("manifest.json"), true));
        let mut manifests = Vec::new();
        let mut roots = BTreeMap::new();
        let mut issues = Vec::new();
        let own = first_party.iter().map(|p| p.join("manifest.json"));
        for (path, package) in names.into_iter().chain(own).map(|p| (p, false)).chain(packaged) {
            let file = if package {
                path.display().to_string()
            } else if path.file_name().is_some_and(|n| n == "manifest.json") {
                // A first-party package's: named by its folder (the plugin id).
                path.parent().and_then(|d| d.file_name()).map(|d| format!("{}/manifest.json", d.to_string_lossy())).unwrap_or_default()
            } else {
                path.file_name().unwrap_or_default().to_string_lossy().into_owned()
            };
            let parsed = std::fs::read_to_string(&path)
                .map_err(|e| e.to_string())
                .and_then(|text| serde_json::from_str::<Manifest>(&text).map_err(|e| e.to_string()));
            match parsed {
                Ok(m) if package && m.layer != Layer::User => issues.push(LoadIssue { file, message: "a plugin package must be a user-layer plugin".into() }),
                Ok(m) => match m.validate() {
                    Ok(()) => {
                        if path.file_name().is_some_and(|n| n == "manifest.json")
                            && let Some(root) = path.parent()
                        {
                            roots.insert(m.id.clone(), root.to_path_buf());
                        }
                        manifests.push(m)
                    }
                    Err(list) => issues.extend(list.into_iter().map(|i| LoadIssue { file: file.clone(), message: format!("{}: {}", i.path, i.message) })),
                },
                Err(message) => issues.push(LoadIssue { file, message }),
            }
        }
        let mut registry = Self::from_manifests(manifests);
        registry.dir = Some(dir.to_path_buf());
        registry.roots = roots;
        issues.append(&mut registry.issues);
        registry.issues = issues;
        Ok(registry)
    }

    /// Declares already-validated manifests and resolves their graph.
    pub fn from_manifests(manifests: Vec<Manifest>) -> Self {
        let mut registry = Registry::default();
        for m in manifests {
            if registry.plugins.contains_key(&m.id) {
                registry.issues.push(LoadIssue { file: m.id.clone(), message: "declared twice".into() });
                continue;
            }
            registry.plugins.insert(m.id.clone(), Entry { manifest: m, state: PluginState::Declared, effects: Vec::new(), blocked: None });
        }
        registry.resolve();
        registry
    }

    /// Required dependencies of `id`: its `dependencies`, and the plugin providers of seams it
    /// consumes without `optional`. Kernel seams need no plugin.
    pub fn requires(&self, id: &str) -> Vec<String> {
        let Some(entry) = self.plugins.get(id) else { return Vec::new() };
        let m = &entry.manifest;
        let mut out: BTreeSet<String> = m.dependencies.keys().cloned().collect();
        for used in m.consumes.iter().filter(|u| !u.optional) {
            if seam_definition(&used.seam).is_some_and(|d| d.owner == "kernel") {
                continue;
            }
            for (other, e) in &self.plugins {
                if other != id && e.manifest.provides.iter().any(|p| p.seam == used.seam) {
                    out.insert(other.clone());
                }
            }
        }
        out.into_iter().collect()
    }

    pub fn required_by(&self, id: &str) -> Vec<String> {
        self.plugins.keys().filter(|other| self.requires(other).iter().any(|r| r == id)).cloned().collect()
    }

    /// Orders plugins (layer, then dependencies) and reports missing dependencies, cycles and
    /// dependencies that point up the layers (`user → app → core → shell → kernel`).
    fn resolve(&mut self) {
        let ids: Vec<String> = self.plugins.keys().cloned().collect();
        for id in &ids {
            let layer = self.plugins[id].manifest.layer;
            for dep in self.plugins[id].manifest.dependencies.keys() {
                match self.plugins.get(dep) {
                    None => self.issues.push(LoadIssue { file: id.clone(), message: format!("depends on {dep}, which is not installed") }),
                    Some(d) if layer_rank(d.manifest.layer) > layer_rank(layer) => self.issues.push(LoadIssue {
                        file: id.clone(),
                        message: format!("depends on {dep}, a higher layer"),
                    }),
                    _ => {}
                }
            }
        }
        let mut order = Vec::new();
        let mut done = BTreeSet::new();
        let mut sorted = ids.clone();
        sorted.sort_by_key(|id| (layer_rank(self.plugins[id].manifest.layer), id.clone()));
        for id in &sorted {
            let mut visiting = Vec::new();
            self.visit(id, &mut visiting, &mut done, &mut order);
        }
        self.order = order;
    }

    fn visit(&mut self, id: &str, visiting: &mut Vec<String>, done: &mut BTreeSet<String>, order: &mut Vec<String>) {
        if done.contains(id) || !self.plugins.contains_key(id) {
            return;
        }
        if visiting.iter().any(|v| v == id) {
            self.issues.push(LoadIssue { file: id.into(), message: format!("dependency cycle: {} → {id}", visiting.join(" → ")) });
            return;
        }
        visiting.push(id.to_string());
        for dep in self.requires(id) {
            self.visit(&dep, visiting, done, order);
        }
        visiting.pop();
        if done.insert(id.to_string()) {
            order.push(id.to_string());
        }
    }

    pub fn order(&self) -> &[String] {
        &self.order
    }

    /// The folder a plugin's package files (fonts) sit in.
    pub fn package_dir(&self, id: &str) -> Option<std::path::PathBuf> {
        self.roots.get(id).cloned().or_else(|| self.dir.as_ref().map(|d| d.join(id)))
    }

    pub fn manifest(&self, id: &str) -> Option<&Manifest> {
        self.plugins.get(id).map(|e| &e.manifest)
    }

    pub fn state(&self, id: &str) -> Option<PluginState> {
        self.plugins.get(id).map(|e| e.state)
    }

    /// Whether the plugin's actions may run: enabled, active or idle.
    pub fn is_on(&self, id: &str) -> bool {
        matches!(self.state(id), Some(PluginState::Enabled | PluginState::Active | PluginState::Idle))
    }

    pub fn info(&self, id: &str) -> Option<PluginInfo> {
        let e = self.plugins.get(id)?;
        Some(PluginInfo {
            id: id.to_string(),
            name: e.manifest.name.clone(),
            version: e.manifest.version.clone(),
            description: e.manifest.description.clone(),
            publisher: e.manifest.publisher.name.clone(),
            layer: e.manifest.layer,
            state: e.state,
            always_on: always_on(e.manifest.layer),
            requires: self.requires(id),
            required_by: self.required_by(id),
            effects: e.effects.len(),
            blocked: e.blocked.clone(),
        })
    }

    pub fn list(&self) -> Vec<PluginInfo> {
        self.order.iter().filter_map(|id| self.info(id)).collect()
    }

    pub fn effects(&self, id: &str) -> &[Effect] {
        self.plugins.get(id).map_or(&[], |e| &e.effects)
    }

    pub(crate) fn push_effect(&mut self, id: &str, effect: Effect) -> Result<(), String> {
        let entry = self.plugins.get_mut(id).ok_or_else(|| format!("No plugin {id}"))?;
        if matches!(entry.state, PluginState::Declared | PluginState::Disabled) {
            return Err(format!("{id} is not enabled"));
        }
        entry.effects.push(effect);
        Ok(())
    }

    pub(crate) fn set_state(&mut self, id: &str, state: PluginState) {
        if let Some(e) = self.plugins.get_mut(id) {
            e.state = state;
        }
    }

    /// Why Key will not load a plugin, if it will not.
    pub fn blocked(&self, id: &str) -> Option<&str> {
        self.plugins.get(id).and_then(|e| e.blocked.as_deref())
    }

    pub(crate) fn set_blocked(&mut self, id: &str, reason: Option<String>) {
        if let Some(e) = self.plugins.get_mut(id) {
            e.blocked = reason;
        }
    }

    /// The package folder a plugin was read from, when it has one of its own.
    pub fn root(&self, id: &str) -> Option<&Path> {
        self.roots.get(id).map(|p| p.as_path())
    }

    /// A plugin installed while Key runs (`plugin.install`, M2): declared with its package
    /// folder, and the load order resolved again.
    pub(crate) fn insert(&mut self, manifest: Manifest, root: std::path::PathBuf) {
        let id = manifest.id.clone();
        self.roots.insert(id.clone(), root);
        self.plugins.insert(id, Entry { manifest, state: PluginState::Declared, effects: Vec::new(), blocked: None });
        self.resolve();
    }

    /// An uninstalled plugin leaves the registry: its manifest, state and load order.
    pub(crate) fn remove(&mut self, id: &str) -> Option<Manifest> {
        let entry = self.plugins.remove(id)?;
        self.order.retain(|o| o != id);
        self.roots.remove(id);
        Some(entry.manifest)
    }

    pub(crate) fn take_effects(&mut self, id: &str) -> Vec<Effect> {
        self.plugins.get_mut(id).map(|e| std::mem::take(&mut e.effects)).unwrap_or_default()
    }
}
