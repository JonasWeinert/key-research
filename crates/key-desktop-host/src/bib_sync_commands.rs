// Linked .bib libraries (key-biblio `bibsync`): two-way sync with a BibTeX file another app
// owns (JabRef, BibDesk). The app's timer calls `store_bib_sync` often; it is cheap unless
// the file or the library changed.
use super::super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use key_biblio::bibsync::{self, Options, Outcome};
use serde_json::{Value as Json, json};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// One sync at a time: two runs over one file would each write what the other just read.
fn running() -> &'static Mutex<()> {
    static RUNNING: OnceLock<Mutex<()>> = OnceLock::new();
    RUNNING.get_or_init(Default::default)
}

pub fn dispatch(library: &Library, command: &str, args: &Json, root: &Path) -> Option<Result<Output, String>> {
    let store = &library.store;
    let attach = |id: &str, file: &Path| library.attach_file(id, file, root).map(|_| ());
    // New sources are indexed and looked up like any import's.
    let wake = |changed: bool| {
        if changed {
            library.indexer.wake();
            library.openalex.wake();
        }
    };
    let result = match command {
        "store_bib_links" => bibsync::links(store).and_then(|links| json_output(json!({ "links": links }))),
        // Links a file and syncs it once: its entries come into Key.
        "store_bib_link" => (|| {
            let path: PathBuf = arg(args, "path")?;
            let _running = running().lock().map_err(|e| e.to_string())?;
            let link = bibsync::link(store, &path, arg(args, "collectionId")?, arg::<Option<Options>>(args, "options")?, &attach)?;
            wake(true);
            json_output(link)
        })(),
        // `collectionId: null` unbinds the collection; left out, it stays.
        "store_bib_link_update" => (|| {
            let id: String = arg(args, "id")?;
            let collection = match args.get("collectionId") {
                Some(_) => Some(arg::<Option<String>>(args, "collectionId")?),
                None => None,
            };
            let _running = running().lock().map_err(|e| e.to_string())?;
            json_output(bibsync::update(store, &id, collection, arg(args, "options")?, arg(args, "paused")?)?)
        })(),
        "store_bib_unlink" => (|| {
            let id: String = arg(args, "id")?;
            let _running = running().lock().map_err(|e| e.to_string())?;
            bibsync::unlink(store, &id)?;
            json_output(json!({}))
        })(),
        "store_bib_sync" => (|| {
            let id: Option<String> = arg(args, "id")?;
            let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
            // The timer does not queue behind a run; a sync asked for by hand waits its turn.
            let _running = match force {
                true => running().lock().map_err(|e| e.to_string())?,
                false => match running().try_lock() {
                    Ok(guard) => guard,
                    Err(_) => return json_output(Outcome::default()),
                },
            };
            let outcome = bibsync::sync(store, id.as_deref(), force, &attach)?;
            wake(outcome.links.iter().any(|l| l.report.as_ref().is_some_and(|r| r.added > 0)));
            json_output(outcome)
        })(),
        _ => return None,
    };
    Some(result)
}
