//! org.key.metadata (docs/architecture/plugin-packages.md): identifies sources and keeps their
//! metadata current. The OpenAlex lookups (on import, on request and of older PDFs in the
//! background; the kernel scheduler's `lookups` job), Crossref and Semantic Scholar title matches, cached metrics, "Update
//! metadata…", retraction and correction notices (and their weekly recheck, the `retractions` job), site, journal and
//! publisher icons (and the daily sweep of their shared store, the `icons` job), and the address of an article's PDF where its page's address gives it
//! (`direct_pdf`, which Find PDF's open-access chain and institutional access use).
//!
//! What it finds is stored on the library's shared rows, so the data stays in key-store behind
//! its seams (`openalex.rs`, `identify.rs`, `refresh.rs`, `retractions.rs`, `icons.rs`): the
//! library's lists, filters, sorting, formulas and pages read those fields. Turned off, its
//! actions and commands are refused, its jobs leave the scheduler, no icon is fetched, and
//! what was found stays where it is: fields, notices and icons keep showing.
//!
//! Host-only commands (`metadata_*`) are how the host reaches it: ask for lookups now and focus them,
//! its options, OpenAlex and Crossref for other plugins (the host's `metadata.openalex` seam),
//! the PDF address, and icons for saved and previewed pages. Each answers "turned off" while
//! the plugin is off, and the host goes on without it.
pub mod icons;
pub mod lookups;
pub mod pdf;
pub mod retractions;
pub mod split;
pub mod urls;

pub use pdf::direct_pdf;

use key_plugin::{Host, Instance, Service, Store, arg};
use lookups::{Fail, Lookups};
use serde_json::{Value as Json, json};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.metadata",
    manifest: "../../../manifest.json",
    // The renderer's, main's and the host's existing command names, so the move changes no
    // behaviour; `metadata_` are the host's own ways in.
    commands: [
        "store_enrich", "store_enrich_options", "store_key_usage", "store_refresh", "store_openalex_", "store_add_work",
        "store_refresh_metadata", "store_apply_metadata", "store_add_published",
        "store_retractions", "store_retractions_seen", "store_retraction_dismiss", "store_retraction_check",
        "metadata_",
    ],
    start: Metadata::start,
    actions: {
        "metadata.enrich" => "store_enrich",
        "metadata.metrics.get" => "metadata_refresh_source",
        "metadata.person.refresh" => "metadata_refresh_person",
        "metadata.venue.refresh" => "metadata_refresh_venue",
        "metadata.citationsByYear.get" => "store_openalex_extra",
        "metadata.cited.fill" => "store_openalex_cited",
        "metadata.work.get" => "store_openalex_work",
        "metadata.preview" => "store_refresh_metadata",
        "metadata.apply" => "store_apply_metadata",
        "metadata.published.add" => "store_add_published",
        "metadata.retraction.list" => "store_retractions",
        "metadata.retraction.markSeen" => "store_retractions_seen",
        "metadata.retraction.dismiss" => "store_retraction_dismiss",
        "metadata.retraction.check" => "store_retraction_check",
        // The scheduler's jobs (manifest `scheduling.jobs`).
        "metadata.lookups.run" => "metadata_lookups_run",
        "metadata.retraction.recheck" => "metadata_retraction_recheck",
        "metadata.icons.sweep" => "metadata_icons_sweep",
        "library.source.split" => "metadata_split",
    },
}

/// The seams the host lends the plugin, each optional (a host without one goes without).
#[derive(Clone, Default)]
pub struct Seams {
    /// `web.openalex` (`request`): web search's OpenAlex client.
    pub openalex: Option<Service>,
    /// `library.events` (`changed`): open views refresh.
    pub events: Option<Service>,
    /// `library.files` (`wake`): the indexer and the duplicate count after an edit.
    pub files: Option<Service>,
    /// `library.indexer` (`idle`): background lookups wait for indexing.
    pub indexer: Option<Service>,
    /// `pdf.text` (`open`, `close`): a book PDF's contents, for splitting it into chapters.
    pub text: Option<Service>,
    /// `scheduler.jobs` (`begin`, `finish`): lookups are booked as background work; `runNow`:
    /// the plugin's own job runs at once (`scheduler.job.run`).
    pub jobs: Option<Service>,
}

impl Seams {
    pub fn from_host(host: &Host) -> Self {
        Self {
            openalex: host.service("web.openalex"),
            events: host.service("library.events"),
            files: host.service("library.files"),
            indexer: host.service("library.indexer"),
            jobs: host.service("scheduler.jobs"),
            text: host.service("pdf.text"),
        }
    }

    pub fn library_changed(&self) {
        if let Some(events) = &self.events {
            let _ = events("changed", &Json::Null);
        }
    }

    /// After an edit: the indexer and the duplicate count look again.
    pub fn wake_library(&self) {
        if let Some(files) = &self.files {
            let _ = files("wake", &json!({ "what": "indexer" }));
            let _ = files("wake", &json!({ "what": "hygiene" }));
        }
    }

    /// Whether indexing is idle and not paused (true without an indexer).
    pub fn indexing_idle(&self) -> bool {
        match &self.indexer {
            Some(indexer) => indexer("idle", &Json::Null).ok().and_then(|v| v.as_bool()).unwrap_or(false),
            None => true,
        }
    }

    /// Asks the kernel's scheduler to run one of the plugin's jobs now; false without one.
    pub fn run_job_now(&self, job: &str) -> bool {
        self.jobs
            .as_ref()
            .and_then(|jobs| jobs("runNow", &json!({ "plugin": "org.key.metadata", "job": job })).ok())
            .and_then(|v| v["asked"].as_bool())
            .unwrap_or(false)
    }

    /// Runs `work` holding a background slot of the scheduler's ledger.
    pub fn background<T>(&self, work: impl FnOnce() -> T) -> T {
        let ticket = self.jobs.as_ref().and_then(|jobs| jobs("begin", &json!({ "plugin": "org.key.metadata" })).ok()).and_then(|v| v["ticket"].as_u64());
        let result = work();
        if let (Some(jobs), Some(ticket)) = (&self.jobs, ticket) {
            let _ = jobs("finish", &json!({ "ticket": ticket, "ok": true }));
        }
        result
    }
}

/// The plugin in one workspace host.
pub struct Metadata {
    lookups: Lookups,
    seams: Seams,
}

impl Metadata {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), Seams::from_host(host))))
    }

    pub fn new(store: Store, seams: Seams) -> Self {
        lookups::set_transport(seams.openalex.clone());
        let lookups = Lookups::start(store, seams.clone());
        // Older PDFs are looked up only while indexing is idle, and not while it is paused.
        let gate = seams.clone();
        lookups.set_backfill_gate(move || gate.indexing_idle());
        retractions::ask_early(&lookups);
        Self { lookups, seams }
    }

    /// The host's own ways in.
    fn host_command(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        let lookups = &self.lookups;
        Some(match command {
            // A source was added or changed: look it up (first, when named).
            "metadata_wake" => {
                if let Some(id) = args.get("id").and_then(Json::as_str) {
                    lookups.focus(id);
                }
                lookups.wake();
                Ok(Json::Null)
            }
            // The scheduler's jobs: lookups, and the retraction recheck.
            "metadata_lookups_run" => Ok(lookups.run()),
            "metadata_retraction_recheck" => Ok(retractions::recheck(lookups)),
            "metadata_icons_sweep" => Ok(icons::sweep(&lookups.store, lookups.age())),
            "metadata_focus" => arg::<String>(args, "id").map(|id| {
                lookups.focus(&id);
                Json::Null
            }),
            // Workspace Settings changed this workspace's own lookups choice.
            "metadata_own_auto" => arg::<Option<bool>>(args, "own").map(|own| {
                lookups.set_own_auto(own);
                Json::Null
            }),
            "metadata_options" => {
                let options = lookups.options();
                Ok(json!({ "auto": options.auto, "mailto": options.mailto }))
            }
            // The library's paced, keyed OpenAlex requests and Crossref, for other plugins.
            "metadata_openalex_get" => (|| {
                let path: String = arg(args, "path")?;
                let params: Vec<(String, String)> = args["params"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|p| Some((p.get(0)?.as_str()?.to_string(), p.get(1)?.as_str()?.to_string())))
                    .collect();
                let pairs: Vec<(&str, &str)> = params.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
                match lookups::get(&path, &pairs, &lookups.options()) {
                    Ok(body) => Ok(json!({ "body": body })),
                    Err(Fail::NotFound) => Ok(json!({ "notFound": true })),
                    Err(fail) => Err(fail.message()),
                }
            })(),
            "metadata_crossref_notice" => arg::<String>(args, "doi").and_then(|doi| {
                let notice = retractions::crossref_notice(&doi, &lookups.options().mailto)?;
                Ok(serde_json::to_value(notice).unwrap_or(Json::Null))
            }),
            // A book into chapter references (library.source.split).
            "metadata_split" => split::split(&lookups.store, self.seams.text.as_ref(), &lookups.options().mailto, args).inspect(|out| {
                if out["ids"].as_array().is_some_and(|ids| !ids.is_empty()) {
                    self.seams.library_changed();
                    self.seams.wake_library();
                }
            }),
            "metadata_direct_pdf" => arg::<String>(args, "url").map(|url| json!(direct_pdf(&url))),
            // Site icons: for a page about to be saved (the Save preview), and after a save.
            "metadata_icon_preview" => (|| {
                let url: String = arg(args, "url")?;
                let html: String = arg(args, "html")?;
                Ok(icons::for_preview(&lookups.store, &url, &html, &args["page"]).unwrap_or(Json::Null))
            })(),
            "metadata_icon_capture" => (|| {
                let id: String = arg(args, "id")?;
                let url: String = arg(args, "url")?;
                let html: Option<String> = arg(args, "html")?;
                icons::capture_later(lookups.store.clone(), id, url, html, icons::extension_links(&args["page"]));
                Ok(Json::Null)
            })(),
            _ => return None,
        })
    }
}

impl Instance for Metadata {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        lookups::dispatch(&self.lookups, command, args)
            .or_else(|| retractions::dispatch(&self.lookups, command, args))
            .or_else(|| self.host_command(command, args))
    }

    /// A run of the lookups job in flight keeps the host awake.
    fn busy(&self) -> bool {
        self.lookups.busy()
    }

    fn stop(&self) {
        self.lookups.stop();
        lookups::set_transport(None);
    }
}
