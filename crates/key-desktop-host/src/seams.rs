// Seams this host provides to the plugin packages it links (key-plugin `Host::provide`;
// plugins.md §2.3). Each is named for what it offers, never for a consumer.
//
// `web.openalex`: web search's OpenAlex client (polite pool, the user's key as fallback,
// retries, its cache) and its readers of OpenAlex's answers:
//   get {path, params: [[name, value]…]} → the JSON body
//   parseWork <an OpenAlex work> → the work in web search's result shape, or null
//   filters <WebFilters> → OpenAlex `filter` values
//   fields → the work fields web search asks for
//
// `library.import`: the library's way in for what reference managers bring (org.key.zotero,
// org.key.endnote, org.key.bibtex):
//   attachFile {id, path} → the source with the file linked (a download is copied into the
//     workspace) and queued for indexing
//   imported → null; sources were added or changed: indexing and OpenAlex lookups start
//   focus {id} → null; that source's lookup goes first (the library's graph around a source)
//
// `library.files`: the library's files (library_store.rs):
//   importFile {path, expectedHash?, collection?} → the import's answer
//   attachKeeping {id, path} → the source, its new file attached keeping the one it had
//   wake {what: "indexer" | "hygiene"} → null (the duplicate count is org.key.library's: asked
//     to count again, nothing while it is off)
//
// `metadata.openalex`: the library's paced, keyed OpenAlex requests (openalex.rs) and Crossref:
//   get {path, params: [[name, value]…]} → {body} or {notFound: true}
//   crossrefNotice {doi} → the most serious notice Crossref lists ({kind, doi, date, …}) or null
//
// `web.identifiers`: a work by its identifier through web search's lookups:
//   resolve {kind: "doi" | "pmid", value} → the work in web search's result shape, or null
//
// `literature.runs`: database search runs (org.key.literature's `db_*` commands, through the
// host's plugin packages, so refused while it is off), by the command's name:
//   connectors | runs | run | results | strategy {…the command's arguments} → its answer
//
// `library.databases`: user databases as a plugin builds on them (org.key.review's records,
// extraction and risk-of-bias databases); writes go through the host's database lifecycle so
// open views refresh and `database.changed` fires:
//   create {title, schema} → {id}: a new database item with that schema
//   apply {id, ops, actor?} → the apply result, at the database's current revision; `actor`
//     names who made audited changes
//
// `library.add`: the library's way in for works found elsewhere (database search), each in web
// search's result shape (`WebResult`):
//   has {works: [WebResult…]} → {"<index>": source id} for the works the library has (the
//     store's matcher; title-only matches count, as on a results page)
//   add {work, collectionId?, lookup?, more?, origin?} → the source move's answer ({source,
//     existed, …}): a work the library has is reconciled with it, never duplicated
//   tag {id, tag} → the tagged source
//   candidate {work} → the work as a source-move candidate (Key's fields, creators, its PDF),
//     web search's reading of it (the library's `source_ingest`)
//
// `citations.text`: what the library asks org.key.citations (citations.rs), each null while
// Citations is off:
//   referenceMarkdown {id} → a source's bibliography entry in the chosen style, as Markdown
//   linkItems {url} → the items a public citation link names
//   readCsl {item} → a CSL-JSON item as a library record ({source, files})
//
// `library.indexer`: the library's indexer, told that values changed (wake → null), or given a
// note just saved to index at once with the links it makes (indexNote {id} → null).
//
// `scheduler.usage`: the kernel's ledger, booking what a plugin's work used
// (record {plugin, tokens} → null).
//
// `metadata.scholarAccess`: what institutional access (org.key.access, which routes an article
// through the reader's institution itself) asks of the host:
//   send {service: seamlessAccess|wugen|doiHandle, base, path, query: [[k, v]…], body?} →
//     {status, body}: one request through web search's bounded client and its memory cache,
//     the service redirectable to a local mock (KEY_WEB_SEAMLESSACCESS_URL, KEY_WEB_WUGEN_URL,
//     KEY_WEB_DOI_URL; web_search/access.rs)
//   directPdf {url} → the address of the article's PDF where its page's address gives it, or
//     null (key-scholar-access, which Find PDF's open-access chain uses too)
//
// `bibtex.records`: records files read by key-biblio:
//   read {content, fileName?} → {format (null when unknown), medline, records: [source input], warnings}
use super::library_store::Library;
use super::web_search::{self, StoreLibrary, WebSearch, filters::WebFilters, identifiers, library::Asked, openalex, types::WebResult};
use std::path::PathBuf;
use key_plugin::{Service, ServiceError};
use key_safe_http::CancellationToken;
use serde_json::{Value as Json, json};
use std::sync::Arc;

pub fn openalex(web: Arc<WebSearch>) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "get" => {
            let path = args["path"].as_str().ok_or_else(|| ServiceError::from("Name an OpenAlex path".to_string()))?;
            let params: Vec<(String, String)> = args["params"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|p| Some((p.get(0)?.as_str()?.to_string(), p.get(1)?.as_str()?.to_string())))
                .collect();
            let pairs: Vec<(&str, &str)> = params.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
            web.openalex_json(path, &pairs, &CancellationToken::active())
                .map_err(|e| ServiceError { message: e.message, retry_after_ms: e.retry_after.map(|d| d.as_millis() as i64) })
        }
        // One raw request (org.key.metadata's lookups: they pace, retry and use the key
        // themselves): {path, params, mailto?, key?} → {status, retryAfterMs, remaining, body}.
        "request" => {
            let path = text(args, "path")?;
            let params: Vec<(String, String)> = args["params"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|p| Some((p.get(0)?.as_str()?.to_string(), p.get(1)?.as_str()?.to_string())))
                .collect();
            let pairs: Vec<(&str, &str)> = params.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
            let response = openalex::request(&web_search::http::send, path, &pairs, args["mailto"].as_str(), args["key"].as_str(), &CancellationToken::active()).map_err(|e| {
                ServiceError::from(match e {
                    web_search::http::SendError::Failed(message) => message,
                    other => format!("{other:?}"),
                })
            })?;
            Ok(json!({
                "status": response.status,
                "retryAfterMs": response.retry_after().map(|d| d.as_millis() as u64),
                "remaining": response.remaining(),
                "body": String::from_utf8_lossy(&response.body),
            }))
        }
        "parseWork" => Ok(openalex::parse_work(args).and_then(|w| serde_json::to_value(w).ok()).unwrap_or(Json::Null)),
        "filters" => {
            let filters: WebFilters = if args.is_null() { WebFilters::default() } else { serde_json::from_value(args.clone()).map_err(|e| ServiceError::from(e.to_string()))? };
            Ok(json!(openalex::filter_param(&filters)))
        }
        "fields" => Ok(json!(openalex::FIELDS)),
        other => Err(ServiceError::from(format!("web.openalex has no method {other}"))),
    })
}

fn missing(seam: &str, method: &str) -> ServiceError {
    ServiceError::from(format!("{seam} has no method {method}"))
}

fn text<'a>(args: &'a Json, key: &str) -> Result<&'a str, ServiceError> {
    args[key].as_str().ok_or_else(|| ServiceError::from(format!("Name the {key}")))
}

pub fn library_files(library: Arc<Library>, root: PathBuf) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "importFile" => {
            let path = PathBuf::from(text(args, "path")?);
            library.import_file(&path, args["expectedHash"].as_str(), &root, args["collection"].as_str()).map_err(ServiceError::from)
        }
        "attachKeeping" => {
            let path = PathBuf::from(text(args, "path")?);
            let source = library.attach_keeping(text(args, "id")?, &path, &root)?;
            serde_json::to_value(source).map_err(|e| ServiceError::from(e.to_string()))
        }
        "wake" => {
            match args["what"].as_str() {
                Some("hygiene") => library.recount_duplicates(),
                _ => library.indexer.wake(),
            }
            Ok(Json::Null)
        }
        other => Err(missing("library.files", other)),
    })
}

/// Answered by org.key.metadata (`metadata_openalex_get`, `metadata_crossref_notice`); refused
/// while it is off.
pub fn metadata_openalex(lookups: super::lookups::Lookups) -> Service {
    Arc::new(move |method: &str, args: &Json| {
        let command = match method {
            "get" => "metadata_openalex_get",
            "crossrefNotice" => "metadata_crossref_notice",
            other => return Err(missing("metadata.openalex", other)),
        };
        lookups.call(command, args).map_err(ServiceError::from)
    })
}

/// `library.events`: open library views refresh (changed → null).
pub fn library_events() -> Service {
    Arc::new(move |method: &str, _args: &Json| match method {
        "changed" => {
            crate::events::library_changed();
            Ok(Json::Null)
        }
        // The change generation (a view compares it to know its snapshot is current).
        "generation" => Ok(json!(crate::events::generation())),
        // A database committed a change: open views of it refresh (`database-changed`).
        "databaseChanged" => {
            text(_args, "databaseId")?;
            let mut payload = json!({"databaseId": _args["databaseId"], "revision": _args["revision"].as_i64().unwrap_or(0)});
            for key in ["rowIds", "createdRowIds", "deletedRowIds", "columns"] {
                if _args[key].is_array() {
                    payload[key] = _args[key].clone();
                }
            }
            crate::events::database_changed_with(payload);
            Ok(Json::Null)
        }
        // A package's own event for main (a finished background run): the kernel journals
        // it when its name is a fact channel (key-kernel `facts::CHANNELS`).
        "emit" => {
            let event = text(_args, "event")?;
            if !event.starts_with("review-") {
                return Err(ServiceError::from(format!("library.events does not carry {event}")));
            }
            crate::events::emit(event, _args["data"].clone());
            Ok(Json::Null)
        }
        // Blocks until something changes after the generation `after` (or `release`), then
        // answers the generation: a package follows changes without polling.
        "wait" => Ok(json!(crate::events::wait_for_change(_args["after"].as_u64().unwrap_or(0)))),
        // Wakes every `wait` (a package stopping ends its waiter).
        "release" => {
            crate::events::release_waiters();
            Ok(Json::Null)
        }
        other => Err(missing("library.events", other)),
    })
}

pub fn scholar_access(web: Arc<WebSearch>, lookups: super::lookups::Lookups) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "send" => {
            let query: Vec<(String, String)> = args["query"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|p| Some((p.get(0)?.as_str()?.to_string(), p.get(1)?.as_str()?.to_string())))
                .collect();
            let asked = web_search::access::Asked {
                service: text(args, "service")?,
                base: text(args, "base")?,
                path: args["path"].as_str().unwrap_or_default(),
                query: &query,
                body: args["body"].as_str().map(str::as_bytes),
            };
            let (status, body) = web_search::access::send(&web, &asked)?;
            Ok(json!({ "status": status, "body": String::from_utf8_lossy(&body) }))
        }
        "directPdf" => Ok(json!(lookups.direct_pdf(text(args, "url")?))),
        other => Err(missing("metadata.scholarAccess", other)),
    })
}

pub fn web_identifiers(web: Arc<WebSearch>) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "resolve" => {
            let kind = match text(args, "kind")? {
                "doi" => "doi",
                "pmid" => "pmid",
                other => return Err(ServiceError::from(format!("Key cannot look up a {other}"))),
            };
            let id = key_store::smart_query::Identifier { kind, value: text(args, "value")?.to_string() };
            let found = identifiers::resolve(&web, &id)?;
            Ok(found.and_then(|(work, _)| serde_json::to_value(work).ok()).unwrap_or(Json::Null))
        }
        other => Err(missing("web.identifiers", other)),
    })
}

pub fn literature_runs(plugins: Arc<std::sync::OnceLock<std::sync::Weak<key_plugin::Plugins>>>) -> Service {
    Arc::new(move |method: &str, args: &Json| {
        if !matches!(method, "connectors" | "runs" | "run" | "results" | "strategy") {
            return Err(missing("literature.runs", method));
        }
        let command = format!("db_{method}");
        let plugins = plugins.get().and_then(std::sync::Weak::upgrade).ok_or_else(|| ServiceError::from("Database search is not ready".to_string()))?;
        match plugins.dispatch(&command, args) {
            Some(Ok(v)) => Ok(v),
            Some(Err(e)) => Err(ServiceError::from(e)),
            None => Err(ServiceError::from(format!("Database search has no {command}"))),
        }
    })
}

/// `reading.lists`: org.key.reading's lists, for a follow that adds what it brings to one
/// (org.key.feeds): `add {id, items}` → `{added, list}`; refused, with the reason, while Reading
/// list is off.
pub fn reading_lists(packages: super::citations::Packages) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "add" => {
            let plugins = packages.get().and_then(std::sync::Weak::upgrade).ok_or_else(|| ServiceError::from("Reading lists are not ready".to_string()))?;
            if !plugins.answers("reading_list_add") {
                return Err(ServiceError::from("Reading list is turned off in Settings › Plugins".to_string()));
            }
            match plugins.dispatch("reading_list_add", args) {
                Some(Ok(v)) => Ok(v),
                Some(Err(e)) => Err(ServiceError::from(e)),
                None => Err(ServiceError::from("Reading list is turned off in Settings › Plugins".to_string())),
            }
        }
        other => Err(missing("reading.lists", other)),
    })
}

/// `bibtex.records`: a bibliography file's records, read by org.key.citations' formats
/// (key-biblio) through the host's bridge; refused, with the reason, while Citations is off.
pub fn bibtex_records(packages: super::citations::Packages) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "read" => {
            let content = text(args, "content")?;
            super::citations::read_records(&packages, content, args["fileName"].as_str()).map_err(ServiceError::from)
        }
        other => Err(missing("bibtex.records", other)),
    })
}

pub fn library_import(store: key_store::Store, root: std::path::PathBuf, indexer: super::search::SearchIndex, lookups: super::lookups::Lookups) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "attachFile" => {
            let id = args["id"].as_str().ok_or_else(|| ServiceError::from("Name a source".to_string()))?;
            let path = args["path"].as_str().ok_or_else(|| ServiceError::from("Name a file".to_string()))?;
            let source = super::library_store::attach_file(&store, id, std::path::Path::new(path), &root)?;
            serde_json::to_value(source).map_err(|e| ServiceError::from(e.to_string()))
        }
        "imported" => {
            indexer.wake();
            // An added source named by `id` (a media file) is looked up first.
            if let Some(id) = args.get("id").and_then(Json::as_str) {
                lookups.focus(id);
            }
            lookups.wake();
            Ok(Json::Null)
        }
        "focus" => {
            lookups.focus(text(args, "id")?);
            Ok(Json::Null)
        }
        other => Err(ServiceError::from(format!("library.import has no method {other}"))),
    })
}

/// `library.records`: the workspace's records (pages and databases) for org.key.databases, whose
/// databases are records of the library (`kind: "database"`): read one (`get`), save one
/// (`save`), several by id (`byId`, visible ones; `fullById` with properties and body), find
/// titles (`titles`) and delete a table database's record (`deleteTable`).
pub fn library_records(library: key_library::Library) -> Service {
    fn out<T: serde::Serialize>(value: T) -> Result<Json, ServiceError> {
        serde_json::to_value(value).map_err(|e| ServiceError::from(e.to_string()))
    }
    fn ids(args: &Json) -> Result<Vec<String>, ServiceError> {
        serde_json::from_value(args["ids"].clone()).map_err(|e| ServiceError::from(e.to_string()))
    }
    Arc::new(move |method: &str, args: &Json| match method {
        "get" => out(library.workspace_record(text(args, "id")?)?),
        "save" => {
            let id = args["id"].as_str();
            let revision = args["expectedRevision"].as_i64();
            out(library.save_record(id, text(args, "kind")?, args["title"].as_str().unwrap_or_default(), &args["properties"], args["body"].as_str().unwrap_or_default(), revision)?)
        }
        "byId" => out(library.records_by_id(&ids(args)?)?),
        "fullById" => out(library.full_records_by_id(&ids(args)?, args["includeBody"].as_bool().unwrap_or(false))?),
        "titles" => {
            let limit = args["limit"].as_u64().unwrap_or(500) as usize;
            let offset = args["offset"].as_u64().unwrap_or(0) as usize;
            out(library.record_titles(args["text"].as_str().unwrap_or_default(), limit, offset)?)
        }
        "deleteTable" => out(library.delete_table_record(text(args, "id")?)?),
        other => Err(missing("library.records", other)),
    })
}

/// `workspace.settings`: what org.key.citations reads of the settings: this workspace's own
/// citation style and locale (`citation`: `{ style, locale }`, null where it follows the app)
/// and the app's settings file (`app`, read each time so a change applies at once).
pub fn workspace_settings(store: key_store::Store) -> Service {
    Arc::new(move |method: &str, _args: &Json| match method {
        "citation" => {
            let (style, locale) = super::workspace_settings::citation_override(&store);
            Ok(json!({ "style": style, "locale": locale }))
        }
        "app" => Ok(super::workspace_settings::app_file()),
        other => Err(missing("workspace.settings", other)),
    })
}

/// `scheduler.jobs`: a plugin's long job (an analysis run) holds a background slot of the
/// scheduler's ledger from `begin` (which waits for it) to `finish`; `runNow {plugin, job}` asks
/// the kernel to run one of the plugin's manifest jobs at once (`{asked}`).
pub fn scheduler_jobs() -> Service {
    Arc::new(move |method: &str, args: &Json| -> Result<Json, ServiceError> {
        match method {
            "begin" => {
                let plugin = text(args, "plugin")?;
                Ok(json!({ "ticket": super::scheduler_host::begin_job(plugin) }))
            }
            // A package's own manifest job, now (the scheduler's `scheduler.job.run`, as it).
            "runNow" => Ok(json!({ "asked": super::scheduler_host::run_job_now(text(args, "plugin")?, text(args, "job")?) })),
            // A database tab's residency (shown, warm, put away), for the ledger.
            "residency" => {
                super::scheduler_host::database_residency(text(args, "target")?, text(args, "state")?);
                Ok(Json::Null)
            }
            "finish" => {
                let ticket = args.get("ticket").and_then(Json::as_u64).ok_or_else(|| ServiceError::from("Name the job's ticket".to_string()))?;
                Ok(json!({ "finished": super::scheduler_host::finish_job(ticket, args.get("ok").and_then(Json::as_bool).unwrap_or(true)) }))
            }
            other => Err(missing("scheduler.jobs", other)),
        }
    })
}

/// `library.indexer`: the library's word to indexing (org.key.search, through search.rs). A saved
/// note's links are recorded here whether Search is on or off; its passages are Search's.
pub fn indexer(indexer: super::search::SearchIndex, store: key_store::Store) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "wake" => {
            indexer.wake();
            Ok(Json::Null)
        }
        // Idle and not paused: background lookups wait for it.
        "idle" => Ok(json!(!indexer.is_paused() && !indexer.is_busy())),
        // A note just saved (org.key.notes): its passages and the links it makes, at once.
        "indexNote" => {
            let id = args["id"].as_str().ok_or_else(|| ServiceError::from("Name the note".to_string()))?;
            let note = store.note(id).map_err(ServiceError::from)?.ok_or_else(|| ServiceError::from(format!("No note {id}")))?;
            super::search::index_note_links(&store, &note).map_err(ServiceError::from)?;
            indexer.index_note(&note.id);
            Ok(Json::Null)
        }
        // What the person opened is indexed first (`keys`: `file:<id>`, `source:<id>`).
        "prioritize" => {
            let keys: Vec<String> = serde_json::from_value(args["keys"].clone()).map_err(|e| ServiceError::from(e.to_string()))?;
            indexer.prioritize(&keys, "opened");
            Ok(Json::Null)
        }
        other => Err(ServiceError::from(format!("library.indexer has no method {other}"))),
    })
}

pub fn citations_text(packages: super::citations::Packages) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "referenceMarkdown" => Ok(super::citations::reference_markdown(&packages, text(args, "id")?).map_or(Json::Null, Json::String)),
        "linkItems" => Ok(super::citations::link_items(&packages, text(args, "url")?).unwrap_or(Json::Null)),
        "readCsl" => Ok(super::citations::read_csl(&packages, &args["item"]).unwrap_or(Json::Null)),
        other => Err(missing("citations.text", other)),
    })
}

/// `cite.processor` (single, org.key.citations): citations in a style, for exports that cite
/// (annotation.export). `render` takes `store_cite_render`'s arguments. While Citations is off
/// it answers an error, and its caller goes on without citations.
pub fn cite_processor(packages: super::citations::Packages) -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "render" => match super::citations::render(&packages, args) {
            Some(result) => result.map_err(ServiceError::from),
            None => Err(ServiceError::from("Citations is turned off in Settings › Plugins".to_string())),
        },
        other => Err(missing("cite.processor", other)),
    })
}

pub fn usage() -> Service {
    Arc::new(move |method: &str, args: &Json| match method {
        "record" => {
            let plugin = args["plugin"].as_str().ok_or_else(|| ServiceError::from("Name the plugin".to_string()))?;
            super::scheduler_host::tokens(plugin, args["tokens"].as_u64().unwrap_or(0));
            Ok(Json::Null)
        }
        other => Err(ServiceError::from(format!("scheduler.usage has no method {other}"))),
    })
}

pub(super) fn library_add(web: Arc<WebSearch>, library: Arc<Library>, root: PathBuf) -> Service {
    Arc::new(move |method: &str, args: &Json| {
        let store = StoreLibrary { library: &library, root: &root };
        let work = |value: &Json| serde_json::from_value::<WebResult>(value.clone()).map_err(|e| ServiceError::from(format!("Not a work: {e}")));
        match method {
            "has" => {
                let mut asked = Vec::new();
                for (i, value) in args["works"].as_array().into_iter().flatten().enumerate() {
                    asked.push(Asked { key: i.to_string(), ..Asked::from(&work(value)?) });
                }
                Ok(Json::Object(web_search::library::existing(&store, &asked, false)))
            }
            "add" => web_search::add_to_library(
                &web,
                &store,
                work(&args["work"])?,
                args["collectionId"].as_str(),
                args["lookup"].as_bool().unwrap_or(false),
                &args["more"],
                &args["origin"],
            )
            .map_err(ServiceError::from),
            "tag" => {
                let (Some(id), Some(tag)) = (args["id"].as_str(), args["tag"].as_str()) else { return Err(ServiceError::from("Name a source and a tag".to_string())) };
                web_search::Library::tag(&store, id, tag).map_err(ServiceError::from)
            }
            "candidate" => {
                let candidate = super::source_move::work_candidate(&args["work"]).map_err(ServiceError::from)?;
                serde_json::to_value(candidate).map_err(|e| ServiceError::from(e.to_string()))
            }
            other => Err(ServiceError::from(format!("library.add has no method {other}"))),
        }
    })
}
