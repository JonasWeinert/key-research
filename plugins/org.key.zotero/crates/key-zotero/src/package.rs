// org.key.zotero as a plugin package (docs/architecture/plugin-packages.md): the host commands
// the Zotero sheet, Settings and main's sync timers call, run by this instance in each
// workspace host. What the host held for Zotero (one import or sync at a time, its progress)
// is the instance's now. The library is reached through the host's `library.import` seam:
// after an import or a sync that brought something, indexing and lookups start.
use crate::{ImportOptions, Mode, Progress, plugin};
use key_plugin::{Host, Instance, Service, arg};
use key_store::Store;
use serde_json::{Value as Json, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// One workspace's Zotero.
pub struct Zotero {
    store: Store,
    library: Option<Service>,
    /// One Zotero import or sync at a time; its progress while it runs.
    running: Mutex<()>,
    progress: Arc<Mutex<Option<Progress>>>,
    busy: AtomicUsize,
    stopped: AtomicBool,
}

impl Zotero {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("library.import"))))
    }

    pub fn new(store: Store, library: Option<Service>) -> Self {
        Self { store, library, running: Mutex::new(()), progress: Default::default(), busy: AtomicUsize::new(0), stopped: AtomicBool::new(false) }
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    /// New sources are indexed and looked up like any import's.
    fn imported(&self) {
        if let Some(library) = &self.library {
            let _ = library("imported", &Json::Null);
        }
    }

    fn report(&self) -> impl Fn(Progress) + '_ {
        move |p| {
            if let Ok(mut current) = self.progress.lock() {
                *current = Some(p);
            }
        }
    }

    fn run(&self, options: &ImportOptions, mode: Mode) -> Result<crate::ImportReport, String> {
        let _running = self.running.lock().map_err(|e| e.to_string())?;
        let report = crate::run(&self.store, options, mode, &self.report());
        *self.progress.lock().map_err(|e| e.to_string())? = None;
        self.imported();
        report
    }

    /// One sync through the Key Sync Zotero plugin. A scheduled one is skipped while another
    /// run holds the lock; a forced one (set up, "Sync now") waits for it, so it is never lost.
    fn plugin_sync(&self, force: bool) -> Result<plugin::Outcome, String> {
        let _running = if force {
            self.running.lock().map_err(|e| e.to_string())?
        } else {
            match self.running.try_lock() {
                Ok(guard) => guard,
                Err(_) => return Ok(plugin::Outcome::default()),
            }
        };
        let outcome = plugin::sync(&self.store, force, &self.report());
        *self.progress.lock().map_err(|e| e.to_string())? = None;
        if outcome.as_ref().is_ok_and(|o| o.ran) {
            self.imported();
        }
        outcome
    }

    fn command(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let options = || serde_json::from_value::<ImportOptions>(args.clone()).map_err(|e| e.to_string());
        Some(match command {
            "store_import_zotero" => options().and_then(|o| json(self.run(&o, Mode::Import)?)),
            "store_zotero_location" => json(crate::default_data_dir()),
            // The import dialogue: collections with counts, and what the chosen options cover.
            "store_zotero_preview" => options().and_then(|o| json(crate::preview(&o)?)),
            // Every top-level Zotero item, for choosing papers one by one.
            "store_zotero_items" => options().and_then(|o| json(crate::items(&o)?)),
            // Sync through the Key Sync plugin: whether Zotero and the plugin answer, the
            // sync's settings, one sync, and its status.
            "store_zotero_plugin_probe" => json(plugin::probe_with(
                Some(&self.store),
                arg::<Option<u16>>(args, "port").ok().flatten(),
                arg::<Option<String>>(args, "token").ok().flatten(),
                &arg::<Option<Vec<PathBuf>>>(args, "tokenFrom").ok().flatten().unwrap_or_default(),
            )),
            "store_zotero_plugin_configure" => (|| {
                let configure: plugin::Configure = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                json(plugin::configure(&self.store, configure)?)
            })(),
            // `schedule`: the app's timer asks, and is told when to ask again (`nextMs`);
            // a failure is then an outcome too, so the pace backs off.
            "store_zotero_plugin_sync" => (|| {
                let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
                let schedule = arg::<Option<bool>>(args, "schedule")?.unwrap_or(false);
                let root = self.store.root().to_path_buf();
                if force {
                    plugin::reset_delay(&root);
                }
                match self.plugin_sync(force) {
                    Ok(mut outcome) => {
                        outcome.next_ms = Some(plugin::next_delay(&root, outcome.connection.as_ref(), false));
                        json(outcome)
                    }
                    Err(error) => {
                        let next = plugin::next_delay(&root, None, true);
                        if !schedule {
                            return Err(error);
                        }
                        Ok(json!({ "ran": false, "connection": "error", "message": error, "nextMs": next }))
                    }
                }
            })(),
            "store_zotero_plugin_status" => plugin::status(&self.store).and_then(json),
            "store_zotero_progress" => self.progress.lock().map_err(|e| e.to_string()).and_then(|p| json(p.clone())),
            "store_zotero_status" => crate::last_run(&self.store).and_then(json),
            // Called on a timer while sync is on: cheap unless zotero.sqlite changed.
            "store_zotero_sync" => (|| {
                let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
                // The plugin keeps this library in sync instead.
                if plugin::configured(&self.store) {
                    return Ok(json!({ "ran": false, "reason": "plugin" }));
                }
                let Some(options) = crate::last_run(&self.store)?.options else {
                    return Ok(json!({ "ran": false, "reason": "never-imported" }));
                };
                let data_dir = options.data_dir.clone().or_else(crate::default_data_dir).ok_or("No Zotero library found.")?;
                if !force && !crate::changed_since_last_run(&self.store, &data_dir, 4000)? {
                    return Ok(json!({ "ran": false }));
                }
                let Ok(running) = self.running.try_lock() else {
                    return Ok(json!({ "ran": false, "reason": "busy" }));
                };
                drop(running);
                let report = self.run(&options, Mode::Sync)?;
                Ok(json!({ "ran": true, "report": report }))
            })(),
            _ => return None,
        })
    }
}

fn json<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

impl Instance for Zotero {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        if self.stopped.load(Ordering::SeqCst) {
            return Some(Err("Zotero is turned off in Settings › Plugins".into()));
        }
        self.busy.fetch_add(1, Ordering::SeqCst);
        let result = self.command(command, args);
        self.busy.fetch_sub(1, Ordering::SeqCst);
        result
    }

    fn busy(&self) -> bool {
        self.busy.load(Ordering::SeqCst) > 0
    }

    /// An import or sync in flight finishes its current pass (key-zotero has no cancel); no
    /// new one starts on this instance.
    fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
    }
}

/// Runs a command on an instance (the host's tests and the lifecycle test).
pub fn dispatch(zotero: &Zotero, command: &str, args: &Json) -> Option<Result<Json, String>> {
    zotero.command(command, args)
}
