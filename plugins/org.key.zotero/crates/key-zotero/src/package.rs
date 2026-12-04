// org.key.zotero as a plugin package (docs/architecture/plugin-packages.md): the host commands
// the Zotero sheet, Settings and main's sync timers call, run by this instance in each
// workspace host. What the host held for Zotero (one import or sync at a time, its progress)
// is the instance's now. The library is reached through the host's `library.import` seam:
// after an import or a sync that brought something, indexing and lookups start.
use crate::{ImportOptions, Mode, Progress, plugin, webapi};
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
    /// The Zotero Web API key, as main told it (from Key's secret store); only in memory.
    web_key: Mutex<Option<String>>,
}

impl Zotero {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("library.import"))))
    }

    pub fn new(store: Store, library: Option<Service>) -> Self {
        Self { store, library, running: Mutex::new(()), progress: Default::default(), busy: AtomicUsize::new(0), stopped: AtomicBool::new(false), web_key: Mutex::new(None) }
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
        // The route the person chose: the Web API or the Key Sync plugin, never both.
        let outcome = if webapi::configured(&self.store) {
            let key = self.web_key();
            webapi::sync(&self.store, &webapi::HttpWebTransport, key.as_deref(), force, &self.report())
        } else {
            plugin::sync(&self.store, force, &self.report())
        };
        *self.progress.lock().map_err(|e| e.to_string())? = None;
        if outcome.as_ref().is_ok_and(|o| o.ran) {
            self.imported();
        }
        outcome
    }

    fn web_key(&self) -> Option<String> {
        self.web_key.lock().ok().and_then(|k| k.clone()).filter(|k| !k.trim().is_empty())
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
                        let pace = plugin::next_delay(&root, outcome.connection.as_ref(), false);
                        outcome.next_ms = Some(if webapi::configured(&self.store) { outcome.next_ms.unwrap_or(0).max(pace).max(webapi::WEB_EVERY_MS) } else { pace });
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
            // The Web API route. Main tells the key (never stored here, never answered).
            "store_zotero_web_key" => (|| {
                let key = arg::<Option<String>>(args, "apiKey")?.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
                *self.web_key.lock().map_err(|e| e.to_string())? = key;
                Ok(json!({}))
            })(),
            "store_zotero_web_probe" => {
                let base = arg::<Option<String>>(args, "baseUrl").ok().flatten();
                json(webapi::probe(Some(&self.store), &webapi::HttpWebTransport, self.web_key().as_deref(), base.as_deref()))
            }
            "store_zotero_web_configure" => (|| {
                let configure: webapi::WebConfigure = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
                let _running = self.running.lock().map_err(|e| e.to_string())?;
                json(webapi::configure(&self.store, configure, self.web_key().is_some())?)
            })(),
            "store_zotero_web_status" => webapi::status(&self.store, self.web_key().is_some()).and_then(json),
            // Which route keeps this workspace in sync: "webApi", "plugin" or null.
            "store_zotero_route" => json(json!({ "route": webapi::route(&self.store) })),
            // Conflicts the person settled (through kernel.sync.conflicts): applied by the next sync.
            "store_zotero_resolve" => (|| {
                #[derive(serde::Deserialize)]
                struct Choice {
                    key: String,
                    name: String,
                    choice: String,
                }
                let choices: Vec<Choice> = arg(args, "choices")?;
                let count = crate::resolve(&self.store, &choices.into_iter().map(|c| (c.key, c.name, c.choice)).collect::<Vec<_>>())?;
                Ok(json!({ "resolved": count }))
            })(),
            "store_zotero_progress" => self.progress.lock().map_err(|e| e.to_string()).and_then(|p| json(p.clone())),
            "store_zotero_status" => crate::last_run(&self.store).and_then(json),
            // Called on a timer while sync is on: cheap unless zotero.sqlite changed.
            "store_zotero_sync" => (|| {
                let force = arg::<Option<bool>>(args, "force")?.unwrap_or(false);
                // The plugin keeps this library in sync instead.
                if plugin::configured(&self.store) || webapi::configured(&self.store) {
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
