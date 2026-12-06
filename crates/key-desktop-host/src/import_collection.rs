//! S4: the collection an import goes into when it names none, the workspace's default
//! collection (Workspace Settings' `defaultCollectionId`, meta `settings.workspace`) while it
//! still exists. Its own file, over key-store alone, so the media boundary's test crates
//! (media-tests, key-store's media_host) include it as the host does.
use key_store::Store;

/// The collection named, else the workspace's default one if it still exists.
pub fn import_collection(store: &Store, given: Option<String>) -> Option<String> {
    given.or_else(|| {
        let settings: serde_json::Value = serde_json::from_str(&store.meta("settings.workspace").ok()??).ok()?;
        let id = settings.get("defaultCollectionId")?.as_str()?.to_owned();
        store.collections().ok()?.iter().any(|c| c.id == id).then_some(id)
    })
}
