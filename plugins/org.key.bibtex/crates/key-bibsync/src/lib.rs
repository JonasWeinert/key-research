//! org.key.bibtex (docs/architecture/plugin-packages.md): linked .bib files kept in sync both
//! ways with the app that owns them (JabRef, BibDesk; `bibsync`), and automatic exports, files
//! rewritten whenever the library changes (`autoexport`). Parsing, matching and writing are the
//! library's import and export (key-biblio); attaching files and waking indexing and lookups go
//! through the host's `library.import` seam.
pub mod autoexport;
pub mod bibsync;

use bibsync::{Options, Outcome};
use key_plugin::{Host, Instance, Service, arg};
use key_store::Store;
use serde_json::{Value as Json, json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

key_plugin::register! {
    id: "org.key.bibtex",
    manifest: "../../../manifest.json",
    commands: ["store_bib_links", "store_bib_link", "store_bib_link_update", "store_bib_unlink", "store_bib_sync", "store_autoexport_"],
    start: BibTex::start,
    actions: {
        "library.bibFile.list" => "store_bib_links",
        "library.bibFile.link" => "store_bib_link",
        "library.bibFile.update" => "store_bib_link_update",
        "library.bibFile.unlink" => "store_bib_unlink",
        "library.bibFile.sync" => "store_bib_sync",
        "library.autoExport.targets" => "store_autoexport_targets",
        "library.autoExport.save" => "store_autoexport_save",
        "library.autoExport.remove" => "store_autoexport_remove",
        "library.autoExport.run" => "store_autoexport_run",
    },
}

/// How often the auto-export watcher looks at the library.
const POLL: Duration = Duration::from_millis(1500);
/// How long the library stays unchanged before files are written.
const SETTLE: Duration = Duration::from_millis(1200);

/// One workspace's linked .bib files and automatic exports.
pub struct BibTex {
    store: Store,
    library: Option<Service>,
    /// One sync at a time: two runs over one file would each write what the other just read.
    running: Mutex<()>,
    busy: Arc<AtomicUsize>,
    stopped: Arc<AtomicBool>,
}

impl BibTex {
    /// The instance, with its auto-export watcher running.
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        let bibtex = Self::new(host.store.clone(), host.service("library.import"));
        bibtex.watch();
        Ok(Arc::new(bibtex))
    }

    /// The instance without its watcher (tests).
    pub fn new(store: Store, library: Option<Service>) -> Self {
        Self { store, library, running: Mutex::new(()), busy: Default::default(), stopped: Default::default() }
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    /// Watches the library: when it has changed and then stayed still for a moment, the
    /// auto-export files are rewritten (each only when its text would change). Sources get
    /// their citation keys first, so a file has them from its first write. Ends with `stop`.
    pub fn watch(&self) {
        let store = self.store.clone();
        let stopped = self.stopped.clone();
        let busy = self.busy.clone();
        let _ = std::thread::Builder::new().name("key-autoexport-watch".into()).spawn(move || {
            key_store::priority::set_thread_class(key_store::priority::Class::Background);
            let mut seen = String::new();
            let mut changed_at: Option<Instant> = None;
            let mut stamp = None;
            while !stopped.load(Ordering::SeqCst) {
                std::thread::sleep(POLL);
                if stopped.load(Ordering::SeqCst) {
                    break;
                }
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
                if autoexport::targets(&store).is_ok_and(|t| !t.is_empty()) {
                    busy.fetch_add(1, Ordering::SeqCst);
                    let _ = store.ensure_citation_keys();
                    let _ = autoexport::run(&store, None);
                    busy.fetch_sub(1, Ordering::SeqCst);
                }
                // What the run itself changed (keys) is not a new change.
                if let Ok(after) = store.library_fingerprint() {
                    seen = after;
                }
            }
        });
    }

    fn attach(&self, id: &str, file: &Path) -> Result<(), String> {
        let library = self.library.as_ref().ok_or("The library cannot attach files here")?;
        library("attachFile", &json!({ "id": id, "path": file })).map(|_| ()).map_err(|e| e.message)
    }

    /// New sources are indexed and looked up like any import's.
    fn imported(&self, changed: bool) {
        if let (true, Some(library)) = (changed, &self.library) {
            let _ = library("imported", &Json::Null);
        }
    }

    fn command(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let store = &self.store;
        let attach = |id: &str, file: &Path| self.attach(id, file);
        Some(match command {
            "store_bib_links" => bibsync::links(store).map(|links| json!({ "links": links })),
            // Links a file and syncs it once: its entries come into Key.
            "store_bib_link" => (|| {
                let path: PathBuf = arg(args, "path")?;
                let _running = self.running.lock().map_err(|e| e.to_string())?;
                let link = bibsync::link(store, &path, arg(args, "collectionId")?, arg::<Option<Options>>(args, "options")?, &attach)?;
                self.imported(true);
                json(link)
            })(),
            // `collectionId: null` unbinds the collection; left out, it stays.
            "store_bib_link_update" => (|| {
                let id: String = arg(args, "id")?;
                let collection = match args.get("collectionId") {
                    Some(_) => Some(arg::<Option<String>>(args, "collectionId")?),
                    None => None,
                };
                let _running = self.running.lock().map_err(|e| e.to_string())?;
                json(bibsync::update(store, &id, collection, arg(args, "options")?, arg(args, "paused")?)?)
            })(),
            "store_bib_unlink" => (|| {
                let id: String = arg(args, "id")?;
                let _running = self.running.lock().map_err(|e| e.to_string())?;
                bibsync::unlink(store, &id)?;
                Ok(json!({}))
            })(),
            "store_bib_sync" => (|| {
                let id: Option<String> = arg(args, "id")?;
                let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
                // The timer does not queue behind a run; a sync asked for by hand waits its turn.
                let _running = match force {
                    true => self.running.lock().map_err(|e| e.to_string())?,
                    false => match self.running.try_lock() {
                        Ok(guard) => guard,
                        Err(_) => return json(Outcome::default()),
                    },
                };
                let outcome = bibsync::sync(store, id.as_deref(), force, &attach)?;
                self.imported(outcome.links.iter().any(|l| l.report.as_ref().is_some_and(|r| r.added > 0)));
                json(outcome)
            })(),
            "store_autoexport_targets" => autoexport::targets(store).and_then(json),
            "store_autoexport_save" => arg::<autoexport::Target>(args, "target").and_then(|t| json(autoexport::upsert(store, t)?)),
            "store_autoexport_remove" => arg::<String>(args, "id").and_then(|id| {
                autoexport::remove(store, &id)?;
                Ok(json!(true))
            }),
            "store_autoexport_run" => arg::<Option<String>>(args, "id").and_then(|id| json(autoexport::run(store, id.as_deref())?)),
            _ => return None,
        })
    }
}

fn json<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl Instance for BibTex {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        if self.stopped.load(Ordering::SeqCst) {
            return Some(Err("BibTeX files is turned off in Settings › Plugins".into()));
        }
        self.busy.fetch_add(1, Ordering::SeqCst);
        let result = self.command(command, args);
        self.busy.fetch_sub(1, Ordering::SeqCst);
        result
    }

    fn busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst) > 0
    }

    /// The watcher ends at its next look; no auto-export or sync starts here again.
    fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
    }
}

impl Drop for BibTex {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::SeqCst);
    }
}

/// Runs a command on an instance (the host's tests and the lifecycle test).
pub fn dispatch(bibtex: &BibTex, command: &str, args: &Json) -> Option<Result<Json, String>> {
    bibtex.command(command, args)
}
