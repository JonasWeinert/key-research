// Web search for the search page, the readers and the in-app browser: scholarly catalogues
// (OpenAlex, Semantic Scholar, Google Scholar via SerpApi) asked one at a time through `web_*`
// commands, so a slow or failing one never holds up another. A search the user moved on from
// is cancelled with `web_search_cancel`.
//
// Keys and preferences come from the app (`web_options`): the app keeps the keys in its
// secret store and sends them over this channel, never through the environment. Requests
// made with a key are counted; the app reads and clears the counts with `web_key_usage` and
// shows them in Settings. Nothing here goes to the network unless the user searches the web
// or adds a work.
pub mod access;
pub mod datacite;
pub mod brave;
pub mod engines;
pub mod exa;
pub mod filters;
pub mod firecrawl;
pub mod find_pdf;
pub mod http;
pub mod identifiers;
pub mod jina;
pub mod library;
pub mod merge;
pub mod openalex;
pub mod perplexity;
pub mod provider;
pub mod scholar_serpapi;
pub mod searxng;
pub mod semantic_scholar;
pub mod tavily;
pub mod types;
pub mod you;

use crate::ipc::{Output, arg, json_output};
use filters::{FilterToken, LOCAL, WebFilters};
use http::{ProviderError, Retry, TtlCache, Transport};
use key_safe_http::{CancellationSource, CancellationToken};
use provider::{Context, Provider, SearchRequest};
use serde_json::{Value as Json, json};
use std::{
    collections::HashMap,
    sync::{Arc, Condvar, Mutex},
    time::Duration,
};
use types::{WebPage, WebResult};

const DEFAULT_MAILTO: &str = "key-app@users.noreply.github.com";

/// The web search providers, in the order their results interleave. Google Scholar (via
/// SerpApi) comes last: off by default, and the fallback when the others fail.
/// General web search engines follow (provider.rs `engine()`): asked as one "web" chain in
/// the user's order, not side by side.
pub fn providers() -> Vec<Arc<dyn Provider>> {
    vec![
        Arc::new(openalex::OpenAlex),
        Arc::new(semantic_scholar::SemanticScholar),
        Arc::new(scholar_serpapi::ScholarSerpApi),
        Arc::new(tavily::Tavily),
        Arc::new(firecrawl::Firecrawl),
        Arc::new(exa::Exa),
        Arc::new(brave::Brave),
        Arc::new(perplexity::Perplexity),
        Arc::new(you::You),
        Arc::new(jina::Jina),
        Arc::new(searxng::SearXng),
    ]
}

/// The provider id of the chain of web search engines.
pub const CHAIN: &str = "web";

#[derive(Clone, Debug, Default)]
struct Key {
    key: Option<String>,
    always: bool,
}

#[derive(Clone, Debug, Default)]
struct Options {
    mailto: Option<String>,
    /// Turned on or off in Settings, by provider id.
    enabled: HashMap<String, bool>,
    /// By service id.
    keys: HashMap<String, Key>,
    /// A self-hosted engine's address (SearXNG), by provider id.
    base_urls: HashMap<String, String>,
    /// The engines in the user's order of preference (those left out follow in their own order).
    order: Vec<String>,
    /// When an engine fails or runs out of credits: false stops there, else the next is asked.
    stop_on_failure: bool,
    /// Narrow engines to scholarly sources where they can.
    scholarly: bool,
}

#[derive(Default)]
struct Usage {
    requests: u64,
    failures: u64,
    last_error: Option<String>,
    last_at: Option<i64>,
    invalid: bool,
}

/// One fallback request that several failed providers wait for.
#[derive(Default)]
struct Flight {
    page: Mutex<Option<Option<WebPage>>>,
    done: Condvar,
}

type Sleep = dyn Fn(Duration, &CancellationToken) -> bool + Send + Sync;

pub struct WebSearch {
    providers: Vec<Arc<dyn Provider>>,
    options: Mutex<Options>,
    cache: TtlCache<WebPage>,
    /// Answers of the institutional access lookups (access.rs), kept in memory only.
    access_cache: TtlCache<Vec<u8>>,
    running: Mutex<HashMap<String, CancellationSource>>,
    fallbacks: Mutex<HashMap<String, Arc<Flight>>>,
    usage: Mutex<HashMap<String, Usage>>,
    transport: Box<Transport>,
    post: Box<http::PostTransport>,
    sleep: Box<Sleep>,
    /// org.key.metadata's PDF address for an article page (`direct_pdf`), bound by the host;
    /// none while it is off.
    pub direct_pdf: std::sync::OnceLock<Box<dyn Fn(&str) -> Option<String> + Send + Sync>>,
}

impl Default for WebSearch {
    fn default() -> Self {
        Self::with(providers(), Box::new(|base, url, headers, cancel| http::send(base, url, headers, cancel)), Box::new(http::wait))
    }
}

impl WebSearch {
    fn with(providers: Vec<Arc<dyn Provider>>, transport: Box<Transport>, sleep: Box<Sleep>) -> Self {
        Self {
            providers,
            options: Default::default(),
            cache: TtlCache::new(Duration::from_secs(10 * 60), 200),
            access_cache: TtlCache::new(Duration::from_secs(30 * 60), 300),
            running: Default::default(),
            fallbacks: Default::default(),
            usage: Default::default(),
            transport,
            post: Box::new(|base, url, headers, body, cancel| http::send_post(base, url, headers, body, cancel)),
            sleep,
            direct_pdf: Default::default(),
        }
    }

    #[cfg(test)]
    fn with_post(mut self, post: Box<http::PostTransport>) -> Self {
        self.post = post;
        self
    }

    fn options(&self) -> Options {
        self.options.lock().map(|o| o.clone()).unwrap_or_default()
    }

    /// What the app says about keys and Settings; any part may be left out.
    pub fn set_options(&self, args: &Json) {
        let mut options = self.options.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mailto) = args.get("mailto").and_then(Json::as_str) {
            options.mailto = Some(mailto.trim().to_string()).filter(|m| m.contains('@'));
        }
        if let Some(providers) = args.get("providers").and_then(Json::as_object) {
            options.enabled = providers.iter().filter_map(|(id, entry)| Some((id.clone(), entry.get("enabled")?.as_bool()?))).collect();
            options.base_urls = providers
                .iter()
                .filter_map(|(id, entry)| Some((id.clone(), entry.get("baseUrl")?.as_str()?.trim().trim_end_matches('/').to_string())))
                .filter(|(_, url)| url.starts_with("https://") || url.starts_with("http://"))
                .collect();
        }
        if let Some(engines) = args.get("engines") {
            if let Some(order) = engines.get("order").and_then(Json::as_array) {
                options.order = order.iter().filter_map(Json::as_str).map(String::from).collect();
            }
            if let Some(fallback) = engines.get("fallback").and_then(Json::as_str) {
                options.stop_on_failure = fallback == "stop";
            }
            if let Some(scholarly) = engines.get("scholarly").and_then(Json::as_bool) {
                options.scholarly = scholarly;
            }
        }
        if let Some(keys) = args.get("keys").and_then(Json::as_object) {
            for (service, entry) in keys {
                let key = entry.get("key").and_then(Json::as_str).map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
                let always = entry.get("mode").and_then(Json::as_str) == Some("always");
                options.keys.insert(service.clone(), Key { key, always });
            }
        }
    }

    fn mailto(&self) -> String {
        self.options().mailto.unwrap_or_else(|| DEFAULT_MAILTO.into())
    }

    fn key_of(&self, p: &dyn Provider) -> Option<String> {
        let service = p.capabilities().service?;
        self.options().keys.get(service)?.key.clone()
    }

    fn always(&self, service: &str) -> bool {
        self.options().keys.get(service).is_some_and(|k| k.always)
    }

    fn enabled(&self, p: &dyn Provider) -> bool {
        let caps = p.capabilities();
        if caps.key_required && self.key_of(p).is_none() {
            return false;
        }
        if p.engine().is_some_and(|e| e.base_url) && !self.options().base_urls.contains_key(p.id()) {
            return false;
        }
        // An engine is asked only when the user turned it on: a key alone is not enough.
        if p.engine().is_some() {
            return self.options().enabled.get(p.id()).copied().unwrap_or(caps.enabled_by_default);
        }
        match self.options().enabled.get(p.id()) {
            Some(on) => *on,
            None => caps.service.is_some_and(|s| caps.key_required && self.always(s)) || caps.enabled_by_default,
        }
    }

    fn provider(&self, id: &str) -> Result<Arc<dyn Provider>, String> {
        self.providers.iter().find(|p| p.id() == id).cloned().ok_or_else(|| format!("No web search provider {id}"))
    }

    fn record(&self, service: &str, outcome: http::Outcome) {
        let mut usage = self.usage.lock().unwrap_or_else(|e| e.into_inner());
        let entry = usage.entry(service.to_string()).or_default();
        entry.requests += 1;
        entry.last_at = Some(key_store::now_ms());
        if !outcome.ok {
            entry.failures += 1;
            entry.last_error = outcome.error;
        }
        entry.invalid |= outcome.invalid;
    }

    /// The counts since the last call, by service, which starts them again.
    pub fn take_usage(&self) -> Json {
        let usage = std::mem::take(&mut *self.usage.lock().unwrap_or_else(|e| e.into_inner()));
        Json::Object(
            usage
                .into_iter()
                .map(|(service, u)| (service, json!({ "requests": u.requests, "failures": u.failures, "lastError": u.last_error, "lastAt": u.last_at, "invalid": u.invalid })))
                .collect(),
        )
    }

    /// Keyless first; with the key only when that fails in a way a key helps (or always, if
    /// chosen, and always for a provider that needs one).
    fn keyed<T>(&self, p: &dyn Provider, cancel: &CancellationToken, task: &dyn Fn(&Context) -> Result<T, ProviderError>) -> Result<T, ProviderError> {
        let caps = p.capabilities();
        let key = self.key_of(p);
        let mailto = self.mailto();
        let options = self.options();
        let base_url = options.base_urls.get(p.id()).map(String::as_str);
        let run = |key: Option<&str>| task(&Context { api_key: key, mailto: &mailto, cancel, transport: &*self.transport, post: &*self.post, base_url, scholarly: options.scholarly });
        let Some(service) = caps.service else { return run(key.as_deref()) };
        let always = caps.key_required || self.always(service);
        http::with_key_fallback(key.as_deref(), always, cancel, &|outcome| self.record(service, outcome), &run)
    }

    fn ask(&self, p: &dyn Provider, query: &str, request: &SearchRequest, cancel: &CancellationToken) -> Result<WebPage, ProviderError> {
        self.keyed(p, cancel, &|cx| http::with_retry(Retry::search(), cancel, &*self.sleep, || p.search(query, request, cx)))
    }

    /// The filters a provider can apply: in its request, or on the results it returns.
    fn applicable(p: &dyn Provider) -> Vec<&'static str> {
        let own = p.capabilities().filters;
        filters::KEYS.iter().copied().filter(|k| own.contains(k) || LOCAL.contains(k)).collect()
    }

    pub fn providers_info(&self) -> Json {
        let options = self.options();
        let mut list: Vec<Json> = self
            .providers
            .iter()
            .map(|p| {
                let caps = p.capabilities();
                let mut info = json!({
                    "id": p.id(),
                    "label": p.label(),
                    "icon": p.icon(),
                    // Keys are set under Services & API keys for every provider with a service.
                    "apiKey": caps.api_key && caps.service.is_none(),
                    "keyRequired": caps.key_required,
                    "keyHelp": caps.key_help,
                    "enabled": self.enabled(&**p),
                    "lookup": p.has_lookup(),
                    "filters": Self::applicable(&**p),
                    "kind": if p.engine().is_some() { "engine" } else { "catalogue" },
                });
                if let Some(engine) = p.engine() {
                    info["engine"] = json!({
                        "service": caps.service,
                        "hasKey": caps.service.is_none() || self.key_of(&**p).is_some(),
                        "turnedOn": options.enabled.get(p.id()).copied().unwrap_or(caps.enabled_by_default),
                        "scholarly": engine.scholarly,
                        "reader": engine.reader,
                        "needsBaseUrl": engine.base_url,
                        "baseUrl": options.base_urls.get(p.id()),
                        "maxResults": engine.max_results,
                        "pricingUrl": engine.pricing_url,
                        // What it applies in its own request (`filters` adds those checked on any result).
                        "ownFilters": caps.filters,
                    });
                }
                info
            })
            .collect();
        let engines = self.engines_in_order();
        let on: Vec<&Arc<dyn Provider>> = engines.iter().filter(|p| self.enabled(&***p)).collect();
        let mut filters: Vec<&str> = Vec::new();
        for p in &on {
            for key in Self::applicable(&***p) {
                if !filters.contains(&key) {
                    filters.push(key);
                }
            }
        }
        list.push(json!({
            "id": CHAIN,
            "label": "Web",
            "icon": "globe",
            "apiKey": false,
            "keyRequired": false,
            "enabled": !on.is_empty(),
            "lookup": false,
            "filters": filters,
            "kind": "chain",
            "chain": {
                "order": engines.iter().map(|p| p.id()).collect::<Vec<_>>(),
                "on": on.iter().map(|p| p.id()).collect::<Vec<_>>(),
                "fallback": if options.stop_on_failure { "stop" } else { "next" },
                "scholarly": options.scholarly,
            },
        }));
        Json::Array(list)
    }

    /// Every engine, in the user's order (those the order leaves out follow in their own).
    fn engines_in_order(&self) -> Vec<Arc<dyn Provider>> {
        let order = self.options().order;
        let mut engines: Vec<Arc<dyn Provider>> = self.providers.iter().filter(|p| p.engine().is_some()).cloned().collect();
        engines.sort_by_key(|p| order.iter().position(|id| id == p.id()).unwrap_or(usize::MAX));
        engines
    }

    /// The "web" chain: the engines that are on, in the user's order (`pick` first), each asked
    /// only when the one before failed; results say which one answered. A further page goes to
    /// the engine that answered the first.
    fn chain(&self, query: &str, limit: usize, cursor: Option<&str>, filters: &WebFilters, request_id: Option<&str>, pick: Option<&str>) -> Result<WebPage, String> {
        let mut engines: Vec<Arc<dyn Provider>> = self.engines_in_order().into_iter().filter(|p| self.enabled(&**p)).collect();
        if engines.is_empty() {
            return Err("No web search engine is turned on (Settings → Web search engines)".into());
        }
        if let Some(pick) = pick.filter(|p| !p.is_empty()) {
            let at = engines.iter().position(|p| p.id() == pick).ok_or_else(|| format!("{pick} is not turned on as a web search engine"))?;
            let picked = engines.remove(at);
            engines.insert(0, picked);
        }
        if let Some((id, inner)) = cursor.and_then(|c| c.split_once('|')) {
            let mut page = self.search(id, query, limit, Some(inner), filters, request_id)?;
            page.cursor = page.cursor.map(|c| format!("{id}|{c}"));
            page.answered_by = Some(id.to_string());
            return Ok(page);
        }
        let first = engines[0].id();
        let mut failed: Vec<types::EngineFailure> = Vec::new();
        let mut skipped: Vec<String> = Vec::new();
        for p in &engines {
            match self.search(p.id(), query, limit, None, filters, request_id) {
                // It cannot apply a filter: another engine may.
                Ok(page) if page.results.is_empty() && page.skipped.is_some() => {
                    for key in page.skipped.unwrap_or_default() {
                        if !skipped.contains(&key) {
                            skipped.push(key);
                        }
                    }
                }
                Ok(mut page) => {
                    if p.id() != first {
                        for r in &mut page.results {
                            r.fallback_for = Some(first.to_string());
                        }
                    }
                    page.cursor = page.cursor.map(|c| format!("{}|{c}", p.id()));
                    page.answered_by = Some(p.id().to_string());
                    page.failed = Some(failed).filter(|f| !f.is_empty());
                    return Ok(page);
                }
                Err(message) if message == "Cancelled" => return Err(message),
                Err(message) => {
                    failed.push(types::EngineFailure { provider: p.id().to_string(), message: message.clone() });
                    if self.options().stop_on_failure {
                        break;
                    }
                }
            }
        }
        if failed.is_empty() {
            return Ok(WebPage { skipped: Some(skipped), ..Default::default() });
        }
        Err(failed.iter().map(|f| f.message.as_str()).collect::<Vec<_>>().join("; "))
    }

    /// One page as readable HTML from a reader service the user turned on (Firecrawl's
    /// scrape …), `pick` first; the next is asked when one fails.
    pub fn read_page(&self, url: &str, pick: Option<&str>) -> Result<provider::ReadPage, String> {
        let parsed = url::Url::parse(url.trim()).map_err(|_| "This is not a web address".to_string())?;
        if !matches!(parsed.scheme(), "http" | "https") {
            return Err("Only web pages can be read".into());
        }
        let mut readers: Vec<Arc<dyn Provider>> = self.engines_in_order().into_iter().filter(|p| p.engine().is_some_and(|e| e.reader) && self.enabled(&**p)).collect();
        if let Some(pick) = pick.filter(|p| !p.is_empty()) {
            readers.sort_by_key(|p| p.id() != pick);
        }
        if readers.is_empty() {
            return Err("No page reader is turned on (Firecrawl or Jina under Web search engines)".into());
        }
        let cancel = CancellationToken::active();
        let mut errors = Vec::new();
        for p in readers {
            match self.keyed(&*p, &cancel, &|cx| http::with_retry(Retry::lookup(), &cancel, &*self.sleep, || p.read_page(parsed.as_str(), cx))) {
                Ok(page) => return Ok(page),
                Err(error) => errors.push(error.message),
            }
        }
        Err(errors.join("; "))
    }

    /// Search tokens as web filters: those some provider that is on applies, the kind of each
    /// token (none for those the web cannot apply), and the kinds that apply.
    pub fn filters_for(&self, tokens: &[FilterToken]) -> Json {
        let mut applicable: Vec<&str> = Vec::new();
        for p in self.providers.iter().filter(|p| self.enabled(&***p)) {
            for key in Self::applicable(&**p) {
                if !applicable.contains(&key) {
                    applicable.push(key);
                }
            }
        }
        let all = filters::to_filters(tokens);
        let picked = filters::pick(&all, &filters::active(&all).into_iter().filter(|k| applicable.contains(k)).collect::<Vec<_>>());
        json!({ "filters": picked, "keys": tokens.iter().map(filters::filter_key).collect::<Vec<_>>(), "applicable": applicable })
    }

    pub fn cancel(&self, request_id: &str) {
        if let Some(source) = self.running.lock().unwrap_or_else(|e| e.into_inner()).get(request_id) {
            source.cancel();
        }
    }

    pub fn search(&self, id: &str, query: &str, limit: usize, cursor: Option<&str>, filters: &WebFilters, request_id: Option<&str>) -> Result<WebPage, String> {
        self.search_with(id, query, limit, cursor, filters, request_id, None)
    }

    /// `engine` picks the web search engine asked first (the "web" chain only).
    #[allow(clippy::too_many_arguments)]
    pub fn search_with(&self, id: &str, query: &str, limit: usize, cursor: Option<&str>, filters: &WebFilters, request_id: Option<&str>, engine: Option<&str>) -> Result<WebPage, String> {
        if id == CHAIN {
            return self.chain(query, limit, cursor, filters, request_id, engine);
        }
        let p = self.provider(id)?;
        if !self.enabled(&*p) {
            return Err(format!("{} is turned off in Settings", p.label()));
        }
        let q: String = query.trim().chars().take(300).collect();
        let q = q.trim();
        let own = p.capabilities().filters;
        let active = filters::active(filters);
        let local: Vec<&str> = active.iter().copied().filter(|k| !own.contains(k) && LOCAL.contains(k)).collect();
        let unsupported: Vec<String> = active.iter().copied().filter(|k| !own.contains(k) && !LOCAL.contains(k)).map(String::from).collect();
        let short = q.chars().count() < 2;
        if short && active.is_empty() {
            return Ok(WebPage::default());
        }
        if !unsupported.is_empty() {
            return Ok(WebPage { skipped: Some(unsupported), ..Default::default() });
        }
        // Results checked here come in larger pages, so a page still has some left.
        let limit = if local.is_empty() { limit } else { (limit * 2).min(50) };
        let key = json!([id, q.to_lowercase(), limit, cursor.unwrap_or(""), filters]).to_string();
        if let Some(cached) = self.cache.get(&key) {
            return Ok(cached);
        }
        let source = CancellationSource::new();
        let cancel = source.token();
        if let Some(request_id) = request_id {
            self.running.lock().unwrap_or_else(|e| e.into_inner()).insert(request_id.to_string(), source);
        }
        let words = if short { "" } else { q };
        let request = SearchRequest { limit, cursor, filters };
        // An engine's query never goes to a catalogue's keyed fallback (the chain has its own).
        let engine = p.engine().is_some();
        let result = (|| {
            let mut page = match self.ask(&*p, words, &request, &cancel) {
                Ok(page) => page,
                Err(error) if cancel.is_cancelled() || error.cancelled || engine => return Err(error),
                Err(error) => self.fallback(id, words, &request, &cancel).ok_or(error)?,
            };
            // Nothing found: a keyed Scholar search may know the work.
            if page.results.is_empty() && !engine {
                if let Some(fallback) = self.fallback(id, words, &request, &cancel) {
                    page = fallback;
                }
            }
            if !local.is_empty() {
                page.results.retain(|r| filters::meets(r, filters, &local));
                page.total = None;
            }
            Ok(page)
        })();
        if let Some(request_id) = request_id {
            self.running.lock().unwrap_or_else(|e| e.into_inner()).remove(request_id);
        }
        match result {
            Ok(page) => {
                self.cache.set(key, page.clone());
                Ok(page)
            }
            Err(error) if cancel.is_cancelled() || error.cancelled => Err("Cancelled".into()),
            Err(error) => Err(error.message),
        }
    }

    /// A first page from the keyed provider kept for when others fail (Google Scholar via
    /// SerpApi): only when it has a key and the user has not turned it on as a provider of its
    /// own. Two providers failing on the same query share one request.
    fn fallback(&self, failed: &str, q: &str, request: &SearchRequest, cancel: &CancellationToken) -> Option<WebPage> {
        if request.cursor.is_some() {
            return None;
        }
        let spare = self.providers.iter().find(|p| {
            let caps = p.capabilities();
            // Never a web search engine: those are asked only when the user turned them on.
            p.engine().is_none() && p.id() != failed && caps.key_required && caps.service.is_some() && self.key_of(&***p).is_some() && !self.enabled(&***p)
        })?;
        let key = json!([spare.id(), q.to_lowercase(), request.limit, request.filters]).to_string();
        let page = match self.cache.get(&key) {
            Some(page) => Some(page),
            None => {
                let (flight, leader) = {
                    let mut flights = self.fallbacks.lock().unwrap_or_else(|e| e.into_inner());
                    match flights.get(&key) {
                        Some(flight) => (flight.clone(), false),
                        None => {
                            let flight = Arc::new(Flight::default());
                            flights.insert(key.clone(), flight.clone());
                            (flight, true)
                        }
                    }
                };
                if leader {
                    let page = self.ask(&**spare, q, &SearchRequest { cursor: None, ..*request }, cancel).ok();
                    if let Some(page) = &page {
                        self.cache.set(key.clone(), page.clone());
                    }
                    *flight.page.lock().unwrap_or_else(|e| e.into_inner()) = Some(page.clone());
                    flight.done.notify_all();
                    self.fallbacks.lock().unwrap_or_else(|e| e.into_inner()).remove(&key);
                    page
                } else {
                    let guard = flight.page.lock().unwrap_or_else(|e| e.into_inner());
                    let guard = flight.done.wait_while(guard, |page| page.is_none()).unwrap_or_else(|e| e.into_inner());
                    guard.clone().flatten()
                }
            }
        }?;
        if page.results.is_empty() {
            return None;
        }
        let results = page.results.into_iter().map(|r| WebResult { fallback_for: Some(failed.to_string()), ..r }).collect();
        Some(WebPage { results, cursor: None, ..page })
    }

    /// A GET of OpenAlex with the polite pool and the user's key as fallback (feeds and alerts).
    pub fn openalex_json(&self, path: &str, params: &[(&str, &str)], cancel: &CancellationToken) -> Result<Json, ProviderError> {
        let p = self.provider("openalex").map_err(|m| ProviderError::new(m, None, false))?;
        self.keyed(&*p, cancel, &|cx| {
            http::with_retry(Retry::lookup(), cancel, &*self.sleep, || {
                http::json_of(openalex::request(cx.transport, path, params, Some(cx.mailto), cx.api_key, cx.cancel), "OpenAlex")
                    .map(|(value, _)| value)
                    .map_err(|e| ProviderError { message: http::redact(&e.message, cx.api_key), ..e })
            })
        })
    }

    /// One work by DOI or the provider's own id; none when the provider has no such work.
    pub fn lookup(&self, provider: &str, id: &str) -> Result<Option<WebResult>, String> {
        let p = self.provider(provider)?;
        if !p.has_lookup() {
            return Err(format!("{} cannot look works up", p.label()));
        }
        let cancel = CancellationToken::active();
        self.keyed(&*p, &cancel, &|cx| http::with_retry(Retry::lookup(), &cancel, &*self.sleep, || p.lookup(id, cx))).map_err(|e| e.message)
    }
}

/// The library calls web search makes: its own search, one source, and creating one.
pub trait Library {
    fn find(&self, text: &str) -> Vec<library::Stored>;
    /// S4: the workspace's default collection for imports (none where there is none).
    fn default_collection(&self) -> Option<String> {
        None
    }
    fn source(&self, id: &str) -> Result<Json, String>;
    fn create(&self, input: Json) -> Result<Json, String>;
    /// The store's identifier matcher (`store_match_identifiers`): hits for these queries.
    /// None where there is none (tests' shelves), and the library's own search is used.
    fn match_works(&self, _queries: &[Json]) -> Option<Vec<Json>> {
        None
    }
    /// Makes this file (a found PDF) the source's file, and indexes it.
    fn attach(&self, _id: &str, _path: &std::path::Path) -> Result<Json, String> {
        Err("This library cannot attach files".into())
    }
    /// Whether metadata lookups can be queued for after the answer (`enrich_later`); where
    /// not (tests' shelves), "add with lookup" looks the DOI up at once.
    fn queues_lookups(&self) -> bool {
        false
    }
    /// Queues the source's metadata lookup (by its DOI), first in line.
    fn enrich_later(&self, _id: &str) {}
    /// Adds a tag to the source (database search: "tag with the search's name").
    fn tag(&self, _id: &str, _tag: &str) -> Result<Json, String> {
        Err("This library cannot tag".into())
    }
    /// The source move (`source_ingest`): the matched source reconciled, or a new one. None
    /// where the library has no source move (tests' shelves).
    fn ingest(&self, _request: Json) -> Option<Result<Json, String>> {
        None
    }
}

/// `base` with its blanks filled from `other` (two descriptions of one work).
pub fn fill_work(base: &WebResult, other: &WebResult) -> WebResult {
    fn fill(base: &mut Json, other: &Json) {
        let (Some(b), Some(o)) = (base.as_object_mut(), other.as_object()) else { return };
        for (k, v) in o {
            match b.get_mut(k) {
                Some(mine @ Json::Object(_)) => fill(mine, v),
                Some(mine) if mine.is_null() || mine.as_str().is_some_and(|s| s.trim().is_empty()) || mine.as_array().is_some_and(Vec::is_empty) => *mine = v.clone(),
                Some(_) => {}
                None => {
                    b.insert(k.clone(), v.clone());
                }
            }
        }
    }
    let mut value = serde_json::to_value(base).unwrap_or(Json::Null);
    fill(&mut value, &serde_json::to_value(other).unwrap_or(Json::Null));
    serde_json::from_value(value).unwrap_or_else(|_| base.clone())
}

/// Adds the work through the source move (`source_ingest`): a work the library has is
/// reconciled with it (blanks filled, conflicts kept for review), never duplicated. `more` are
/// Key fields the caller knows beyond the result's own (a database record's date, ISSN,
/// language …); `origin` says where it was found. With `lookup`, a work with a DOI is looked up
/// in OpenAlex: after the answer where lookups queue (the app), at once on tests' shelves; the
/// lookup only fills what the caller's record leaves out, unless the record has no title.
pub fn add_to_library(web: &WebSearch, library: &dyn Library, work: WebResult, collection: Option<&str>, lookup: bool, more: &Json, origin: &Json) -> Result<Json, String> {
    let mut work = work;
    let doi = types::bare_doi(work.doi.as_deref()).filter(|d| d.starts_with("10."));
    let untitled = work.title.trim().is_empty();
    if lookup && (untitled || !library.queues_lookups()) {
        if let Some(doi) = &doi {
            if let Ok(Some(found)) = web.lookup("openalex", doi) {
                if !found.title.trim().is_empty() {
                    work = if untitled { fill_work(&found, &work) } else { fill_work(&work, &found) };
                }
            }
        }
    }
    if work.title.trim().is_empty() {
        return Err("Nothing to add".into());
    }
    let mut candidate = more.as_object().cloned().unwrap_or_default();
    candidate.insert("work".into(), serde_json::to_value(&work).map_err(|e| e.to_string())?);
    let origin = if origin.is_object() { origin.clone() } else { json!({ "kind": "web-search" }) };
    let request = json!({ "candidate": candidate, "origin": origin, "target": { "to": "library", "collectionId": collection } });
    if let Some(answer) = library.ingest(request) {
        let mut out = answer?;
        let created = out["created"].as_bool().unwrap_or(false);
        if let (true, true, true, Some(id)) = (lookup, created, doi.is_some() && library.queues_lookups(), out["sourceId"].as_str().map(String::from)) {
            library.enrich_later(&id);
            out["lookup"] = json!("queued");
        }
        out["work"] = serde_json::to_value(&work).unwrap_or(Json::Null);
        return Ok(out);
    }
    // Libraries without the source move (tests' shelves): match, else create.
    let existing = library::existing(library, &[library::Asked::from(&work)], true);
    if let Some(id) = existing.get("work").and_then(Json::as_str) {
        return Ok(json!({ "source": library.source(id)?, "existed": true, "work": work }));
    }
    let source = library.create(library::source_input(&work, collection))?;
    Ok(json!({ "source": source, "existed": false, "work": work }))
}

/// The `web_*` commands (but `web_search_cancel`, which is answered at once: see Host::immediate).
pub fn dispatch(web: &WebSearch, library: &dyn Library, command: &str, args: &Json) -> Option<Result<Output, String>> {
    let result = match command {
        "web_options" => {
            web.set_options(args);
            json_output(true)
        }
        "web_providers" => json_output(web.providers_info()),
        "web_filters" => arg::<Option<Vec<FilterToken>>>(args, "tokens").and_then(|tokens| json_output(web.filters_for(&tokens.unwrap_or_default()))),
        "web_search" => (|| {
            let provider: String = arg(args, "provider")?;
            let query = arg::<Option<String>>(args, "query")?.unwrap_or_default();
            let limit = args.get("limit").and_then(Json::as_f64).map(|l| l as usize).filter(|l| *l > 0).unwrap_or(20).clamp(1, 50);
            let cursor: Option<String> = arg::<Option<Json>>(args, "cursor")?.and_then(|c| match c {
                Json::String(s) => Some(s),
                Json::Number(n) => Some(n.to_string()),
                _ => None,
            });
            let filters = arg::<Option<WebFilters>>(args, "filters")?.unwrap_or_default();
            let request_id: Option<String> = arg(args, "requestId")?;
            let engine: Option<String> = arg(args, "engine")?;
            json_output(web.search_with(&provider, &query, limit, cursor.as_deref(), &filters, request_id.as_deref(), engine.as_deref())?)
        })(),
        // One page as readable HTML from a reader the user turned on (saving a web page when
        // Key's own capture fails, or when the user picks the reader).
        "web_read_page" => (|| {
            let url: String = arg(args, "url")?;
            let provider: Option<String> = arg(args, "provider")?;
            json_output(web.read_page(&url, provider.as_deref())?)
        })(),
        "web_lookup" => (|| json_output(web.lookup(&arg::<String>(args, "provider")?, &arg::<String>(args, "id")?)?))(),
        "web_merge" => arg::<Vec<merge::ProviderList>>(args, "lists").and_then(|lists| json_output(merge::merge(&lists))),
        "web_library_match" => arg::<Option<Vec<library::Asked>>>(args, "works").and_then(|works| json_output(Json::Object(library::existing(library, &works.unwrap_or_default(), false)))),
        "web_add_to_library" => (|| {
            let work: WebResult = arg::<Option<WebResult>>(args, "work")?.ok_or("Nothing to add")?;
            let collection: Option<String> = arg(args, "collectionId")?;
            let lookup = arg::<Option<bool>>(args, "lookup")?.unwrap_or(false);
            let more = args.get("candidate").cloned().unwrap_or(Json::Null);
            let origin = args.get("origin").cloned().unwrap_or(Json::Null);
            json_output(add_to_library(web, library, work, collection.as_deref(), lookup, &more, &origin)?)
        })(),
        // Find PDF for a source without a file (find_pdf.rs).
        "web_find_pdf" => (|| {
            let id: String = arg(args, "id")?;
            let email: Option<String> = arg(args, "email")?;
            json_output(web.find_pdf(library, &id, email.as_deref())?)
        })(),
        // The same chain for bare metadata ({doi, title, url, pmid, pmcid, arxivId, oaUrl}): a
        // downloaded PDF in a temporary folder, or the landing page; no library source is touched.
        "web_find_pdf_for" => (|| {
            let email: Option<String> = arg(args, "email")?;
            json_output(web.find_pdf_for(args, email.as_deref())?)
        })(),
            // A landing page Find PDF ended on (its live HTML): the PDF links on it, an access
            // wall, whether it holds the article's text or only its abstract (key-reflow landing.rs).
            "web_landing_page" => (|| {
                let html: String = arg(args, "html")?;
                let url: String = arg(args, "url")?;
                if html.len() > 40 * 1024 * 1024 {
                    return Err("The page is too large".into());
                }
                json_output(key_reflow::landing::read_landing(&html, &url))
            })(),
        // Add by identifier: DOIs, ISBNs, PMIDs, PMCIDs and arXiv ids, many at once (identifiers.rs).
        "web_add_identifiers" => (|| {
            let text: String = arg(args, "text")?;
            let collection = arg::<Option<String>>(args, "collectionId")?.or_else(|| library.default_collection());
            let find_pdf = arg::<Option<bool>>(args, "findPdf")?.unwrap_or(false);
            json_output(identifiers::add_all(web, library, &text, collection.as_deref(), find_pdf))
        })(),
        "web_read_identifiers" => arg::<String>(args, "text").and_then(|text| json_output(key_store::smart_query::read_identifiers(&text))),
        // What was asked with the user's keys since the last read (Settings shows the usage).
        "web_key_usage" => json_output(web.take_usage()),
        _ => return None,
    };
    Some(result)
}

/// The workspace library behind the `store_*` commands.
pub struct StoreLibrary<'a> {
    pub library: &'a super::library_store::Library,
    pub root: &'a std::path::Path,
}

impl StoreLibrary<'_> {
    fn call(&self, command: &str, args: Json) -> Result<Json, String> {
        // Sources, their tags and matching are org.key.library's (refused while it is off).
        if let Some(plugins) = self.library.packages.get().and_then(std::sync::Weak::upgrade).filter(|p| p.claims(command)) {
            return plugins.dispatch(command, &args).unwrap_or_else(|| Err(format!("Unknown Key command: {command}")));
        }
        match self.library.dispatch(command, &args, self.root) {
            Some(Ok(Output::Json(value))) => Ok(value),
            Some(Ok(Output::Binary(_))) => Err("Unexpected binary answer".into()),
            Some(Err(error)) => Err(error),
            None => Err(format!("Unknown Key command: {command}")),
        }
    }
}

impl Library for StoreLibrary<'_> {
    fn default_collection(&self) -> Option<String> {
        super::workspace_settings::import_collection(&self.library.store, None)
    }
    fn find(&self, text: &str) -> Vec<library::Stored> {
        self.call("store_sources", json!({ "text": text, "limit": 8, "scope": "all", "sort": "added", "descending": true }))
            .ok()
            .and_then(|page| serde_json::from_value(page["items"].clone()).ok())
            .unwrap_or_default()
    }
    fn source(&self, id: &str) -> Result<Json, String> {
        self.call("store_source", json!({ "id": id }))
    }
    fn create(&self, input: Json) -> Result<Json, String> {
        self.call("store_create", json!({ "source": input }))
    }
    fn match_works(&self, queries: &[Json]) -> Option<Vec<Json>> {
        self.call("store_match_identifiers", json!({ "works": queries })).ok().and_then(|hits| hits.as_array().cloned())
    }
    fn attach(&self, id: &str, path: &std::path::Path) -> Result<Json, String> {
        // A saved web page the source had stays as another full text beside its PDF.
        self.call("store_attach_file", json!({ "id": id, "path": path, "keepPrevious": true }))
    }
    fn queues_lookups(&self) -> bool {
        true
    }
    fn enrich_later(&self, id: &str) {
        self.library.openalex.focus(id);
        self.library.openalex.enrich(id);
    }
    fn tag(&self, id: &str, tag: &str) -> Result<Json, String> {
        self.call("store_bulk_tag", json!({ "ids": [id], "add": [tag] }))
    }
    fn ingest(&self, request: Json) -> Option<Result<Json, String>> {
        Some(self.call("source_ingest", request))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::collections::VecDeque;
    use url::Url;

    pub fn fixture(name: &str) -> Json {
        let text = match name {
            "openalex-search.json" => include_str!("fixtures/openalex-search.json"),
            "s2-search.json" => include_str!("fixtures/s2-search.json"),
            "serpapi-scholar.json" => include_str!("fixtures/serpapi-scholar.json"),
            // Synthetic answers shaped like each engine's documented response (see each file's `_synthetic`).
            "tavily-search.json" => include_str!("fixtures/tavily-search.json"),
            "firecrawl-search.json" => include_str!("fixtures/firecrawl-search.json"),
            "firecrawl-scrape.json" => include_str!("fixtures/firecrawl-scrape.json"),
            "exa-search.json" => include_str!("fixtures/exa-search.json"),
            "brave-search.json" => include_str!("fixtures/brave-search.json"),
            "perplexity-search.json" => include_str!("fixtures/perplexity-search.json"),
            "you-search.json" => include_str!("fixtures/you-search.json"),
            "jina-search.json" => include_str!("fixtures/jina-search.json"),
            "jina-read.json" => include_str!("fixtures/jina-read.json"),
            "searxng-search.json" => include_str!("fixtures/searxng-search.json"),
            other => panic!("no fixture {other}"),
        };
        serde_json::from_str(text).unwrap()
    }

    type Route = dyn Fn(&Url) -> (u16, String) + Send + Sync;

    #[derive(Default)]
    pub struct Calls {
        answers: VecDeque<(u16, String)>,
        pub urls: Vec<Url>,
        headers: Vec<Vec<(String, String)>>,
        /// POST bodies, as JSON (Null for a GET).
        pub bodies: Vec<Json>,
    }

    /// Recorded answers, in order or by route, and what each request carried.
    pub struct Recorded {
        calls: Arc<Mutex<Calls>>,
        transport: Box<Transport>,
        post: Box<http::PostTransport>,
        cancel: CancellationToken,
    }

    impl Recorded {
        fn make(answers: Vec<(u16, String)>, route: Option<Box<Route>>) -> Self {
            let calls = Arc::new(Mutex::new(Calls { answers: answers.into(), ..Default::default() }));
            let route: Arc<Option<Box<Route>>> = Arc::new(route);
            let answer = {
                let inner = calls.clone();
                move |url: &Url, headers: &[(&str, &str)], body: Option<&[u8]>| {
                    let mut calls = inner.lock().unwrap();
                    calls.urls.push(url.clone());
                    calls.headers.push(headers.iter().map(|(n, v)| (n.to_string(), v.to_string())).collect());
                    calls.bodies.push(body.and_then(|b| serde_json::from_slice(b).ok()).unwrap_or(Json::Null));
                    let (status, body) = match &*route {
                        Some(route) => route(url),
                        None => calls.answers.pop_front().expect("an answer for every request"),
                    };
                    Ok(http::Response { status, headers: Vec::new(), body: body.into_bytes() })
                }
            };
            let get = answer.clone();
            let transport: Box<Transport> = Box::new(move |_base, url, headers, _cancel| get(url, headers, None));
            let post: Box<http::PostTransport> = Box::new(move |_base, url, headers, body, _cancel| answer(url, headers, Some(body)));
            Self { calls, transport, post, cancel: CancellationToken::active() }
        }
        pub fn bodies(&self) -> Vec<Json> {
            self.calls.lock().unwrap().bodies.clone()
        }
        pub fn new(answers: Vec<(u16, String)>) -> Self {
            Self::make(answers, None)
        }
        pub fn routed(route: impl Fn(&Url) -> (u16, String) + Send + Sync + 'static) -> Self {
            Self::make(Vec::new(), Some(Box::new(route)))
        }
        pub fn context<'a>(&'a self, api_key: Option<&'a str>, mailto: &'a str) -> Context<'a> {
            Context { api_key, mailto, cancel: &self.cancel, transport: &*self.transport, post: &*self.post, base_url: None, scholarly: false }
        }
        pub fn context_at<'a>(&'a self, api_key: Option<&'a str>, base_url: &'a str, scholarly: bool) -> Context<'a> {
            Context { base_url: Some(base_url), scholarly, ..self.context(api_key, "") }
        }
        pub fn urls(&self) -> Vec<Url> {
            self.calls.lock().unwrap().urls.clone()
        }
        pub fn headers(&self) -> Vec<Vec<(String, String)>> {
            self.calls.lock().unwrap().headers.clone()
        }
        pub fn query(url: &Url) -> HashMap<String, String> {
            url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect()
        }
        /// A web search that sends everything here and never sleeps.
        pub fn search(self) -> (Arc<Mutex<Calls>>, WebSearch) {
            let calls = self.calls.clone();
            (calls, WebSearch::with(providers(), self.transport, Box::new(|_, cancel| !cancel.is_cancelled())).with_post(self.post))
        }
    }

    fn page_len(page: &WebPage) -> usize {
        page.results.len()
    }

    #[test]
    fn searches_one_provider_caches_and_leaves_turned_off_providers_alone() {
        let (calls, web) = Recorded::routed(|_| (200, fixture("openalex-search.json").to_string())).search();
        let none = WebFilters::default();
        assert_eq!(page_len(&web.search("openalex", "attention", 3, None, &none, None).unwrap()), 3);
        web.search("openalex", "Attention ", 3, None, &none, None).unwrap();
        assert_eq!(calls.lock().unwrap().urls.len(), 1, "the second search is cached");
        web.set_options(&json!({ "providers": { "openalex": { "enabled": false } } }));
        assert!(web.search("openalex", "other", 3, None, &none, None).unwrap_err().contains("turned off"));
        let info = web.providers_info();
        let on: Vec<(String, bool)> = info.as_array().unwrap().iter().filter(|p| p["kind"] == "catalogue").map(|p| (p["id"].as_str().unwrap().to_string(), p["enabled"].as_bool().unwrap())).collect();
        // Google Scholar needs a SerpApi key: off without one.
        assert_eq!(on, [("openalex".to_string(), false), ("s2".into(), true), ("scholar".into(), false)]);
        let chain = info.as_array().unwrap().iter().find(|p| p["id"] == CHAIN).unwrap();
        assert_eq!(chain["enabled"], false, "no engine is on until the user turns one on");
        let filters = |id: &str| info.as_array().unwrap().iter().find(|p| p["id"] == id).unwrap()["filters"].clone();
        assert!(filters("openalex").as_array().unwrap().contains(&json!("retracted")));
        assert!(!filters("s2").as_array().unwrap().contains(&json!("retracted")));
    }

    #[test]
    fn checks_what_a_provider_cannot_ask_for_on_its_results() {
        let (calls, web) = Recorded::routed(|_| (200, fixture("s2-search.json").to_string())).search();
        let filters = WebFilters { authors: Some(vec!["Devlin".into()]), ..Default::default() };
        let page = web.search("s2", "language models", 10, None, &filters, None).unwrap();
        assert_eq!(page.results.iter().map(|r| r.authors[0].as_str()).collect::<Vec<_>>(), ["Jacob Devlin"]);
        // Asked for more, since some are left out.
        assert_eq!(Recorded::query(&calls.lock().unwrap().urls[0])["limit"], "20");
    }

    #[test]
    fn leaves_out_a_provider_that_cannot_apply_a_filter_and_says_so() {
        let (calls, web) = Recorded::new(Vec::new()).search();
        let page = web.search("s2", "x y", 10, None, &WebFilters { language: Some("de".into()), ..Default::default() }, None).unwrap();
        assert_eq!(page, WebPage { skipped: Some(vec!["language".into()]), ..Default::default() });
        assert!(calls.lock().unwrap().urls.is_empty());
    }

    #[test]
    fn openalex_applies_everything_but_venues_itself() {
        let (calls, web) = Recorded::routed(|_| (200, fixture("openalex-search.json").to_string())).search();
        let filters = WebFilters { venue: Some("Nature".into()), authors: Some(vec!["Jumper".into()]), language: Some("de".into()), ..Default::default() };
        let page = web.search("openalex", "protein", 10, None, &filters, None).unwrap();
        assert_eq!(page.skipped, None);
        // The venue is checked here, on the results.
        assert_eq!(page.results.iter().map(|r| r.venue.as_deref().unwrap_or_default()).collect::<Vec<_>>(), ["Nature"]);
        let q = Recorded::query(&calls.lock().unwrap().urls[0]);
        assert_eq!(q["filter"], "raw_author_name.search:Jumper,language:de");
        assert_eq!(q["per-page"], "20", "asked for more, since some are left out");
    }

    #[test]
    fn semantic_scholar_cannot_tell_languages_or_retractions() {
        let web = WebSearch::default();
        let info = web.providers_info();
        let filters = |id: &str| info.as_array().unwrap().iter().find(|p| p["id"] == id).unwrap()["filters"].as_array().unwrap().clone();
        assert!(!filters("s2").contains(&json!("language")));
        assert!(!filters("s2").contains(&json!("retracted")));
        assert!(filters("s2").contains(&json!("author")), "checked on its results");
        assert!(filters("openalex").contains(&json!("language")));
    }

    #[test]
    fn retries_a_rate_limited_openalex_search_with_the_key() {
        let (calls, web) = Recorded::routed(|url| if url.query().unwrap_or("").contains("api_key=") { (200, fixture("openalex-search.json").to_string()) } else { (429, r#"{"error":"limited"}"#.into()) }).search();
        web.set_options(&json!({ "keys": { "openalex": { "key": "sk-test-abcdefgh9876", "mode": "fallback" } } }));
        let page = web.search("openalex", "attention", 3, None, &WebFilters::default(), None).unwrap();
        assert_eq!(page.results.len(), 3);
        let urls: Vec<String> = calls.lock().unwrap().urls.iter().map(|u| u.to_string()).collect();
        assert!(!urls[0].contains("api_key="), "the first request goes without the key");
        assert_eq!(urls.iter().filter(|u| u.contains("api_key=")).count(), 1);
        let usage = web.take_usage();
        assert_eq!((usage["openalex"]["requests"].as_u64(), usage["openalex"]["failures"].as_u64()), (Some(1), Some(0)));
        assert_eq!(web.take_usage(), json!({}), "reading clears the counts");
    }

    #[test]
    fn falls_back_to_google_scholar_when_a_catalogue_fails_once_per_query() {
        let (calls, web) = Recorded::routed(|url| if url.path().ends_with("search.json") { (200, fixture("serpapi-scholar.json").to_string()) } else { (503, "{}".into()) }).search();
        web.set_options(&json!({ "keys": { "scholar-serpapi": { "key": "serp-key-1234", "mode": "fallback" } } }));
        let info = web.providers_info();
        let scholar = info.as_array().unwrap().iter().find(|p| p["id"] == "scholar").unwrap();
        assert_eq!((scholar["enabled"].as_bool(), scholar["apiKey"].as_bool()), (Some(false), Some(false)));
        let web = Arc::new(web);
        let ask = |id: &'static str| {
            let web = web.clone();
            std::thread::spawn(move || web.search(id, "attention", 20, None, &WebFilters::default(), None).unwrap())
        };
        let (a, b) = (ask("openalex"), ask("s2"));
        let (a, b) = (a.join().unwrap(), b.join().unwrap());
        assert_eq!((a.results[0].provider.as_str(), a.results[0].fallback_for.as_deref()), ("scholar", Some("openalex")));
        assert_eq!(b.results[0].provider, "scholar");
        assert_eq!(calls.lock().unwrap().urls.iter().filter(|u| u.path().ends_with("search.json")).count(), 1);
        let usage = web.take_usage();
        assert_eq!(usage["scholar-serpapi"]["requests"], 1);
    }

    #[test]
    fn a_cancelled_search_says_so() {
        let (_calls, web) = Recorded::routed(|_| (503, "{}".into())).search();
        let web = Arc::new(web);
        let runner = web.clone();
        let handle = std::thread::spawn(move || runner.search("s2", "slow query", 10, None, &WebFilters::default(), Some("r1")));
        std::thread::sleep(Duration::from_millis(5));
        web.cancel("r1");
        // Retries never sleep here, so the search may finish first: then it failed normally.
        let out = handle.join().unwrap().unwrap_err();
        assert!(out == "Cancelled" || out.contains("Semantic Scholar"), "{out}");
    }

    #[test]
    fn tokens_become_the_filters_providers_that_are_on_apply() {
        let web = WebSearch::default();
        let tokens: Vec<FilterToken> = serde_json::from_value(json!([{ "field": "creator", "value": "Vaswani", "op": "contains", "label": "Vaswani" }, { "field": "tag", "value": "x", "label": "x" }, { "field": "language", "value": "de", "label": "de" }])).unwrap();
        let out = web.filters_for(&tokens);
        assert_eq!(out["filters"], json!({ "authors": ["Vaswani"], "language": "de" }));
        assert_eq!(out["keys"], json!(["author", null, "language"]));
        web.set_options(&json!({ "providers": { "openalex": { "enabled": false } } }));
        assert_eq!(web.filters_for(&tokens)["filters"], json!({ "authors": ["Vaswani"] }), "no provider that is on can tell languages");
    }

    struct Shelf(Mutex<Vec<Json>>);
    impl Library for Shelf {
        fn find(&self, text: &str) -> Vec<library::Stored> {
            let needle = text.to_lowercase();
            self.0.lock().unwrap().iter().filter(|s| s.to_string().to_lowercase().contains(&needle)).filter_map(|s| serde_json::from_value(s.clone()).ok()).collect()
        }
        fn source(&self, id: &str) -> Result<Json, String> {
            self.0.lock().unwrap().iter().find(|s| s["id"] == id).cloned().ok_or("gone".into())
        }
        fn create(&self, input: Json) -> Result<Json, String> {
            let mut source = input;
            source["id"] = json!(format!("s{}", self.0.lock().unwrap().len() + 1));
            self.0.lock().unwrap().push(source.clone());
            Ok(source)
        }
    }

    #[test]
    fn adds_a_work_once_with_the_openalex_record_when_asked_to_look_it_up() {
        let work = fixture("openalex-search.json")["results"][1].to_string();
        let (calls, web) = Recorded::routed(move |_| (200, work.clone())).search();
        let shelf = Shelf(Mutex::new(vec![json!({ "id": "s1", "title": "BERT (my copy)", "doi": "https://doi.org/10.18653/V1/N19-1423" })]));
        // An untitled page: its DOI led to OpenAlex's record of BERT, which the library has.
        let page_work = WebResult { provider: "web".into(), title: "".into(), doi: Some("10.5555/page".into()), ..Default::default() };
        let added = add_to_library(&web, &shelf, page_work, Some("c1"), true, &Json::Null, &Json::Null).unwrap();
        assert_eq!((added["existed"].as_bool(), added["source"]["id"].as_str()), (Some(true), Some("s1")));
        assert_eq!(calls.lock().unwrap().urls[0].path(), "/works/doi:10.5555/page");
        let fresh = WebResult { provider: "reader".into(), title: "A new work".into(), authors: vec!["Ada Lovelace".into()], year: Some(1843), ..Default::default() };
        let added = add_to_library(&web, &shelf, fresh.clone(), Some("c1"), false, &Json::Null, &Json::Null).unwrap();
        assert_eq!(added["existed"], false);
        assert_eq!(added["source"]["creators"][0]["family"], "Lovelace");
        assert_eq!(added["source"]["collections"], json!(["c1"]));
        assert_eq!(add_to_library(&web, &shelf, fresh, None, false, &Json::Null, &Json::Null).unwrap()["existed"], true);
    }

    /// Engines' answers by host: `spent` hosts answer 432 (Tavily's "over the plan's limit").
    fn engines_route(spent: &'static [&'static str]) -> impl Fn(&Url) -> (u16, String) + Send + Sync + 'static {
        move |url: &Url| {
            let host = url.host_str().unwrap_or("");
            if spent.contains(&host) {
                return (432, r#"{"detail":{"error":"limit"}}"#.into());
            }
            match (host, url.path()) {
                ("api.tavily.com", _) => (200, fixture("tavily-search.json").to_string()),
                ("api.firecrawl.dev", "/v2/scrape") => (200, fixture("firecrawl-scrape.json").to_string()),
                ("api.firecrawl.dev", _) => (200, fixture("firecrawl-search.json").to_string()),
                _ => (500, "{}".into()),
            }
        }
    }

    fn keyed_engines(web: &WebSearch, order: &[&str], fallback: &str) {
        web.set_options(&json!({
            "providers": { "tavily": { "enabled": true }, "firecrawl": { "enabled": true } },
            "keys": { "tavily": { "key": "tvly-test-1", "mode": "fallback" }, "firecrawl": { "key": "fc-test-1", "mode": "fallback" }, "scholar-serpapi": { "key": "serp-1", "mode": "fallback" } },
            "engines": { "order": order, "fallback": fallback },
        }));
    }

    fn hosts(calls: &Arc<Mutex<Calls>>) -> Vec<String> {
        calls.lock().unwrap().urls.iter().map(|u| u.host_str().unwrap_or("").to_string()).collect()
    }

    #[test]
    fn the_web_chain_asks_the_first_engine_and_falls_back_to_the_next_when_it_runs_out() {
        let (calls, web) = Recorded::routed(engines_route(&["api.tavily.com"])).search();
        keyed_engines(&web, &["tavily", "firecrawl"], "next");
        let page = web.search(CHAIN, "diffusion", 10, None, &WebFilters::default(), None).unwrap();
        assert_eq!(page.answered_by.as_deref(), Some("firecrawl"));
        assert_eq!((page.results[0].provider.as_str(), page.results[0].fallback_for.as_deref()), ("firecrawl", Some("tavily")));
        let failed = page.failed.unwrap();
        assert_eq!((failed[0].provider.as_str(), failed[0].message.as_str()), ("tavily", "Tavily: this key has no credits left"));
        // Out of credits is not retried; nothing went to a catalogue or SerpApi.
        assert_eq!(hosts(&calls), ["api.tavily.com", "api.firecrawl.dev"]);
        let usage = web.take_usage();
        assert_eq!((usage["tavily"]["failures"].as_u64(), usage["firecrawl"]["requests"].as_u64()), (Some(1), Some(1)));
    }

    #[test]
    fn the_web_chain_can_stop_at_the_first_failure_and_follows_the_users_order() {
        let (calls, web) = Recorded::routed(engines_route(&["api.tavily.com"])).search();
        keyed_engines(&web, &["tavily", "firecrawl"], "stop");
        let error = web.search(CHAIN, "diffusion", 10, None, &WebFilters::default(), None).unwrap_err();
        assert!(error.contains("no credits left"), "{error}");
        assert_eq!(hosts(&calls), ["api.tavily.com"]);
        // Firecrawl first: Tavily is never asked.
        let (calls, web) = Recorded::routed(engines_route(&[])).search();
        keyed_engines(&web, &["firecrawl", "tavily"], "next");
        assert_eq!(web.search(CHAIN, "x y", 10, None, &WebFilters::default(), None).unwrap().answered_by.as_deref(), Some("firecrawl"));
        assert_eq!(hosts(&calls), ["api.firecrawl.dev"]);
        let info = web.providers_info();
        let chain = info.as_array().unwrap().iter().find(|p| p["id"] == CHAIN).unwrap();
        assert_eq!(chain["chain"]["on"], json!(["firecrawl", "tavily"]));
        assert_eq!(chain["chain"]["order"][0], "firecrawl");
    }

    #[test]
    fn the_user_can_pick_the_engine_for_a_query() {
        let (calls, web) = Recorded::routed(engines_route(&[])).search();
        keyed_engines(&web, &["tavily", "firecrawl"], "next");
        let page = web.search_with(CHAIN, "x y", 10, None, &WebFilters::default(), None, Some("firecrawl")).unwrap();
        assert_eq!((page.answered_by.as_deref(), page.results[0].fallback_for.as_deref()), (Some("firecrawl"), None));
        assert_eq!(hosts(&calls), ["api.firecrawl.dev"]);
        assert!(web.search_with(CHAIN, "x y", 10, None, &WebFilters::default(), None, Some("exa")).unwrap_err().contains("not turned on"));
    }

    #[test]
    fn an_engine_with_a_key_that_is_not_turned_on_is_never_asked() {
        let (calls, web) = Recorded::routed(engines_route(&[])).search();
        web.set_options(&json!({ "keys": { "tavily": { "key": "tvly-test-1", "mode": "always" } } }));
        assert!(web.search(CHAIN, "x y", 10, None, &WebFilters::default(), None).unwrap_err().contains("No web search engine"));
        assert!(web.search("tavily", "x y", 10, None, &WebFilters::default(), None).unwrap_err().contains("turned off"));
        // A catalogue failing does not send its query to an engine either.
        web.search("s2", "x y", 10, None, &WebFilters::default(), None).unwrap_err();
        assert!(!hosts(&calls).iter().any(|h| h == "api.tavily.com"));
    }

    #[test]
    fn an_engine_that_cannot_apply_a_filter_is_passed_over_for_one_that_can() {
        let (calls, web) = Recorded::routed(engines_route(&[])).search();
        keyed_engines(&web, &["firecrawl", "tavily"], "next");
        let german = WebFilters { language: Some("de".into()), ..Default::default() };
        let page = web.search(CHAIN, "klima", 10, None, &german, None).unwrap();
        assert_eq!(page.answered_by.as_deref(), Some("tavily"));
        assert_eq!(hosts(&calls), ["api.tavily.com"]);
        assert_eq!(calls.lock().unwrap().bodies[0]["language"], "de");
        // Neither can tell retractions: nobody is asked, and the chain says so.
        let retracted = WebFilters { retracted: Some(true), ..Default::default() };
        assert_eq!(web.search(CHAIN, "klima", 10, None, &retracted, None).unwrap().skipped, Some(vec!["retracted".to_string()]));
        // A site filter: catalogues are left out, engines apply it.
        let site = WebFilters { site: Some("nature.com".into()), ..Default::default() };
        assert_eq!(web.search("s2", "klima", 10, None, &site, None).unwrap().skipped, Some(vec!["site".to_string()]));
    }

    #[test]
    fn a_rate_limited_engine_is_retried_before_falling_back() {
        let (calls, web) = Recorded::new(vec![(429, "{}".into()), (200, fixture("tavily-search.json").to_string())]).search();
        keyed_engines(&web, &["tavily", "firecrawl"], "next");
        let page = web.search(CHAIN, "alphafold", 10, None, &WebFilters::default(), None).unwrap();
        assert_eq!((page.answered_by.as_deref(), page.failed), (Some("tavily"), None));
        assert_eq!(hosts(&calls), ["api.tavily.com", "api.tavily.com"]);
    }

    #[test]
    fn reads_a_page_with_a_reader_that_is_on() {
        let (calls, web) = Recorded::routed(engines_route(&[])).search();
        assert!(web.read_page("https://example.org/post", None).unwrap_err().contains("No page reader"));
        keyed_engines(&web, &["tavily", "firecrawl"], "next");
        let page = web.read_page("https://example.org/post", None).unwrap();
        assert_eq!((page.provider.as_str(), page.title.as_deref()), ("firecrawl", Some("A post")));
        assert_eq!(calls.lock().unwrap().bodies[0]["url"], "https://example.org/post");
        assert!(web.read_page("file:///etc/passwd", None).is_err());
        // Keys never show in what the host answers.
        assert!(!web.providers_info().to_string().contains("fc-test-1"));
    }

    #[test]
    fn searxng_is_on_only_with_its_address_and_needs_no_key() {
        let (calls, web) = Recorded::routed(|_| (200, fixture("searxng-search.json").to_string())).search();
        web.set_options(&json!({ "providers": { "searxng": { "enabled": true } } }));
        assert!(web.search(CHAIN, "klima", 10, None, &WebFilters::default(), None).unwrap_err().contains("No web search engine"));
        web.set_options(&json!({ "providers": { "searxng": { "enabled": true, "baseUrl": "https://search.example.org/" } }, "engines": { "scholarly": true } }));
        let page = web.search(CHAIN, "klima", 10, None, &WebFilters::default(), None).unwrap();
        assert_eq!((page.answered_by.as_deref(), page.cursor.as_deref()), (Some("searxng"), Some("searxng|1")));
        assert_eq!(Recorded::query(&calls.lock().unwrap().urls[0])["categories"], "science");
        // The next page goes to the engine that answered.
        web.search(CHAIN, "klima", 10, page.cursor.as_deref(), &WebFilters::default(), None).unwrap();
        assert_eq!(Recorded::query(&calls.lock().unwrap().urls[1])["pageno"], "2");
        let info = web.providers_info();
        let searx = info.as_array().unwrap().iter().find(|p| p["id"] == "searxng").unwrap();
        assert_eq!((searx["engine"]["needsBaseUrl"].as_bool(), searx["engine"]["baseUrl"].as_str()), (Some(true), Some("https://search.example.org")));
        // Years are checked on its results (it cannot ask for them).
        let years = WebFilters { year_from: Some(2022), year_to: Some(2022), ..Default::default() };
        let page = web.search(CHAIN, "klima", 10, None, &years, None).unwrap();
        assert_eq!(page.results.iter().map(|r| r.year).collect::<Vec<_>>(), [Some(2022)]);
    }
}
