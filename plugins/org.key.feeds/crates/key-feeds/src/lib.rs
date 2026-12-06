// org.key.feeds (docs/architecture/plugin-packages.md): following feeds and alerts, and the
// checks that fill the Inbox. What is followed and its fetch state are feeds' own table
// (subscriptions.rs); what it brings is delivered into the library's Inbox (key-store
// inbox.rs, `Store::deliver_to_inbox`), which works without feeds. Subscriptions are RSS/Atom feeds
// (fetched with ETag/Last-Modified, so an unchanged feed costs a 304) or OpenAlex queries: a
// saved web search with its filters, an author, a journal, a topic, or new works citing the
// sources of a collection or the library (`cites:`) or a discovery map's works (`openalexIds`),
// the works OpenAlex lists as related to a map's works (`related`), asked through the
// `web.openalex` seam (web search's client: polite pool, the key as fallback), or PubMed
// searches. A follow can also add what it brings to a collection or a reading list.
//
// Checks run when the kernel's scheduler wakes the `poll` job (manifest `scheduling.jobs`,
// `feeds.poll`): one subscription at a time, each on its own interval with backoff after
// failures and any Retry-After honoured; they rest while the app says the Mac is offline or
// saving power (`feeds.environment.set`). Turned off, the plugin stops: no job, no commands, no
// actions; its data stays. Nothing is fetched until the user follows something.
//
// Tests and smokes point a feed at a local mock with KEY_FEEDS_ALLOW_LOOPBACK=1 (OpenAlex
// with KEY_WEB_OPENALEX_URL).
pub mod journal_feeds;
pub mod net;
pub mod parse;
pub mod subscriptions;
pub mod suggest;
mod text;
pub mod web;

use key_plugin::{Host, Instance, Service, arg};
use key_safe_http::CancellationToken;
use net::{Base, Response, SendError, Transport};
pub use web::Web;
use key_store::{Store, inbox::Retention};
use subscriptions::{Check, Subscription, SubscriptionInput, Subscriptions};
use serde_json::{Map, Value as Json, json};
use std::{
    collections::HashSet,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::Duration,
};

key_plugin::register! {
    id: "org.key.feeds",
    manifest: "../../../manifest.json",
    // The Inbox's own commands (`inbox_*`, and their old `feeds_items`, `feeds_set`,
    // `feeds_added`, `feeds_mark_read` and `feeds_counts` names) are the library's, in the host.
    commands: [
        "feeds_subscriptions", "feeds_find", "feeds_subscribe", "feeds_update", "feeds_unsubscribe", "feeds_refresh", "feeds_suggest",
        "feeds_from_library", "feeds_preview", "feeds_arxiv_categories", "feeds_discover", "feeds_opml_export", "feeds_opml_import",
        "feeds_environment", "feeds_retention", "feeds_purge", "feeds_poll",
        "feeds_journal_feeds_refresh", "feeds_journal_feeds_status", "feeds_journal_feed_use",
    ],
    start: Feeds::start,
    actions: {
        "feeds.subscription.list" => "feeds_subscriptions",
        "feeds.subscription.find" => "feeds_find",
        "feeds.subscribe" => "feeds_subscribe",
        "feeds.subscription.update" => "feeds_update",
        "feeds.unsubscribe" => "feeds_unsubscribe",
        "feeds.refresh" => "feeds_refresh",
        "feeds.suggest" => "feeds_suggest",
        "feeds.fromLibrary" => "feeds_from_library",
        "feeds.preview" => "feeds_preview",
        "feeds.arxivCategories" => "feeds_arxiv_categories",
        "feeds.discover" => "feeds_discover",
        "feeds.opml.export" => "feeds_opml_export",
        "feeds.opml.import" => "feeds_opml_import",
        "feeds.environment.set" => "feeds_environment",
        "feeds.retention.get" => "feeds_retention",
        "feeds.retention.set" => "feeds_retention",
        "feeds.purge" => "feeds_purge",
        "feeds.poll" => "feeds_poll",
        "feeds.journalFeeds.refresh" => "feeds_journal_feeds_refresh",
        "feeds.journalFeeds.status" => "feeds_journal_feeds_status",
        "feeds.journalFeed.use" => "feeds_journal_feed_use",
    },
}

fn json_output<T: serde::Serialize>(value: T) -> Result<Json, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}
use url::Url;

const FEED_ACCEPT: &str = "application/rss+xml, application/atom+xml, application/rdf+xml;q=0.9, application/xml;q=0.8, text/xml;q=0.8, text/html;q=0.5, */*;q=0.1";
/// Works asked of OpenAlex per check (the first check takes fewer: the latest only).
const PAGE: usize = 50;
const FIRST_PAGE: usize = 25;
/// The host's seam to org.key.reading's lists.
pub const READING_LISTS: &str = "reading.lists";
/// OpenAlex takes at most this many values in one filter.
const CITES_PER_REQUEST: usize = 50;
const PURGE_EVERY_MS: i64 = 6 * 60 * 60_000;

#[derive(Clone, Copy, Debug)]
struct Env {
    online: bool,
    low_power: bool,
}

struct Inner {
    store: Store,
    web: Web,
    /// Reading lists (the host's `reading.lists` seam: org.key.reading), for follows that add
    /// what they bring to a list.
    reading: Option<Service>,
    transport: Box<Transport>,
    env: Mutex<Env>,
    busy: AtomicUsize,
    /// A check in a background thread runs (after a follow, an import or a change).
    polling: AtomicBool,
    stopped: AtomicBool,
    checking: Mutex<HashSet<String>>,
    purged_at: Mutex<i64>,
    /// Previews' weekly counts by query, with when they were asked (suggest.rs).
    weeks: Mutex<std::collections::HashMap<String, (i64, Vec<i64>)>>,
}

#[derive(Clone)]
pub struct Feeds {
    inner: Arc<Inner>,
}

fn base() -> Base {
    Base { overridden: std::env::var("KEY_FEEDS_ALLOW_LOOPBACK").is_ok_and(|v| v == "1") }
}

fn send(base: &Base, url: &Url, headers: &[(&str, &str)], cancel: &CancellationToken) -> Result<Response, SendError> {
    if base.overridden && net::is_loopback(url) {
        return net::loopback_get(url, headers, cancel);
    }
    net::feed_get(url, headers, cancel)
}

/// Days since the epoch as YYYY-MM-DD (UTC).
fn civil(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// OpenAlex fields asked besides web search's: the date, and what "Fits your library" compares
/// (the works it cites, its topics; its authors come with web search's fields).
const EXTRA_FIELDS: &str = "publication_date,referenced_works,topics";

/// A parsed OpenAlex work with its date and the signals "Fits your library" compares (key-store
/// inbox_fit.rs takes them off before the work is stored).
fn delivered_work(raw: &Json, mut value: Json) -> Json {
    if let Some(date) = raw["publication_date"].as_str() {
        value["published"] = json!(date);
    }
    let refs: Vec<&str> = raw["referenced_works"].as_array().into_iter().flatten().filter_map(Json::as_str).collect();
    let authors: Vec<&str> = raw["authorships"].as_array().into_iter().flatten().filter_map(|a| a["author"]["id"].as_str()).collect();
    let topics: Vec<Json> = raw["topics"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| Some(json!({ "id": t["id"].as_str()?, "name": t["display_name"].as_str().unwrap_or("") })))
        .collect();
    if !refs.is_empty() || !authors.is_empty() || !topics.is_empty() {
        value[key_store::inbox_fit::SIGNALS_KEY] = json!({ "refs": refs, "authorIds": authors, "topics": topics });
    }
    value
}

/// A person followed "only as first (or last) author": whether this raw work has them there.
fn author_position_ok(subscription: &Subscription, raw: &Json) -> bool {
    let Some(position) = config_text(&subscription.config, "position").filter(|p| p == "first" || p == "last") else { return true };
    if subscription.kind != "author" {
        return true;
    }
    let id = config_text(&subscription.config, "openalexId").map(|i| short(&i));
    let orcid = config_text(&subscription.config, "orcid").map(|o| o.rsplit('/').next().unwrap_or(&o).to_string());
    raw["authorships"].as_array().into_iter().flatten().any(|a| {
        a["author_position"].as_str() == Some(position.as_str())
            && (id.as_deref().is_some_and(|id| a["author"]["id"].as_str().is_some_and(|x| short(x) == id))
                || orcid.as_deref().is_some_and(|o| a["author"]["orcid"].as_str().is_some_and(|x| x.ends_with(o))))
    })
}

/// Commas, pipes and colons separate OpenAlex filters and values.
fn plain(text: &str) -> String {
    text.replace([',', '|', ':'], " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// An OpenAlex id as its short form: "https://openalex.org/A123" → "A123".
fn short(id: &str) -> String {
    id.trim().trim_end_matches('/').rsplit('/').next().unwrap_or("").to_uppercase()
}

fn config_text(config: &Map<String, Json>, key: &str) -> Option<String> {
    config.get(key).and_then(Json::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

/// A typed address as a URL ("journal.org/rss" gets https://).
fn address(text: &str) -> Result<Url, String> {
    let t = text.trim();
    let with_scheme = if t.contains("://") { t.to_string() } else { format!("https://{t}") };
    let url = Url::parse(&with_scheme).map_err(|_| "That is not a web address".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("Feeds are fetched over HTTP or HTTPS".into());
    }
    Ok(url)
}

struct Failure {
    message: String,
    retry_after_ms: Option<i64>,
}
impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self { message, retry_after_ms: None }
    }
}

impl Feeds {
    pub fn new(store: Store, web: Web) -> Self {
        Self::with(store, web, Box::new(send))
    }

    /// With another transport (tests point it at recorded answers).
    pub fn with(store: Store, web: Web, transport: Box<Transport>) -> Self {
        Self {
            inner: Arc::new(Inner {
                store,
                web,
                reading: None,
                transport,
                env: Mutex::new(Env { online: true, low_power: false }),
                busy: AtomicUsize::new(0),
                polling: AtomicBool::new(false),
                stopped: AtomicBool::new(false),
                checking: Default::default(),
                purged_at: Mutex::new(0),
                weeks: Default::default(),
            }),
        }
    }

    /// The instance the host starts on first use: the workspace's store, the OpenAlex seam and
    /// reading lists.
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), Web::new(host.service(web::OPENALEX))).with_reading(host.service(READING_LISTS))))
    }

    /// With reading lists to add to (`reading.lists`: `add {id, items}` → `{added, …}`). Call it
    /// before the instance is shared.
    pub fn with_reading(mut self, reading: Option<Service>) -> Self {
        if let Some(inner) = Arc::get_mut(&mut self.inner) {
            inner.reading = reading;
        }
        self
    }

    pub fn busy(&self) -> bool {
        self.inner.busy.load(Ordering::SeqCst) > 0
    }

    /// The workspace's store.
    pub fn store(&self) -> &Store {
        &self.inner.store
    }

    /// Whether checks rest (offline or saving power).
    pub fn paused(&self) -> bool {
        self.inner.paused()
    }

    /// The scheduled job: checks what is due, then removes items past their retention.
    pub fn poll(&self) -> Json {
        if self.inner.paused() {
            return json!({ "paused": true, "checked": 0 });
        }
        // The journal feeds list (at most weekly) and journal follows' feeds (journal_feeds.rs).
        self.inner.journal_feeds_poll();
        let checked = self.inner.poll_due();
        self.inner.purge();
        json!({ "paused": false, "checked": checked })
    }

    /// Something to check now (a changed or imported subscription): one check in the
    /// background, at the background class, unless one runs already.
    fn wake(&self) {
        if self.inner.paused() || self.inner.polling.swap(true, Ordering::SeqCst) {
            return;
        }
        let inner = self.inner.clone();
        let started = std::thread::Builder::new().name("key-feeds-check".into()).spawn(move || {
            key_store::priority::set_thread_class(key_store::priority::Class::Background);
            inner.poll_due();
            inner.polling.store(false, Ordering::SeqCst);
        });
        if started.is_err() {
            self.inner.polling.store(false, Ordering::SeqCst);
        }
    }
}

impl Instance for Feeds {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        dispatch(self, command, args)
    }

    fn busy(&self) -> bool {
        Feeds::busy(self)
    }

    fn stop(&self) {
        self.inner.stopped.store(true, Ordering::SeqCst);
    }
}

impl Inner {
    fn paused(&self) -> bool {
        let env = *self.env.lock().unwrap_or_else(|e| e.into_inner());
        !env.online || env.low_power || self.stopped.load(Ordering::SeqCst)
    }

    fn purge(&self) {
        let now = key_store::now_ms();
        let mut at = self.purged_at.lock().unwrap_or_else(|e| e.into_inner());
        if now - *at > PURGE_EVERY_MS {
            *at = now;
            let _ = self.store.purge_inbox_items(now);
        }
    }

    /// Checks every subscription that is due, one at a time; answers how many.
    fn poll_due(&self) -> usize {
        let Ok(due) = self.store.due_feed_subscriptions(key_store::now_ms()) else { return 0 };
        let mut checked = 0;
        for (i, subscription) in due.iter().enumerate() {
            if self.paused() {
                break;
            }
            if i > 0 {
                std::thread::sleep(Duration::from_millis(500));
            }
            key_store::priority::yield_if_needed();
            let _ = self.refresh(subscription);
            checked += 1;
        }
        checked
    }

    /// Checks one subscription now and stores what it found: the count of new items.
    fn refresh(&self, subscription: &Subscription) -> Result<usize, String> {
        if !self.checking.lock().unwrap_or_else(|e| e.into_inner()).insert(subscription.id.clone()) {
            return Ok(0);
        }
        self.busy.fetch_add(1, Ordering::SeqCst);
        let cancel = CancellationToken::active();
        let outcome = self.check(subscription, &cancel);
        let result = match outcome {
            Ok((mut items, check)) => {
                // "Only what fits my library": the rest is not delivered.
                if subscription.config.get("onlyFits").and_then(Json::as_bool) == Some(true) {
                    match self.store.fit_library() {
                        Ok(library) => items.retain(|work| library.fit_delivered(work).is_some()),
                        Err(_) => items.clear(),
                    }
                }
                let added = self.store.deliver_to_inbox(&subscription.id, &items);
                self.store.record_feed_check(&subscription.id, &check)?;
                // "Also add to a collection": new items after the first check, not its backlog.
                if let (Ok(ids), Some(collection), Some(_)) = (&added, config_text(&subscription.config, "autoCollection"), subscription.checked_at) {
                    if !ids.is_empty() && self.store.collections().is_ok_and(|all| all.iter().any(|c| c.id == collection)) {
                        let _ = self.store.auto_add_inbox_items(ids, &collection);
                    }
                }
                // "Also add to a reading list": new items after the first check go to the library
                // and onto the list (org.key.reading, through the host's `reading.lists`); they
                // stay in the Inbox as well.
                if let (Ok(ids), Some(list), Some(_)) = (&added, config_text(&subscription.config, "readingListId"), subscription.checked_at) {
                    if !ids.is_empty() {
                        let _ = self.add_to_reading_list(ids, &list);
                    }
                }
                added.map(|ids| ids.len())
            }
            Err(failure) => {
                let check = Check { ok: false, error: Some(failure.message.clone()), retry_after_ms: failure.retry_after_ms, ..Default::default() };
                self.store.record_feed_check(&subscription.id, &check)?;
                Err(failure.message)
            }
        };
        self.busy.fetch_sub(1, Ordering::SeqCst);
        self.checking.lock().unwrap_or_else(|e| e.into_inner()).remove(&subscription.id);
        result
    }

    /// New Inbox items into the library and onto a reading list: how many the list gained.
    fn add_to_reading_list(&self, item_ids: &[String], list: &str) -> Result<usize, String> {
        let reading = self.reading.as_ref().ok_or("Reading lists are turned off")?;
        let sources: Vec<String> = self.store.auto_add_inbox_sources(item_ids, None)?.into_iter().map(|(id, _)| id).collect();
        if sources.is_empty() {
            return Ok(0);
        }
        let out = reading("add", &json!({ "id": list, "items": sources })).map_err(|e| e.message)?;
        Ok(out["added"].as_u64().unwrap_or(0) as usize)
    }

    fn check(&self, subscription: &Subscription, cancel: &CancellationToken) -> Result<(Vec<Json>, Check), Failure> {
        if subscription.kind == "rss" {
            let url = address(&config_text(&subscription.config, "url").ok_or("This feed has no address".to_string())?)?;
            let (response, feed) = self.fetch_feed(&url, subscription.etag.as_deref(), subscription.last_modified.as_deref(), cancel)?;
            let check = Check {
                ok: true,
                etag: response.header("etag").map(String::from),
                last_modified: response.header("last-modified").map(String::from),
                ..Default::default()
            };
            return match feed {
                Some(feed) => Ok((feed.items, check)),
                // 304: nothing new.
                None => Ok((Vec::new(), check)),
            };
        }
        if subscription.kind == "pubmed" {
            let query = config_text(&subscription.config, "query").ok_or("This PubMed search has no words".to_string())?;
            let first = subscription.checked_at.is_none();
            let (items, _) = self.pubmed(&query, if first { FIRST_PAGE } else { PAGE }, (!first).then_some(60), cancel)?;
            return Ok((items, Check { ok: true, cursor: Some(civil(key_store::now_ms())), ..Default::default() }));
        }
        // A journal follow with its own feed checks that (journal_feeds.rs).
        if let Some(found) = self.journal_feed_check(subscription, cancel)? {
            return Ok(found);
        }
        let items = self.openalex_items(subscription, cancel)?;
        Ok((items, Check { ok: true, cursor: Some(civil(key_store::now_ms())), ..Default::default() }))
    }

    /// GETs a feed (conditionally). Answers the parsed feed, or none for a 304.
    fn fetch_feed(&self, url: &Url, etag: Option<&str>, modified: Option<&str>, cancel: &CancellationToken) -> Result<(Response, Option<parse::Feed>), Failure> {
        let response = self.get(url, etag, modified, cancel)?;
        if response.status == 304 {
            return Ok((response, None));
        }
        let text = String::from_utf8_lossy(&response.body).into_owned();
        match parse::feed(&text, Some(url)) {
            Some(feed) => Ok((response, Some(feed))),
            None => Err(Failure::from("This address does not serve a feed".to_string())),
        }
    }

    fn get(&self, url: &Url, etag: Option<&str>, modified: Option<&str>, cancel: &CancellationToken) -> Result<Response, Failure> {
        self.get_accepting(url, FEED_ACCEPT, etag, modified, cancel)
    }

    fn get_accepting(&self, url: &Url, accept: &str, etag: Option<&str>, modified: Option<&str>, cancel: &CancellationToken) -> Result<Response, Failure> {
        let mut headers: Vec<(&str, &str)> = vec![("accept", accept)];
        if let Some(etag) = etag {
            headers.push(("if-none-match", etag));
        }
        if let Some(modified) = modified {
            headers.push(("if-modified-since", modified));
        }
        let host = url.host_str().unwrap_or("the site").to_string();
        let response = (self.transport)(&base(), url, &headers, cancel).map_err(|e| match e {
            SendError::Cancelled => Failure::from("Cancelled".to_string()),
            SendError::Timeout => Failure::from(format!("{host} did not answer in time")),
            SendError::Failed(m) => Failure::from(format!("Couldn't reach {host}: {m}")),
        })?;
        match response.status {
            200..=299 | 304 => Ok(response),
            429 | 503 => Err(Failure { message: format!("{host} is limiting requests"), retry_after_ms: response.retry_after().map(|d| d.as_millis() as i64) }),
            404 | 410 => Err(Failure::from(format!("{host} no longer has this feed (HTTP {})", response.status))),
            status => Err(Failure::from(format!("{host} returned HTTP {status}"))),
        }
    }

    /// The OpenAlex `filter` values (and search words) a subscription asks with.
    fn openalex_query(&self, subscription: &Subscription) -> Result<(Option<String>, Vec<Vec<String>>), String> {
        let c = &subscription.config;
        let id = config_text(c, "openalexId").map(|i| short(&i));
        let one = |filter: String| Ok((None, vec![vec![filter]]));
        match subscription.kind.as_str() {
            "openalex" => {
                let filters = c.get("filters").cloned().unwrap_or(Json::Null);
                let mut query = config_text(c, "query");
                let mut parts = self.web.filter_param(&filters)?;
                if query.is_none() && parts.is_empty() {
                    return Err("This search has no words or filters".into());
                }
                // The words in titles only, titles and abstracts, or the full text (else
                // OpenAlex's own search, which covers all three).
                let field = match config_text(c, "fields").as_deref() {
                    Some("title") => Some("title.search"),
                    Some("abstract") => Some("title_and_abstract.search"),
                    Some("fulltext") => Some("fulltext.search"),
                    _ => None,
                };
                if let (Some(field), Some(words)) = (field, query.as_deref().map(plain).filter(|w| !w.is_empty())) {
                    parts.push(format!("{field}:{words}"));
                    query = None;
                }
                Ok((query, vec![parts]))
            }
            "author" => match (id, config_text(c, "orcid")) {
                (Some(id), _) if id.starts_with('A') => one(format!("author.id:{id}")),
                (_, Some(orcid)) => one(format!("author.orcid:https://orcid.org/{}", orcid.rsplit('/').next().unwrap_or(&orcid))),
                _ => Err("This author has no OpenAlex id or ORCID yet".into()),
            },
            "venue" => {
                let source = match (id, config_text(c, "issn")) {
                    (Some(id), _) if id.starts_with('S') => format!("primary_location.source.id:{id}"),
                    (_, Some(issn)) => format!("primary_location.source.issn:{issn}"),
                    _ => return Err("This journal has no OpenAlex id or ISSN yet".into()),
                };
                // Research articles only: no editorials, letters, errata or reviews.
                let mut parts = vec![source];
                if c.get("articlesOnly").and_then(Json::as_bool) == Some(true) {
                    parts.push("type:article".into());
                }
                Ok((None, vec![parts]))
            }
            "topic" => match id {
                // A topic narrowed by words: only its works that say them.
                Some(id) if id.starts_with('T') => match config_text(c, "query").map(|q| plain(&q)).filter(|q| !q.is_empty()) {
                    Some(words) => Ok((None, vec![vec![format!("topics.id:{id}"), format!("title_and_abstract.search:{words}")]])),
                    None => one(format!("topics.id:{id}")),
                },
                Some(id) if id.len() > 1 && id[1..].chars().all(|c| c.is_ascii_digit()) => {
                    let level = match &id[..1] {
                        "D" => "domain",
                        "F" => "field",
                        _ => "subfield",
                    };
                    one(format!("primary_topic.{level}.id:{}", &id[1..]))
                }
                _ => Err("This topic has no OpenAlex id".into()),
            },
            // A discovery map watched: works citing any of its works (`cites:W1|W2…`, OpenAlex's OR).
            "citing" if !subscriptions::work_ids(c).is_empty() => {
                let ids: Vec<String> = subscriptions::work_ids(c).into_iter().take(CITES_PER_REQUEST * 2).collect();
                Ok((None, ids.chunks(CITES_PER_REQUEST).map(|chunk| vec![format!("cites:{}", chunk.join("|"))]).collect()))
            }
            // The works OpenAlex lists as related to the map's works (their `related_works`).
            "related" => {
                let related = self.related_ids(c)?;
                if related.is_empty() {
                    return Err("OpenAlex lists no related works for these works yet".into());
                }
                Ok((None, related.chunks(CITES_PER_REQUEST).map(|chunk| vec![format!("openalex:{}", chunk.join("|"))]).collect()))
            }
            "citing" => {
                let ids = self.store.openalex_ids_in(config_text(c, "collectionId").as_deref(), config_text(c, "sourceId").as_deref(), CITES_PER_REQUEST * 2)?;
                if ids.is_empty() {
                    return Err("None of these sources has an OpenAlex record yet, so citing works cannot be found".into());
                }
                Ok((None, ids.chunks(CITES_PER_REQUEST).map(|chunk| vec![format!("cites:{}", chunk.join("|"))]).collect()))
            }
            other => Err(format!("Unknown subscription kind {other}")),
        }
    }

    /// A `related` follow's works: the `related_works` OpenAlex lists for its works
    /// (`openalexIds`), at most `CITES_PER_REQUEST * 2`, without the works themselves.
    fn related_ids(&self, config: &Map<String, Json>) -> Result<Vec<String>, String> {
        let ids = subscriptions::work_ids(config);
        if ids.is_empty() {
            return Err("This follow names no OpenAlex works".into());
        }
        let cancel = CancellationToken::active();
        let mut related: Vec<String> = Vec::new();
        for chunk in ids.chunks(CITES_PER_REQUEST) {
            let filter = format!("openalex:{}", chunk.join("|"));
            let per_page = chunk.len().to_string();
            let body = self.web.openalex_json("works", &[("filter", &filter), ("per-page", &per_page), ("select", "id,related_works")], &cancel).map_err(|e| e.message)?;
            for work in body["results"].as_array().into_iter().flatten() {
                for id in work["related_works"].as_array().into_iter().flatten().filter_map(Json::as_str).map(short) {
                    if !id.is_empty() && !ids.contains(&id) && !related.contains(&id) {
                        related.push(id);
                    }
                }
            }
        }
        related.truncate(CITES_PER_REQUEST * 2);
        Ok(related)
    }

    fn openalex_items(&self, subscription: &Subscription, cancel: &CancellationToken) -> Result<Vec<Json>, Failure> {
        let (query, requests) = self.openalex_query(subscription)?;
        let first = subscription.checked_at.is_none() || subscription.cursor.is_none();
        // After the first check, works published since a while before it (late indexing). Related
        // works are mostly older: every check asks for all of them, and the Inbox keeps only
        // those it has not had.
        let since = subscription.cursor.as_ref().filter(|_| !first && subscription.kind != "related").map(|_| civil(subscription.checked_at.unwrap_or(0) - 60 * 86_400_000));
        let per_page = if subscription.kind == "related" { CITES_PER_REQUEST } else if first { FIRST_PAGE } else { PAGE }.to_string();
        let select = format!("{},{EXTRA_FIELDS}", self.web.fields());
        let mut items = Vec::new();
        for mut filters in requests {
            if let Some(since) = &since {
                filters.push(format!("from_publication_date:{since}"));
            }
            let filter = filters.join(",");
            let mut params: Vec<(&str, &str)> = vec![("filter", &filter), ("sort", "publication_date:desc"), ("per-page", &per_page), ("select", &select)];
            if let Some(q) = &query {
                params.push(("search", q));
            }
            let body = self.web.openalex_json("works", &params, cancel).map_err(|e| Failure { message: e.message, retry_after_ms: e.retry_after.map(|d| d.as_millis() as i64) })?;
            for raw in body["results"].as_array().into_iter().flatten().filter(|raw| author_position_ok(subscription, raw)) {
                let Some(value) = self.web.parse_work(raw) else { continue };
                items.push(delivered_work(raw, value));
            }
        }
        Ok(items)
    }

    /// Feeds a page offers: itself when it is one, else those it links to.
    fn discover(&self, text: &str) -> Result<Vec<Json>, String> {
        let url = address(text)?;
        let cancel = CancellationToken::active();
        let response = self.get(&url, None, None, &cancel).map_err(|f| f.message)?;
        let body = String::from_utf8_lossy(&response.body).into_owned();
        if let Some(feed) = parse::feed(&body, Some(&url)) {
            return Ok(vec![json!({ "url": url.to_string(), "title": feed.title, "items": feed.items.len() })]);
        }
        Ok(parse::discover(&body, &url).into_iter().map(|(u, t)| json!({ "url": u, "title": t })).collect())
    }

    /// Follows something: a feed (found from a page's address when needed) or an OpenAlex
    /// alert; checked at once, so the Inbox fills.
    fn subscribe(&self, mut input: SubscriptionInput) -> Result<Json, String> {
        if input.kind == "rss" {
            let config = input.config.get_or_insert_with(Map::new);
            let typed = config_text(config, "url").ok_or("Enter a feed or page address")?;
            let cancel = CancellationToken::active();
            let (url, response, feed, site) = self.resolve_feed(&typed, &cancel)?;
            if let Some(site) = site {
                config.insert("site".into(), json!(site));
            }
            config.insert("url".into(), json!(url.to_string()));
            if input.title.as_deref().is_none_or(|t| t.trim().is_empty()) {
                input.title = feed.title.clone().or_else(|| url.host_str().map(String::from));
            }
            let existing = self.store.find_feed_subscription("rss", config)?;
            let subscription = self.store.save_feed_subscription(&input)?;
            let added = if existing.is_some() {
                0
            } else {
                let mut items = feed.items.clone();
                if subscription.config.get("onlyFits").and_then(Json::as_bool) == Some(true) {
                    let library = self.store.fit_library()?;
                    items.retain(|work| library.fit_delivered(work).is_some());
                }
                let added = self.store.deliver_to_inbox(&subscription.id, &items)?.len();
                let check = Check { ok: true, etag: response.header("etag").map(String::from), last_modified: response.header("last-modified").map(String::from), ..Default::default() };
                self.store.record_feed_check(&subscription.id, &check)?;
                added
            };
            return Ok(json!({ "subscription": self.store.feed_subscription(&subscription.id)?, "added": added, "existed": existing.is_some() }));
        }
        let existing = self.store.find_feed_subscription(&input.kind, input.config.as_ref().unwrap_or(&Map::new()))?;
        let subscription = self.store.save_feed_subscription(&input)?;
        let (added, error) = if existing.is_some() {
            (0, None)
        } else {
            match self.refresh(&subscription) {
                Ok(n) => (n, None),
                Err(e) => (0, Some(e)),
            }
        };
        Ok(json!({ "subscription": self.store.feed_subscription(&subscription.id)?, "added": added, "existed": existing.is_some(), "error": error }))
    }

    fn import_opml(&self, text: &str) -> Result<Json, String> {
        let (mut added, mut existing) = (0, 0);
        let outlines = parse::opml(text);
        if outlines.is_empty() {
            return Err("This file lists no feeds".into());
        }
        for outline in outlines {
            if !subscriptions::KINDS.contains(&outline.kind.as_str()) {
                continue;
            }
            if self.store.find_feed_subscription(&outline.kind, &outline.config)?.is_some() {
                existing += 1;
                continue;
            }
            self.store.save_feed_subscription(&SubscriptionInput {
                kind: outline.kind,
                title: Some(outline.title).filter(|t| !t.is_empty()),
                config: Some(outline.config),
                interval_minutes: outline.interval_minutes,
                ..Default::default()
            })?;
            added += 1;
        }
        Ok(json!({ "added": added, "existing": existing }))
    }
}

/// The plugin's host commands (`feeds_*`, less the Inbox's own).
pub fn dispatch(feeds: &Feeds, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let inner = &feeds.inner;
    let store = &inner.store;
    let result = match command {
        // The scheduler's job (`feeds.poll`).
        "feeds_poll" => Ok(feeds.poll()),
        // Each with what a failure means (`problem`: a code the app explains with a fix).
        "feeds_subscriptions" => store.feed_subscriptions().and_then(|list| {
            let out: Vec<Json> = list
                .into_iter()
                .map(|s| {
                    let problem = s.last_error.as_deref().filter(|_| s.failures > 0).map(suggest::problem);
                    let mut v = serde_json::to_value(&s).unwrap_or(Json::Null);
                    v["problem"] = json!(problem);
                    v
                })
                .collect();
            json_output(out)
        }),
        // What to follow for what was typed (journals, people, topics, arXiv, searches).
        "feeds_suggest" => arg::<String>(args, "query").and_then(|q| json_output(inner.suggest(&q)?)),
        "feeds_from_library" => inner.from_library().and_then(json_output),
        "feeds_preview" => (|| {
            let kind: String = arg(args, "kind")?;
            let config: Map<String, Json> = arg::<Option<Map<String, Json>>>(args, "config")?.unwrap_or_default();
            json_output(inner.preview(&kind, &config)?)
        })(),
        "feeds_arxiv_categories" => json_output(suggest::ARXIV.iter().map(|(code, name)| json!({ "code": code, "name": name, "url": suggest::arxiv_feed(code) })).collect::<Vec<_>>()),
        "feeds_find" => (|| {
            let kind: String = arg(args, "kind")?;
            let config: Map<String, Json> = arg::<Option<Map<String, Json>>>(args, "config")?.unwrap_or_default();
            json_output(store.find_feed_subscription(&kind, &config)?)
        })(),
        "feeds_discover" => arg::<String>(args, "url").and_then(|url| json_output(inner.discover(&url)?)),
        "feeds_subscribe" => (|| {
            let input: SubscriptionInput = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
            let out = inner.subscribe(SubscriptionInput { id: None, ..input })?;
            // A journal newly followed: its own feed is looked up in the background.
            if out["existed"] == false && out["subscription"]["kind"] == "venue" {
                if let Some(id) = out["subscription"]["id"].as_str() {
                    feeds.resolve_soon(id);
                }
            }
            feeds.wake();
            json_output(out)
        })(),
        "feeds_update" => (|| {
            let input: SubscriptionInput = serde_json::from_value(args.clone()).map_err(|e| e.to_string())?;
            input.id.as_ref().ok_or("Choose a subscription")?;
            let saved = store.save_feed_subscription(&input)?;
            feeds.wake();
            json_output(saved)
        })(),
        "feeds_unsubscribe" => arg::<String>(args, "id").and_then(|id| {
            store.delete_feed_subscription(&id)?;
            json_output(true)
        }),
        // Checks now: one subscription, or every one that is not paused. Answers what came in.
        "feeds_refresh" => (|| {
            let id: Option<String> = arg(args, "id")?;
            let subscriptions: Vec<Subscription> = match &id {
                Some(id) => store.feed_subscription(id)?.into_iter().collect(),
                None => store.feed_subscriptions()?.into_iter().filter(|s| !s.paused).collect(),
            };
            let (mut added, mut errors) = (0, Vec::new());
            for subscription in &subscriptions {
                match inner.refresh(subscription) {
                    Ok(n) => added += n,
                    Err(error) => errors.push(json!({ "id": subscription.id, "title": subscription.title, "error": error })),
                }
            }
            json_output(json!({ "added": added, "errors": errors, "checked": subscriptions.len() }))
        })(),
        // OPML out: as text, or written to a file the user chose; `ids` limits it to those follows.
        "feeds_opml_export" => (|| {
            let mut subscriptions = store.feed_subscriptions()?;
            if let Some(ids) = arg::<Option<Vec<String>>>(args, "ids")? {
                subscriptions.retain(|s| ids.contains(&s.id));
                if subscriptions.is_empty() {
                    return Err("That follow is gone".into());
                }
            }
            let text = parse::to_opml(&subscriptions);
            match arg::<Option<std::path::PathBuf>>(args, "path")? {
                Some(path) => {
                    std::fs::write(&path, &text).map_err(|e| format!("Couldn't write {}: {e}", path.display()))?;
                    json_output(json!({ "path": path, "count": subscriptions.len() }))
                }
                None => json_output(json!({ "text": text, "count": subscriptions.len() })),
            }
        })(),
        "feeds_opml_import" => (|| {
            let text = match (arg::<Option<String>>(args, "text")?, arg::<Option<std::path::PathBuf>>(args, "path")?) {
                (Some(text), _) => text,
                (None, Some(path)) => {
                    let bytes = std::fs::read(&path).map_err(|e| format!("Couldn't read {}: {e}", path.display()))?;
                    if bytes.len() > 4 * 1024 * 1024 {
                        return Err("This file is too large for an OPML list".into());
                    }
                    String::from_utf8_lossy(&bytes).into_owned()
                }
                _ => return Err("Choose an OPML file".into()),
            };
            let out = inner.import_opml(&text)?;
            feeds.wake();
            json_output(out)
        })(),
        // The app says when the Mac is offline or saving power: the poller rests.
        "feeds_environment" => (|| {
            let mut env = inner.env.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(online) = arg::<Option<bool>>(args, "online")? {
                env.online = online;
            }
            if let Some(low) = arg::<Option<bool>>(args, "lowPower")? {
                env.low_power = low;
            }
            let paused = !env.online || env.low_power;
            drop(env);
            feeds.wake();
            json_output(json!({ "paused": paused }))
        })(),
        "feeds_retention" => (|| match arg::<Option<Retention>>(args, "set")? {
            Some(r) => json_output(store.set_inbox_retention(&r)?),
            None => json_output(store.inbox_retention()?),
        })(),
        "feeds_purge" => store.purge_inbox_items(key_store::now_ms()).and_then(json_output),
        _ => return journal_feeds::dispatch(feeds, command, args),
    };
    Some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_dates() {
        assert_eq!(civil(0), "1970-01-01");
        assert_eq!(civil(1_700_000_000_000), "2023-11-14");
    }

    // ── A watched discovery map (roadmap L10): `cites:` its works, `related`, a reading list ──

    use std::sync::Mutex as StdMutex;

    struct Watched {
        feeds: Feeds,
        asked: Arc<StdMutex<Vec<String>>>,
        /// Works citing the map, as OpenAlex answers now (a later check finds more).
        citing: Arc<StdMutex<Vec<&'static str>>>,
        /// What the reading seam was asked: (list, sources).
        listed: Arc<StdMutex<Vec<(String, Vec<String>)>>>,
        _dir: tempfile::TempDir,
    }

    fn work(id: &str) -> Json {
        json!({ "id": format!("https://openalex.org/{id}"), "doi": format!("https://doi.org/10.1/{}", id.to_lowercase()), "display_name": format!("Work {id} about maps") })
    }

    fn map() -> Watched {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let asked: Arc<StdMutex<Vec<String>>> = Default::default();
        let citing: Arc<StdMutex<Vec<&'static str>>> = Arc::new(StdMutex::new(vec!["W10"]));
        let listed: Arc<StdMutex<Vec<(String, Vec<String>)>>> = Default::default();
        let (record, now) = (asked.clone(), citing.clone());
        let service: key_plugin::Service = Arc::new(move |method: &str, args: &Json| match method {
            "fields" => Ok(json!("id,doi,display_name")),
            "parseWork" => Ok(json!({ "title": args["display_name"], "doi": args["doi"].as_str().map(|d| d.trim_start_matches("https://doi.org/").to_string()), "openalexId": args["id"] })),
            "get" => {
                let param = |name: &str| args["params"].as_array().into_iter().flatten().find(|p| p[0] == name).and_then(|p| p[1].as_str()).unwrap_or("").to_string();
                let filter = param("filter");
                record.lock().unwrap().push(format!("{}?{filter}{}", args["path"].as_str().unwrap_or(""), if param("select") == "id,related_works" { " (related_works)" } else { "" }));
                if filter.starts_with("cites:") {
                    return Ok(json!({ "results": now.lock().unwrap().iter().map(|id| work(id)).collect::<Vec<_>>() }));
                }
                if param("select") == "id,related_works" {
                    return Ok(json!({ "results": [
                        { "id": "https://openalex.org/W1", "related_works": ["https://openalex.org/W20", "https://openalex.org/W2"] },
                        { "id": "https://openalex.org/W2", "related_works": ["https://openalex.org/W21", "https://openalex.org/W20"] },
                    ] }));
                }
                if let Some(ids) = filter.strip_prefix("openalex:") {
                    return Ok(json!({ "results": ids.split('|').map(work).collect::<Vec<_>>() }));
                }
                Ok(json!({ "results": [] }))
            }
            _ => Ok(Json::Null),
        });
        let transport: Box<Transport> = Box::new(|_, _, _, _| Err(SendError::Failed("no network in tests".into())));
        let lists = listed.clone();
        let reading: key_plugin::Service = Arc::new(move |method: &str, args: &Json| {
            assert_eq!(method, "add");
            let items: Vec<String> = serde_json::from_value(args["items"].clone()).unwrap();
            lists.lock().unwrap().push((args["id"].as_str().unwrap().to_string(), items.clone()));
            Ok(json!({ "added": items.len() }))
        });
        let feeds = Feeds::with(store, Web::new(Some(service)), transport).with_reading(Some(reading));
        Watched { feeds, asked, citing, listed, _dir: dir }
    }

    fn follow(m: &Watched, kind: &str, config: Json) -> Subscription {
        m.feeds.store().save_feed_subscription(&SubscriptionInput { kind: kind.into(), title: Some("The map".into()), config: config.as_object().cloned(), ..Default::default() }).unwrap()
    }

    #[test]
    fn a_watched_map_asks_for_works_citing_its_works_in_one_or_request() {
        let m = map();
        let s = follow(&m, "citing", json!({ "openalexIds": ["https://openalex.org/W2", "w1", "W2", "not an id"] }));
        assert_eq!(m.feeds.inner.refresh(&s).unwrap(), 1);
        assert_eq!(*m.asked.lock().unwrap(), ["works?cites:W1|W2"]);
        // The same map in another order is the same follow; a collection's citations are not.
        let found = m.feeds.store().find_feed_subscription("citing", json!({ "openalexIds": ["W2", "W1"] }).as_object().unwrap()).unwrap();
        assert_eq!(found.map(|f| f.id), Some(s.id));
        assert!(m.feeds.store().find_feed_subscription("citing", &Map::new()).unwrap().is_none());
    }

    #[test]
    fn related_follows_the_works_openalex_lists_as_related() {
        let m = map();
        let s = follow(&m, "related", json!({ "openalexIds": ["W2", "W1"] }));
        // W2 is one of the map's own works: only W20 and W21 come.
        assert_eq!(m.feeds.inner.refresh(&s).unwrap(), 2);
        assert_eq!(*m.asked.lock().unwrap(), ["works?openalex:W1|W2 (related_works)", "works?openalex:W20|W21"]);
        // Later checks ask again without a date (related works are mostly older); nothing new comes twice.
        let s = m.feeds.store().feed_subscription(&s.id).unwrap().unwrap();
        assert_eq!(m.feeds.inner.refresh(&s).unwrap(), 0);
        assert_eq!(m.asked.lock().unwrap().last().unwrap(), "works?openalex:W20|W21");
        // A follow with no works says so.
        let none = follow(&m, "related", json!({ "openalexIds": [] }));
        assert!(m.feeds.inner.refresh(&none).unwrap_err().contains("no OpenAlex works"));
        assert!(subscriptions::KINDS.contains(&"related"));
    }

    #[test]
    fn a_watched_map_adds_new_works_to_its_reading_list_after_the_first_check() {
        let m = map();
        let s = follow(&m, "citing", json!({ "openalexIds": ["W1"], "readingListId": "list-1" }));
        // The first check fills the Inbox only (its backlog does not go onto the list).
        assert_eq!(m.feeds.inner.refresh(&s).unwrap(), 1);
        assert!(m.listed.lock().unwrap().is_empty());
        // A new citing work: into the Inbox, the library and onto the list.
        m.citing.lock().unwrap().push("W11");
        let s = m.feeds.store().feed_subscription(&s.id).unwrap().unwrap();
        assert_eq!(m.feeds.inner.refresh(&s).unwrap(), 1);
        let listed = m.listed.lock().unwrap().clone();
        assert_eq!(listed.len(), 1);
        assert_eq!((listed[0].0.as_str(), listed[0].1.len()), ("list-1", 1));
        let source = m.feeds.store().source(&listed[0].1[0]).unwrap().unwrap();
        assert_eq!(source.title(), "Work W11 about maps");
        // Without reading lists (the plugin off), the Inbox still gets it.
        let off = Feeds::with(m.feeds.store().clone(), m.feeds.inner.web.clone(), Box::new(|_, _, _, _| Err(SendError::Failed("none".into()))));
        assert!(off.inner.add_to_reading_list(&["x".into()], "list-1").unwrap_err().contains("turned off"));
    }
}
