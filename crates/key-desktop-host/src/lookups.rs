// The host's way to org.key.metadata (plugins/org.key.metadata): the library, saves, the source
// move and other areas ask for lookups, icons and an article's PDF address through the plugin's
// host-only `metadata_*` commands. While the plugin is off (or before the packages are bound)
// each of these does nothing and answers nothing, so saving, clipping and adding go on with
// only what the page or the caller gave.
use key_plugin::Plugins;
use serde_json::{Value as Json, json};
use std::sync::{Arc, OnceLock, Weak};

#[derive(Clone)]
pub struct Lookups {
    packages: Arc<OnceLock<Weak<Plugins>>>,
}

impl Lookups {
    pub fn new(packages: Arc<OnceLock<Weak<Plugins>>>) -> Self {
        Self { packages }
    }

    /// One of the plugin's commands; None while it is off, missing or not yet bound.
    fn ask(&self, command: &str, args: &Json) -> Option<Json> {
        let plugins = self.packages.get().and_then(Weak::upgrade)?;
        if !plugins.is_enabled("org.key.metadata") {
            return None;
        }
        plugins.dispatch(command, args)?.ok()
    }

    /// One of the plugin's commands for a seam: its answer, or why there is none.
    pub fn call(&self, command: &str, args: &Json) -> Result<Json, String> {
        let plugins = self.packages.get().and_then(Weak::upgrade).ok_or("Metadata is not ready")?;
        plugins.dispatch(command, args).ok_or("Metadata is not installed")?
    }

    /// Sources were added or changed: the worker looks (it starts with the plugin).
    pub fn wake(&self) {
        self.ask("metadata_wake", &json!({}));
    }

    /// Asks for a source's lookup (as "Look up metadata" does).
    pub fn enrich(&self, id: &str) {
        self.ask("store_enrich", &json!({ "ids": [id] }));
    }

    /// A source open in a view, or just added, is looked up first.
    pub fn focus(&self, id: &str) {
        self.ask("metadata_focus", &json!({ "id": id }));
    }

    /// Workspace Settings changed this workspace's own lookups choice.
    pub fn set_own_auto(&self, own: Option<bool>) {
        self.ask("metadata_own_auto", &json!({ "own": own }));
    }

    /// Whether automatic lookups run (false while the plugin is off).
    pub fn auto(&self) -> bool {
        self.ask("metadata_options", &json!({})).and_then(|o| o["auto"].as_bool()).unwrap_or(false)
    }

    /// The address of an article's PDF where its page's address gives it.
    pub fn direct_pdf(&self, url: &str) -> Option<String> {
        self.ask("metadata_direct_pdf", &json!({ "url": url })).and_then(|v| v.as_str().map(String::from))
    }

    /// The icon of a page about to be saved, for the Save preview (`page`: the extension's
    /// arguments, with the icon candidates it collected).
    pub fn icon_preview(&self, url: &str, html: &str, page: &Json) -> Option<Json> {
        self.ask("metadata_icon_preview", &json!({ "url": url, "html": html, "page": page })).filter(|v| !v.is_null())
    }

    /// After a save: its site's icon, in the background.
    pub fn capture_icon(&self, id: &str, url: &str, html: Option<String>, page: &Json) {
        self.ask("metadata_icon_capture", &json!({ "id": id, "url": url, "html": html, "page": page }));
    }

    /// org.key.metadata alone over a store (tests): keep the plugins while the lookups are used.
    #[cfg(test)]
    pub fn with_metadata(store: key_store::Store) -> (Arc<Plugins>, Self) {
        let plugins = Arc::new(Plugins::new(vec![key_metadata::plugin()], key_plugin::Host::new(store)));
        let packages: Arc<OnceLock<Weak<Plugins>>> = Arc::default();
        let _ = packages.set(Arc::downgrade(&plugins));
        (plugins, Self::new(packages))
    }

    /// Whether the plugin is on (and bound).
    pub fn on(&self) -> bool {
        self.packages.get().and_then(Weak::upgrade).is_some_and(|p| p.is_enabled("org.key.metadata"))
    }
}
