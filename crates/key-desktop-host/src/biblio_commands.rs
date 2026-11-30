// Bibliographic import and export (key-biblio), citation keys and auto-export targets.
// A background thread watches the library: when it has changed and then stayed still for
// a moment, sources without a citation key get one and auto-export files are rewritten.
#[path = "bib_sync_commands.rs"]
mod bib_sync_commands;

use super::{json_output, library_store::Library};
use crate::ipc::{Output, arg};
use key_biblio::export::{ExportOptions, Scope};
use key_biblio::import::{ImportOptions, Progress};
use key_biblio::{Format, autoexport, export, import};
use key_store::Store;
use serde_json::{Value as Json, json};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Larger files are refused (a 10k-entry BibTeX file is about 10 MB).
const MAX_FILE_BYTES: u64 = 256 * 1024 * 1024;
const POLL: Duration = Duration::from_millis(1500);
/// How long the library stays unchanged before files are written.
const SETTLE: Duration = Duration::from_millis(1200);

fn progress_slot() -> &'static Mutex<Option<Progress>> {
    static SLOT: OnceLock<Mutex<Option<Progress>>> = OnceLock::new();
    SLOT.get_or_init(Default::default)
}

fn set_progress(progress: Option<Progress>) {
    if let Ok(mut slot) = progress_slot().lock() {
        *slot = progress;
    }
}

/// The text to import: a file (`path`) or pasted `text`, with the name that hints its format.
fn input(args: &Json) -> Result<(String, Option<String>, Option<PathBuf>), String> {
    if let Some(path) = arg::<Option<PathBuf>>(args, "path")? {
        let size = std::fs::metadata(&path).map_err(|e| format!("{}: {e}", path.display()))?.len();
        if size > MAX_FILE_BYTES {
            return Err("The file is larger than 256 MB".into());
        }
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        let text = match String::from_utf8(bytes) {
            Ok(text) => text,
            // Older files are often Latin-1.
            Err(error) => error.into_bytes().iter().map(|b| *b as char).collect(),
        };
        let name = path.file_name().map(|n| n.to_string_lossy().to_string());
        return Ok((text, name, Some(path)));
    }
    let text: String = arg::<Option<String>>(args, "text")?.ok_or("Nothing to import")?;
    Ok((text, arg(args, "fileName")?, None))
}

pub fn dispatch(library: &Library, command: &str, args: &Json, root: &Path) -> Option<Result<Output, String>> {
    let store = &library.store;
    let result = match command {
        "store_biblio_upsert" => (|| {
            let read = |key: &str, max: u64| -> Result<String, String> {
                let path: PathBuf = arg(args, key)?;
                if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > max { return Err("Bibliography is too large for an inline update".into()); }
                std::fs::read_to_string(path).map_err(|e| e.to_string())
            };
            let existing = read("existingPath", 6 * 1024 * 1024)?;
            let incoming = read("incomingPath", 1024 * 1024)?;
            json_output(json!({"text":key_biblio::bibtex_upsert::upsert(&existing, &incoming)?}))
        })(),
        // What a file or pasted text holds, before importing it.
        "store_biblio_preview" => (|| {
            let (text, name, path) = input(args)?;
            let format: Option<Format> = arg(args, "format")?;
            let parsed = import::read(&text, name.as_deref(), format, &|_, _| {})?;
            let options = ImportOptions { base_dir: path.as_ref().and_then(|p| p.parent().map(Path::to_path_buf)), ..Default::default() };
            json_output(import::preview(store, &parsed, &options)?)
        })(),
        "store_biblio_import" => (|| {
            let (text, name, path) = input(args)?;
            let format: Option<Format> = arg(args, "format")?;
            let mut options: ImportOptions = arg::<Option<ImportOptions>>(args, "options")?.unwrap_or_default();
            if options.base_dir.is_none() {
                options.base_dir = path.as_ref().and_then(|p| p.parent().map(Path::to_path_buf));
            }
            set_progress(Some(Progress { stage: "Reading".into(), done: 0, total: 0 }));
            let result = (|| {
                let parsed = import::read(&text, name.as_deref(), format, &|done, total| {
                    set_progress(Some(Progress { stage: "Reading".into(), done, total }))
                })?;
                let label = name.clone().unwrap_or_else(|| "Pasted references".into());
                import::run(store, parsed, &options, &label, &|p| set_progress(Some(p)), &|id, file| library.attach_file(id, file, root).map(|_| ()))
            })();
            set_progress(None);
            library.indexer.wake();
            library.openalex.wake();
            json_output(result?)
        })(),
        // The progress itself (or null), not a serialized Result around it.
        "store_biblio_progress" => progress_slot().lock().map_err(|e| e.to_string()).and_then(|p| json_output(p.clone())),
        "store_biblio_history" => import::history(store).and_then(json_output),
        "store_biblio_undo" => arg::<String>(args, "id").and_then(|id| json_output(import::undo(store, &id)?)),
        // A selection (`ids`), a collection or the library, as text or into `path`.
        "store_biblio_export" => (|| {
            let format: Format = arg(args, "format")?;
            let scope: Scope = arg::<Option<Scope>>(args, "scope")?.unwrap_or_default();
            let options: ExportOptions = arg::<Option<ExportOptions>>(args, "options")?.unwrap_or_default();
            let (text, count) = export::export(store, &scope, format, &options)?;
            match arg::<Option<PathBuf>>(args, "path")? {
                Some(path) => {
                    autoexport::write_atomic(&path, &text)?;
                    json_output(json!({ "count": count, "path": path }))
                }
                None => json_output(json!({ "count": count, "text": text })),
            }
        })(),
        // Quick copy: bibtex, biblatex, ris, csl-json, pandoc, latex, keys.
        // `sources` instead of `ids`: works not in the library (the Inbox), in a source's shape.
        "store_biblio_copy" => (|| match arg::<Option<Vec<Json>>>(args, "sources")? {
            Some(works) => json_output(copy_works(store, works, &arg::<String>(args, "format")?)?),
            None => json_output(export::quick_copy(store, &arg::<Vec<String>>(args, "ids")?, &arg::<String>(args, "format")?)?),
        })(),
        "store_citation_key" => arg::<String>(args, "id").and_then(|id| json_output(store.citation_key(&id)?)),
        // { keys } -> [id | null], in order: the sources a LaTeX document's cite keys name.
        "store_citation_key_sources" => arg::<Vec<String>>(args, "keys").and_then(|keys| json_output(store.sources_for_citation_keys(&keys)?)),
        "store_citation_key_set" => (|| {
            let id: String = arg(args, "id")?;
            let key: String = arg(args, "key")?;
            let pinned = arg::<Option<bool>>(args, "pinned")?.unwrap_or(true);
            json_output(store.set_citation_key(&id, &key, pinned)?)
        })(),
        "store_citation_key_pin" => (|| json_output(store.pin_citation_key(&arg::<String>(args, "id")?, arg(args, "pinned")?)?))(),
        "store_citation_key_regenerate" => arg::<Vec<String>>(args, "ids").and_then(|ids| json_output(store.regenerate_citation_keys(&ids)?)),
        "store_citation_key_pattern" => (|| {
            if let Some(pattern) = arg::<Option<String>>(args, "pattern")? {
                let regenerate = arg::<Option<bool>>(args, "regenerate")?.unwrap_or(false);
                let changed = store.set_citation_key_pattern(&pattern, regenerate)?;
                return json_output(json!({ "pattern": store.citation_key_pattern()?, "changed": changed, "default": key_store::citation_keys::DEFAULT_PATTERN }));
            }
            json_output(json!({ "pattern": store.citation_key_pattern()?, "default": key_store::citation_keys::DEFAULT_PATTERN }))
        })(),
        "store_citation_key_preview" => arg::<String>(args, "pattern").and_then(|p| json_output(store.preview_citation_key_pattern(&p)?)),
        "store_autoexport_targets" => autoexport::targets(store).and_then(json_output),
        "store_autoexport_save" => arg::<autoexport::Target>(args, "target").and_then(|t| json_output(autoexport::upsert(store, t)?)),
        "store_autoexport_remove" => arg::<String>(args, "id").and_then(|id| {
            autoexport::remove(store, &id)?;
            json_output(true)
        }),
        "store_autoexport_run" => arg::<Option<String>>(args, "id").and_then(|id| json_output(autoexport::run(store, id.as_deref())?)),
        _ => return bib_sync_commands::dispatch(library, command, args, root),
    };
    Some(result)
}

/// Watches the library: keys for new sources, then the auto-export files.
pub fn start_watcher(store: Store) {
    let _ = std::thread::Builder::new().name("key-biblio-watch".into()).spawn(move || {
        key_store::priority::set_thread_class(key_store::priority::Class::Background);
        let mut seen = String::new();
        let mut changed_at: Option<Instant> = None;
        // Keys for sources added before keys existed.
        let _ = store.ensure_citation_keys();
        loop {
            std::thread::sleep(POLL);
            let Ok(now) = store.library_fingerprint() else { continue };
            if now != seen {
                seen = now;
                changed_at = Some(Instant::now());
                continue;
            }
            let Some(at) = changed_at else { continue };
            if at.elapsed() < SETTLE {
                continue;
            }
            changed_at = None;
            let _ = store.ensure_citation_keys();
            if autoexport::targets(&store).is_ok_and(|t| !t.is_empty()) {
                let _ = autoexport::run(&store, None);
            }
            // What the run itself changed (keys) is not a new change.
            if let Ok(after) = store.library_fingerprint() {
                seen = after;
            }
        }
    });
}

/// Quick copy of works not in the library: each gets a key by the library's pattern, unique
/// among them.
fn copy_works(store: &Store, works: Vec<Json>, format: &str) -> Result<String, String> {
    use key_store::citation_keys::{KeyPattern, KeySourceFields, unique_key};
    let pattern = KeyPattern::parse(&store.citation_key_pattern()?)?;
    let sources: Vec<key_store::Source> = works.into_iter().take(5_000).map(super::cite_commands::loose_source).collect::<Result<_, _>>()?;
    let mut taken = std::collections::HashSet::new();
    let keys: Vec<String> = sources
        .iter()
        .map(|s| {
            let key = unique_key(&pattern.apply(&KeySourceFields::from_source(s)), &taken);
            taken.insert(key.to_lowercase());
            key
        })
        .collect();
    let format: key_biblio::Format = serde_json::from_value(Json::from(format)).map_err(|_| format!("Unknown format “{format}”"))?;
    let items: Vec<export::ExportItem> = sources.iter().zip(keys).map(|(source, key)| export::ExportItem { source, notes: vec![], key }).collect();
    Ok(export::write_items(&items, format, &ExportOptions { abstracts: false, ..Default::default() }))
}
