// org.key.library (docs/architecture/plugin-packages.md §32): the workspace library's own
// commands. Placeholder while the move is under way; the commands follow.
use key_plugin::{Host, Instance};
use serde_json::Value as Json;
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.library",
    manifest: "../../../manifest.json",
    commands: [],
    start: Library::start,
    actions: {},
}

/// The library plugin in one workspace host.
pub struct Library;

impl Library {
    pub fn start(_host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self))
    }
}

impl Instance for Library {
    fn dispatch(&self, _command: &str, _args: &Json) -> Option<Result<Json, String>> {
        None
    }
}
