// EndNote import and sync (key-endnote): finding libraries, the preview an import sheet
// shows, the import itself and the sync a timer asks for. EndNote has no API, so all of it
// reads the library's database file; the merge and the bookkeeping live in key-endnote.
use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use key_endnote::{Configure, ImportOptions, Mode, Progress};
use serde_json::{Value as Json, json};
use std::path::PathBuf;
use std::sync::Mutex;

/// A library has to hold still this long before a timer's sync reads it: EndNote writes in bursts.
const SETTLE_MS: i64 = 4000;

/// One EndNote import or sync at a time; its progress while it runs.
static RUNNING: Mutex<()> = Mutex::new(());
static PROGRESS: Mutex<Option<Progress>> = Mutex::new(None);

fn report(progress: Progress) {
    if let Ok(mut current) = PROGRESS.lock() {
        *current = Some(progress);
    }
}

/// Runs an import or sync and, when it brought something, lets indexing and lookups start.
fn finish<T>(library: &Library, result: Result<T, String>, changed: impl Fn(&T) -> bool) -> Result<T, String> {
    if let Ok(mut current) = PROGRESS.lock() {
        *current = None;
    }
    if result.as_ref().is_ok_and(changed) {
        library.indexer.wake();
        library.openalex.wake();
    }
    result
}

pub fn dispatch(library: &Library, command: &str, args: &Json) -> Option<Result<Output, String>> {
    let store = &library.store;
    let result = match command {
        "store_endnote_libraries" => json_output(json!({ "libraries": key_endnote::libraries() })),
        "store_endnote_preview" => arg::<PathBuf>(args, "path").and_then(|path| json_output(key_endnote::preview(&path)?)),
        "store_endnote_import" => (|| {
            let path: PathBuf = arg(args, "path")?;
            let options = arg::<Option<ImportOptions>>(args, "options")?.unwrap_or_default();
            let _running = RUNNING.lock().map_err(|e| e.to_string())?;
            json_output(finish(library, key_endnote::run(store, &path, &options, Mode::Import, &report), |_| true)?)
        })(),
        "store_endnote_configure" => (|| {
            let change: Configure = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
            json_output(key_endnote::configure(store, change)?)
        })(),
        "store_endnote_status" => key_endnote::status(store).and_then(json_output),
        "store_endnote_progress" => PROGRESS.lock().map_err(|e| e.to_string()).and_then(|p| json_output(p.clone())),
        // Called on a timer: cheap unless the library's database changed.
        "store_endnote_sync" => (|| {
            let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
            // A scheduled sync is skipped while an import or another sync runs.
            let _running = if force {
                RUNNING.lock().map_err(|e| e.to_string())?
            } else {
                match RUNNING.try_lock() {
                    Ok(guard) => guard,
                    Err(_) => return json_output(json!({ "ran": false })),
                }
            };
            json_output(finish(library, key_endnote::sync(store, force, SETTLE_MS, &report), |outcome| outcome.ran)?)
        })(),
        _ => return None,
    };
    Some(result)
}
