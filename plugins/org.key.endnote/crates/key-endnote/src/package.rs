// org.key.endnote as a plugin package (docs/architecture/plugin-packages.md): finding
// libraries, the preview an import sheet shows, the import itself and the sync main's timer
// asks for, run by this instance in each workspace host. EndNote has no API, so all of it
// reads the library's database file. The library is reached through the host's
// `library.import` seam: after an import or a sync that brought something, indexing and
// lookups start.
use crate::{Configure, ImportOptions, Mode, Progress};
use key_plugin::{Host, Instance, Service, arg};
use key_store::Store;
use serde_json::{Value as Json, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// A library has to hold still this long before a timer's sync reads it: EndNote writes in bursts.
const SETTLE_MS: i64 = 4000;

/// One workspace's EndNote.
pub struct EndNote {
    store: Store,
    library: Option<Service>,
    /// One EndNote import or sync at a time; its progress while it runs.
    running: Mutex<()>,
    progress: Mutex<Option<Progress>>,
    busy: AtomicUsize,
    stopped: AtomicBool,
}

impl EndNote {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("library.import"))))
    }

    pub fn new(store: Store, library: Option<Service>) -> Self {
        Self { store, library, running: Mutex::new(()), progress: Mutex::new(None), busy: AtomicUsize::new(0), stopped: AtomicBool::new(false) }
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    fn report(&self, progress: Progress) {
        if let Ok(mut current) = self.progress.lock() {
            *current = Some(progress);
        }
    }

    /// Ends a run and, when it brought something, lets indexing and lookups start.
    fn finish<T>(&self, result: Result<T, String>, changed: impl Fn(&T) -> bool) -> Result<T, String> {
        if let Ok(mut current) = self.progress.lock() {
            *current = None;
        }
        if result.as_ref().is_ok_and(changed) {
            if let Some(library) = &self.library {
                let _ = library("imported", &Json::Null);
            }
        }
        result
    }

    fn command(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let store = &self.store;
        let report = |p: Progress| self.report(p);
        Some(match command {
            "store_endnote_libraries" => json(json!({ "libraries": crate::libraries() })),
            "store_endnote_preview" => arg::<PathBuf>(args, "path").and_then(|path| json(crate::preview(&path)?)),
            "store_endnote_import" => (|| {
                let path: PathBuf = arg(args, "path")?;
                let options = arg::<Option<ImportOptions>>(args, "options")?.unwrap_or_default();
                let _running = self.running.lock().map_err(|e| e.to_string())?;
                json(self.finish(crate::run(store, &path, &options, Mode::Import, &report), |_| true)?)
            })(),
            "store_endnote_configure" => (|| {
                let change: Configure = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                json(crate::configure(store, change)?)
            })(),
            "store_endnote_status" => crate::status(store).and_then(json),
            "store_endnote_progress" => self.progress.lock().map_err(|e| e.to_string()).and_then(|p| json(p.clone())),
            // Called on a timer: cheap unless the library's database changed.
            "store_endnote_sync" => (|| {
                let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
                // A scheduled sync is skipped while an import or another sync runs.
                let _running = if force {
                    self.running.lock().map_err(|e| e.to_string())?
                } else {
                    match self.running.try_lock() {
                        Ok(guard) => guard,
                        Err(_) => return Ok(json!({ "ran": false })),
                    }
                };
                json(self.finish(crate::sync(store, force, SETTLE_MS, &report), |outcome| outcome.ran)?)
            })(),
            _ => return None,
        })
    }
}

fn json<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl Instance for EndNote {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        if self.stopped.load(Ordering::SeqCst) {
            return Some(Err("EndNote is turned off in Settings › Plugins".into()));
        }
        self.busy.fetch_add(1, Ordering::SeqCst);
        let result = self.command(command, args);
        self.busy.fetch_sub(1, Ordering::SeqCst);
        result
    }

    fn busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst) > 0
    }

    /// A run in flight finishes its pass (key-endnote has no cancel); no new one starts here.
    fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
    }
}

/// Runs a command on an instance (the host's tests and the lifecycle test).
pub fn dispatch(endnote: &EndNote, command: &str, args: &Json) -> Option<Result<Json, String>> {
    endnote.command(command, args)
}
