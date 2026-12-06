//! The seam registry (plugins.md §2.3): providers and consumers. Sealed seams have one
//! provider, the kernel; a plugin offering one, or intercepting a hook on one, is refused.
use key_plugin_api::{Cardinality, SEAMS, seam_definition};
use serde::Serialize;
use std::collections::BTreeMap;

pub const KERNEL: &str = "kernel";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub plugin: String,
    pub version: String,
    pub priority: i32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeamInfo {
    pub seam: String,
    pub sealed: bool,
    pub cardinality: Option<Cardinality>,
    /// In the order consumers see them: for `single` the first is the active one.
    pub providers: Vec<Provider>,
    pub consumers: Vec<String>,
    /// The provider the person picked for a `single` seam, kept while it is off (M2).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chosen: Option<String>,
}

#[derive(Default)]
pub struct Seams {
    providers: BTreeMap<String, Vec<Provider>>,
    consumers: BTreeMap<String, Vec<String>>,
    /// The person's choice for `single` seams (Settings › Plugins › Providers).
    chosen: BTreeMap<String, String>,
}

impl Seams {
    /// The kernel provides every seam whose owner is the kernel (sealed and open `os.*`, …).
    pub fn new() -> Self {
        let mut seams = Seams::default();
        for def in SEAMS.iter().filter(|d| d.owner == KERNEL) {
            seams.providers.entry(def.id.into()).or_default().push(Provider { plugin: KERNEL.into(), version: "1.0.0".into(), priority: 0 });
        }
        seams
    }

    /// A plugin offers a seam. Sealed seams, and seams under another plugin's id, are refused.
    pub fn provide(&mut self, plugin: &str, seam: &str, version: &str, priority: i32) -> Result<(), String> {
        if let Some(def) = seam_definition(seam) {
            if def.sealed {
                return Err(format!("{seam} is sealed: only the kernel provides it"));
            }
        } else if !seam.starts_with(&format!("{plugin}.")) {
            return Err(format!("{plugin} can only define seams under its own id, not {seam}"));
        }
        let list = self.providers.entry(seam.into()).or_default();
        if list.iter().any(|p| p.plugin == plugin) {
            return Err(format!("{plugin} already provides {seam}"));
        }
        list.push(Provider { plugin: plugin.into(), version: version.into(), priority });
        list.sort_by(|a, b| b.priority.cmp(&a.priority).then_with(|| a.plugin.cmp(&b.plugin)));
        Ok(())
    }

    pub fn consume(&mut self, plugin: &str, seam: &str) {
        let list = self.consumers.entry(seam.into()).or_default();
        if !list.iter().any(|p| p == plugin) {
            list.push(plugin.into());
        }
    }

    /// Withdraws one registration (an effect being undone).
    pub fn withdraw(&mut self, plugin: &str, seam: &str) {
        if let Some(list) = self.providers.get_mut(seam) {
            list.retain(|p| p.plugin != plugin);
        }
        // The person's choice stays: the provider being off is said when the seam is called
        // (M2), and it is first again once it is back on.
    }

    pub fn withdraw_consumer(&mut self, plugin: &str, seam: &str) {
        if let Some(list) = self.consumers.get_mut(seam) {
            list.retain(|p| p != plugin);
        }
    }

    /// Chooses the active provider of a `single` seam.
    pub fn choose(&mut self, seam: &str, plugin: &str) -> Result<(), String> {
        if seam_definition(seam).is_some_and(|d| d.sealed) {
            return Err(format!("{seam} is sealed: only the kernel provides it"));
        }
        if !self.providers.get(seam).is_some_and(|l| l.iter().any(|p| p.plugin == plugin)) {
            return Err(format!("{plugin} does not provide {seam}"));
        }
        self.chosen.insert(seam.into(), plugin.into());
        Ok(())
    }

    /// The provider the person picked for a `single` seam, on or not.
    pub fn chosen(&self, seam: &str) -> Option<&str> {
        self.chosen.get(seam).map(String::as_str)
    }

    /// A choice kept from an earlier run, restored whether or not its provider is on yet.
    pub(crate) fn restore(&mut self, seam: &str, plugin: &str) {
        if !seam_definition(seam).is_some_and(|d| d.sealed) {
            self.chosen.insert(seam.into(), plugin.into());
        }
    }

    /// Providers in the order consumers see them; the chosen one first for `single` seams.
    pub fn providers(&self, seam: &str) -> Vec<Provider> {
        let mut list = self.providers.get(seam).cloned().unwrap_or_default();
        if let Some(chosen) = self.chosen.get(seam)
            && let Some(i) = list.iter().position(|p| &p.plugin == chosen)
        {
            let p = list.remove(i);
            list.insert(0, p);
        }
        list
    }

    pub fn list(&self) -> Vec<SeamInfo> {
        let mut ids: Vec<&String> = self.providers.keys().chain(self.consumers.keys()).collect();
        ids.sort();
        ids.dedup();
        ids.into_iter()
            .map(|id| {
                let def = seam_definition(id);
                SeamInfo {
                    seam: id.clone(),
                    sealed: def.is_some_and(|d| d.sealed),
                    cardinality: def.map(|d| d.cardinality),
                    providers: self.providers(id),
                    consumers: self.consumers.get(id).cloned().unwrap_or_default(),
                    chosen: self.chosen.get(id).cloned(),
                }
            })
            .collect()
    }
}
