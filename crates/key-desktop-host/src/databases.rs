// The host's bridge to org.key.databases (plugins/org.key.databases), for the host's own areas
// that show database rows among other things: search everywhere and the link picker (rows that
// match), an item's links and backlinks (row ends named by their row), the library's undo (its
// replay may restore rows, so the package drops its snapshots) and the review's writes
// (`library.databases`). Each asks the package's host commands; while Databases is off (or before
// the packages are bound) each answers `None` and its caller goes on without database rows.
use serde_json::{Value as Json, json};
use std::sync::{Arc, OnceLock, Weak};

/// The host's plugin packages, bound once they exist.
pub type Packages = Arc<OnceLock<Weak<key_plugin::Plugins>>>;

/// A databases command's answer, or `None` while the package is off or not bound yet.
pub fn ask(plugins: &key_plugin::Plugins, command: &str, args: &Json) -> Option<Result<Json, String>> {
    if !plugins.answers(command) {
        return None;
    }
    plugins.dispatch(command, args)
}

fn parsed<T: serde::de::DeserializeOwned>(answer: Option<Result<Json, String>>) -> Result<Option<T>, String> {
    match answer {
        None => Ok(None),
        Some(result) => serde_json::from_value(result?).map(Some).map_err(|e| e.to_string()),
    }
}

/// Database rows whose title or page matches `text` (search everywhere); none while off.
pub fn find_rows(plugins: &key_plugin::Plugins, text: &str, limit: usize) -> Result<Vec<key_store::find::Found>, String> {
    Ok(parsed(ask(plugins, "store_database_find_rows", &json!({ "text": text, "limit": limit })))?.unwrap_or_default())
}

/// Link targets with matching database rows; the store's own while off.
pub fn link_targets(plugins: &key_plugin::Plugins, store: &key_store::Store, text: &str, kinds: &[String], limit: usize) -> Result<Vec<key_store::LinkTarget>, String> {
    match parsed(ask(plugins, "store_database_link_targets", &json!({ "text": text, "kinds": kinds, "limit": limit })))? {
        Some(targets) => Ok(targets),
        None => store.link_targets(text, kinds, limit),
    }
}

/// An item's links, row ends named by their rows; the store's own while off.
pub fn item_links(plugins: &key_plugin::Plugins, store: &key_store::Store, kind: &str, id: &str) -> Result<key_store::ItemLinks, String> {
    match parsed(ask(plugins, "store_database_links", &json!({ "kind": kind, "id": id })))? {
        Some(links) => Ok(links),
        None => store.item_links(kind, id),
    }
}

/// The library's undo or redo ran: the package drops its snapshots (rows may have come back).
pub fn journal_stepped(plugins: &key_plugin::Plugins) {
    let _ = ask(plugins, "store_database_journal_stepped", &Json::Null);
}

/// `library.databases`: the review makes its databases and writes to them through the package
/// (the database becomes a page of the workspace, open views refresh, `database-changed` fires).
/// While Databases is off each call answers that it is off.
pub fn seam(packages: Packages) -> key_plugin::Service {
    Arc::new(move |method: &str, args: &Json| {
        let plugins = packages.get().and_then(Weak::upgrade).ok_or_else(|| key_plugin::ServiceError::from("Databases is not ready yet".to_string()))?;
        let command = match method {
            "create" => "store_database_create_with_schema",
            "apply" => "store_database_apply_as",
            // A window as the database page shows it: formulas with the rows' library items
            // and rollups across relations computed (the review's analyses read these).
            "window" => "store_database_window",
            other => return Err(key_plugin::ServiceError::from(format!("library.databases has no method {other}"))),
        };
        plugins.dispatch(command, args).unwrap_or_else(|| Err("Databases is not installed".into())).map_err(key_plugin::ServiceError::from)
    })
}
