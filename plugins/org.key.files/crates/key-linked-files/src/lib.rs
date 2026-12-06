// org.key.files (docs/architecture/plugin-packages.md): linked folders, their files, the text and
// code editor's revision-checked reads and saves, runs and terminals. The folders' and files'
// rows are the library's shared tables in key-store (`linked.rs`): search, links, backlinks,
// duplicates and documents read them, so they stay there and this plugin answers the commands
// over them. The terminals (PTYs) and the run environments live in this plugin's instance, one
// per workspace host; turning the plugin off ends every terminal and leaves the folders'
// records dormant until it is on again. File storage, confinement and the PTY itself are the
// kernel's `key-files`.
mod folders;
pub mod environments;
mod run;
pub mod runner;
mod terminal;
pub mod terminals;
mod text;

use key_plugin::{Host, Instance, Service, Store};
use serde_json::{Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.files",
    manifest: "../../../manifest.json",
    // The renderer's and main's existing command names, so the move changes no behaviour.
    commands: [
        "file_text_read", "file_text_save", "file_table_read", "file_run_plan", "file_run", "file_environments",
        "file_terminal_open", "file_terminal_input", "file_terminal_resize", "file_terminal_poll", "file_terminal_close",
        "store_linked_folders", "store_linked_link", "store_linked_set", "store_linked_unlink", "store_linked_sync",
        "store_linked_entries", "store_linked_file", "store_linked_file_at", "store_linked_read", "store_linked_write", "store_linked_create",
        "store_linked_priority", "store_linked_open_pdf",
    ],
    start: Files::start,
    actions: {
        "library.file.text.read" => "file_text_read",
        "library.file.text.save" => "file_text_save",
        "library.file.table.read" => "file_table_read",
        "library.file.run.plan" => "file_run_plan",
        "library.file.run" => "file_run",
        "library.file.environments" => "file_environments",
        "library.terminal.open" => "file_terminal_open",
        "library.terminal.input" => "file_terminal_input",
        "library.terminal.resize" => "file_terminal_resize",
        "library.terminal.poll" => "file_terminal_poll",
        "library.terminal.close" => "file_terminal_close",
        "library.folder.list" => "store_linked_folders",
        "library.folder.link" => "store_linked_link",
        "library.folder.set" => "store_linked_set",
        "library.folder.unlink" => "store_linked_unlink",
        "library.folder.sync" => "store_linked_sync",
        "library.folder.entries" => "store_linked_entries",
        "library.file.get" => "store_linked_file",
        "library.file.at" => "store_linked_file_at",
        "library.file.read" => "store_linked_read",
        "library.file.write" => "store_linked_write",
        "library.file.create" => "store_linked_create",
        "library.file.prioritize" => "store_linked_priority",
        "library.file.openPdf" => "store_linked_open_pdf",
    },
}

/// A named argument, with the messages the host's file commands always gave.
pub(crate) fn arg<T: serde::de::DeserializeOwned>(args: &Json, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Json::Null)).map_err(|e| format!("Invalid {key}: {e}"))
}

pub(crate) fn to_json<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

/// The files plugin in one workspace host.
pub struct Files {
    store: Store,
    /// The PTYs this workspace's tabs opened (file runs too), owned by the workspace.
    terminals: crate::terminals::Terminals,
    /// What can run a file here (virtual environments, conda, interpreters on PATH).
    environments: crate::environments::Cache,
    /// The library's indexer (`library.indexer`): changed files are read again, opened ones first.
    indexer: Option<Service>,
    /// The library's files (`library.files`): a linked PDF becomes a source pointing at it.
    library: Option<Service>,
}

impl Files {
    pub fn new(store: Store, indexer: Option<Service>, library: Option<Service>) -> Self {
        Self { store, terminals: Default::default(), environments: Default::default(), indexer, library }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("library.indexer"), host.service("library.files"))))
    }

    /// Wakes the indexer after folders' files changed.
    pub(crate) fn wake(&self) {
        if let Some(indexer) = &self.indexer {
            let _ = indexer("wake", &Json::Null);
        }
    }

    /// Indexes an opened file before the rest.
    pub(crate) fn prioritize(&self, id: &str) {
        if let Some(indexer) = &self.indexer {
            let _ = indexer("prioritize", &json!({ "keys": [format!("file:{id}")] }));
        }
    }

    /// Whose terminals these are: the workspace's store.
    pub(crate) fn owner(&self) -> String {
        self.store.root().to_string_lossy().into_owned()
    }
}

impl Instance for Files {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        terminal::dispatch(self, command, args)
            .or_else(|| run::dispatch(self, command, args))
            .or_else(|| text::dispatch(self, command, args))
            .or_else(|| folders::dispatch(self, command, args))
    }

    /// An open terminal keeps the host from suspending.
    fn busy(&self) -> bool {
        !self.terminals.is_empty()
    }

    /// Turned off: every terminal and run ends.
    fn stop(&self) {
        self.terminals.close_all();
    }
}
