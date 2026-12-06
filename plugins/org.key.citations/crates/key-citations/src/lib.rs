// org.key.citations (docs/architecture/plugin-packages.md): citations and bibliographies in any
// CSL style (key-cite), citation styles and their installing, public citation links, a note's
// reference check, bibliographic import and export in every format (key-biblio) and citation
// keys. The host commands keep their names (`store_cite_*`, `store_biblio_*`,
// `store_citation_key_*`, `store_cited_in`), so the move changes no behaviour; four new ones
// answer the host's own areas through its bridge (`citations.rs` in the host): a source's
// reference as Markdown and a public link's items (the files area's Markdown export), a CSL
// record read for the source move, and a bibliography file read for `bibtex.records`.
//
// Citation keys and the sources' rows stay key-store's (lists, filters, formulas, the .bib,
// Zotero and EndNote syncs read them). While the plugin is off its commands and actions are
// refused, no keys are made for new sources (they are made when it is on again) and the styles
// the person installed stay in their folder.
use key_plugin::{Host, Instance, Service, Store};
use serde_json::{Value as Json, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

mod biblio;
mod check;
mod cite;

key_plugin::register! {
    id: "org.key.citations",
    manifest: "../../../manifest.json",
    commands: ["store_cite_", "store_cited_in", "store_biblio_", "store_citation_key", "store_citation_key_"],
    start: Citations::start,
    actions: {
        "library.cite.render" => "store_cite_render",
        "library.cite.attribution" => "store_cite_attribution",
        "library.cite.resolve" => "store_cite_resolve",
        "library.cite.links" => "store_cite_links",
        "library.cite.group" => "store_cite_group",
        "library.cite.items" => "store_cite_items",
        "library.cite.styles" => "store_cite_styles",
        "library.cite.installStyle" => "store_cite_style_install",
        "library.cite.removeStyle" => "store_cite_style_remove",
        "library.cite.check" => "store_cite_check",
        "library.cite.citedIn" => "store_cited_in",
        "library.bibliography.upsert" => "store_biblio_upsert",
        "library.bibliography.preview" => "store_biblio_preview",
        "library.bibliography.import" => "store_biblio_import",
        "library.bibliography.progress" => "store_biblio_progress",
        "library.bibliography.history" => "store_biblio_history",
        "library.bibliography.undo" => "store_biblio_undo",
        "library.bibliography.export" => "store_biblio_export",
        "library.bibliography.exportText" => "store_biblio_export",
        "library.bibliography.copy" => "store_biblio_copy",
        "library.citationKey.get" => "store_citation_key",
        "library.citationKey.sources" => "store_citation_key_sources",
        "library.citationKey.set" => "store_citation_key_set",
        "library.citationKey.pin" => "store_citation_key_pin",
        "library.citationKey.regenerate" => "store_citation_key_regenerate",
        "library.citationKey.pattern" => "store_citation_key_pattern",
        "library.citationKey.setPattern" => "store_citation_key_pattern",
        "library.citationKey.preview" => "store_citation_key_preview",
    },
    workspace: ["library.cite.render", "library.cite.resolve", "library.cite.links"],
}

/// The citations plugin in one workspace host.
pub struct Citations {
    store: Store,
    /// The library's `library.import` seam: attach an imported record's file, and wake
    /// indexing and lookups after an import.
    library: Option<Service>,
    /// The host's `workspace.settings` seam: this workspace's own citation style and locale,
    /// and the app's settings file.
    settings: Option<Service>,
    /// Ends the citation-key watcher when the plugin is turned off.
    stopped: Arc<AtomicBool>,
}

impl Citations {
    pub fn new(store: Store, library: Option<Service>, settings: Option<Service>) -> Self {
        Self { store, library, settings, stopped: Arc::default() }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        let citations = Self::new(host.store.clone(), host.service("library.import"), host.service("workspace.settings"));
        // Keys for sources added while the plugin was off (or before keys existed), at once.
        let _ = citations.store.ensure_citation_keys();
        biblio::start_watcher(citations.store.clone(), citations.stopped.clone());
        Ok(Arc::new(citations))
    }

    /// This workspace's own citation style and locale (Workspace Settings), if it has them.
    fn own_style(&self) -> (Option<String>, Option<String>) {
        let Some(settings) = &self.settings else { return (None, None) };
        let own = settings("citation", &Json::Null).unwrap_or(Json::Null);
        let text = |k: &str| own[k].as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
        (text("style"), text("locale"))
    }

    /// The app's settings file (KEY_APP_SETTINGS_FILE), read each time so a change applies at once.
    fn app_settings(&self) -> Json {
        self.settings.as_ref().and_then(|s| s("app", &Json::Null).ok()).unwrap_or(Json::Null)
    }

    fn attach(&self, id: &str, file: &std::path::Path) -> Result<(), String> {
        let library = self.library.as_ref().ok_or("The library cannot attach files here")?;
        library("attachFile", &json!({ "id": id, "path": file })).map(|_| ()).map_err(|e| e.message)
    }

    /// Indexing and lookups after an import.
    fn imported(&self) {
        if let Some(library) = &self.library {
            let _ = library("imported", &Json::Null);
        }
    }
}

fn json_output<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl Instance for Citations {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        cite::dispatch(self, command, args).or_else(|| check::dispatch(self, command, args)).or_else(|| biblio::dispatch(self, command, args))
    }

    fn stop(&self) {
        self.stopped.store(true, Ordering::Relaxed);
    }
}
