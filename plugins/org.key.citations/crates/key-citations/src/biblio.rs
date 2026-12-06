// Bibliographic import and export (key-biblio) and citation keys. A background thread
// watches the library while the plugin runs: when it has changed and then stayed still for a
// moment, sources without a citation key get one. Linked .bib files and automatic exports are
// org.key.bibtex's (plugins/org.key.bibtex), which runs its own watcher for the exports.

use super::{Citations, json_output};
use key_plugin::arg;
use key_biblio::export::{ExportOptions, Scope};
use key_biblio::import::{ImportOptions, Progress};
use key_biblio::{Format, export, import};
use key_store::Store;
use serde_json::{Value as Json, json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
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

pub fn dispatch(library: &Citations, command: &str, args: &Json) -> Option<Result<Json, String>> {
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
                import::run(store, parsed, &options, &label, &|p| set_progress(Some(p)), &|id, file| library.attach(id, file))
            })();
            set_progress(None);
            library.imported();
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
                    export::write_atomic(&path, &text)?;
                    json_output(json!({ "count": count, "path": path }))
                }
                None => json_output(json!({ "count": count, "text": text })),
            }
        })(),
        // Quick copy: bibtex, biblatex, ris, csl-json, pandoc, latex, keys.
        // `sources` instead of `ids`: works not in the library (the Inbox), in a source's shape.
        "store_biblio_copy" => (|| match arg::<Option<Vec<Json>>>(args, "sources")? {
            Some(works) => json_output(copy_works(store, works, &arg::<String>(args, "format")?)?),
            None => {
                let (ids, format) = (arg::<Vec<String>>(args, "ids")?, arg::<String>(args, "format")?);
                match format.as_str() {
                    "key-cite" | "key-cite-in-text" => json_output(cite_payload(store, &ids, &format)?),
                    _ => json_output(export::quick_copy(store, &ids, &format)?),
                }
            }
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
        // The host's bridge (its `citations.rs`): a CSL-JSON item as a library record (the
        // source move), and a bibliography file's records (`bibtex.records`, review's import).
        "store_biblio_read_csl" => (|| {
            let item: serde_json::Map<String, Json> = arg(args, "item")?;
            let record = key_biblio::csl::record(&item, 0);
            json_output(json!({ "source": record.source, "files": record.files }))
        })(),
        "store_biblio_read_records" => (|| {
            let content: String = arg(args, "content")?;
            let file_name: Option<String> = arg(args, "fileName")?;
            let Some(format) = key_biblio::detect(&content, file_name.as_deref()) else { return Ok(json!({ "format": null })) };
            if format == key_biblio::Format::Medline {
                let (records, _) = key_biblio::medline::parse(content.trim_start_matches('\u{feff}'), &|_, _| {});
                let sources: Vec<_> = records.into_iter().map(|r| r.source).collect();
                return Ok(json!({ "format": format.label(), "medline": true, "records": sources, "warnings": [] }));
            }
            let parsed = key_biblio::parse(&content, format, &|_, _| {})?;
            let warnings: Vec<String> = parsed.warnings.iter().map(|w| format!("Line {}: {}", w.line, w.message)).collect();
            let sources: Vec<_> = parsed.records.into_iter().map(|r| r.source).collect();
            Ok(json!({ "format": format.label(), "medline": false, "records": sources, "warnings": warnings }))
        })(),
        _ => return None,
    };
    Some(result)
}

/// Watches the library: keys for new sources, until the plugin is turned off.
pub fn start_watcher(store: Store, stopped: Arc<AtomicBool>) {
    let _ = std::thread::Builder::new().name("key-biblio-watch".into()).spawn(move || {
        key_store::priority::set_thread_class(key_store::priority::Class::Background);
        let mut seen = String::new();
        let mut changed_at: Option<Instant> = None;
        let mut stamp = None;
        while !stopped.load(Ordering::Relaxed) {
            std::thread::sleep(POLL);
            // Nothing written since the last look and nothing waiting to settle: no scan.
            let Ok(written) = store.write_stamp() else { continue };
            if stamp == Some(written) && changed_at.is_none() {
                continue;
            }
            stamp = Some(written);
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
            // What the run itself changed (keys) is not a new change.
            if let Ok(after) = store.library_fingerprint() {
                seen = after;
            }
        }
    });
}

/// Quick copy of works not in the library: each gets a key by the library's pattern, unique
/// among them.
/// V7: what Key's clipboard carries for a citation (`application/x-key-cite+json`, renderer
/// `cite-clipboard.ts`), so a paste anywhere in Key inserts a live citation: the sources that
/// exist, in the order given, as a reference (`key-cite`) or an in-text citation.
fn cite_payload(store: &Store, ids: &[String], format: &str) -> Result<String, String> {
    let mut items = Vec::new();
    for id in ids {
        if store.source(id).map_err(|e| e.to_string())?.is_some() {
            items.push(json!({ "sourceId": id }));
        }
    }
    if items.is_empty() {
        return Err("Choose sources of this workspace".into());
    }
    let mode = if format == "key-cite-in-text" { "in-text" } else { "reference" };
    Ok(json!({ "v": 1, "items": items, "mode": mode }).to_string())
}

fn copy_works(store: &Store, works: Vec<Json>, format: &str) -> Result<String, String> {
    use key_store::citation_keys::{KeyPattern, KeySourceFields, unique_key};
    let pattern = KeyPattern::parse(&store.citation_key_pattern()?)?;
    let sources: Vec<key_store::Source> = works.into_iter().take(5_000).map(super::cite::loose_source).collect::<Result<_, _>>()?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_as_key_cite_names_the_sources_that_exist() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let id = store.insert_source(key_store::SourceInput { kind: "reference".into(), ..Default::default() }).unwrap().id;
        let payload: Json = serde_json::from_str(&cite_payload(&store, &[id.clone(), "missing".into()], "key-cite-in-text").unwrap()).unwrap();
        assert_eq!(payload, json!({ "v": 1, "items": [{ "sourceId": id }], "mode": "in-text" }));
        assert!(cite_payload(&store, &["missing".into()], "key-cite").is_err());
    }
}
