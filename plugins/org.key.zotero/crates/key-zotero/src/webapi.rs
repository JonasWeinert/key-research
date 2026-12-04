// Sync through the Zotero Web API (api.zotero.org, version 3): the second route beside the
// Key Sync plugin (plugin.rs). The person picks one of the two; they never run together.
//
// - The API key lives in Key's secret store (`kernel.secrets`, the Keychain in signed builds).
//   Main tells each workspace host the key in memory (`store_zotero_web_key`); it is never
//   written here and never sent back to a window.
// - Incremental: Key keeps the library version it last read. One request with
//   `If-Modified-Since-Version` answers 304 while nothing changed; otherwise the changed
//   item and collection versions (`format=versions`) and `deleted?since=` name what to fetch
//   and drop. Objects are kept flat in `web_items` and assembled into the same records the
//   plugin sends (top-level items with their files, notes and annotations), so the same mirror
//   and merge (sync.rs) run over them.
// - Writes go back with `If-Unmodified-Since-Version` (the item's version): a 412 means
//   Zotero changed the item since, so the value waits for the next run, which merges first.
// - Rate limits: `Backoff` and `Retry-After` (429, 503) are obeyed; short waits are slept, longer
//   ones stop the run and the next waits until then.
// - Switching from the plugin (or back) keeps the Zotero keys mapping (`tracked`), so nothing
//   is imported twice; only the mirror is fetched afresh.
use crate::{
    ImportOptions, Progress, Result,
    plugin::{self, Connection, Failure, Mirror, Outcome, PAnnotation, PAttachment, PCollection, PCreator, PNote, Record},
    state::State,
    sync::{self, Mode, Push, Pushed, Pusher},
};
use key_store::Store;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};
use std::{
    cell::Cell,
    collections::{BTreeMap, BTreeSet, HashMap},
    path::{Path, PathBuf},
    time::Duration,
};

pub const DEFAULT_BASE: &str = "https://api.zotero.org";
/// How Key names the key in its secret store (`service:<id>`, main/services/registry.ts).
pub const SECRET: &str = "service:zotero";
/// The API takes at most 50 keys per request.
const KEYS_PER_REQUEST: usize = 50;
/// How often the app asks while the API answers: one small request when nothing changed.
pub const WEB_EVERY_MS: u64 = 60_000;
/// A wait the API asks for that is slept within the run; longer ones end the run.
const SLEEP_AT_MOST: Duration = Duration::from_secs(10);

// ── Transport ───────────────────────────────────────────

#[derive(Clone, Debug)]
pub struct WebRequest {
    pub method: &'static str,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct WebResponse {
    pub status: u16,
    /// Names in lower case.
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl WebResponse {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(n, _)| n.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
    fn version(&self) -> Option<i64> {
        self.header("last-modified-version").and_then(|v| v.trim().parse().ok())
    }
    fn json(&self) -> std::result::Result<Json, Failure> {
        serde_json::from_str(&self.body).map_err(|e| Failure { connection: Connection::Error, message: format!("zotero.org sent an unreadable answer: {e}") })
    }
}

/// How Key reaches the API; the tests use a mock server or an in-memory one.
pub trait WebTransport {
    fn send(&self, request: &WebRequest) -> std::result::Result<WebResponse, String>;
    fn sleep(&self, duration: Duration) {
        std::thread::sleep(duration);
    }
}

/// HTTPS to api.zotero.org through the safe client; a loopback base (tests, smokes) goes
/// over plain HTTP to that port.
pub struct HttpWebTransport;

impl WebTransport for HttpWebTransport {
    fn send(&self, request: &WebRequest) -> std::result::Result<WebResponse, String> {
        let url = url::Url::parse(&request.url).map_err(|e| e.to_string())?;
        if matches!(url.host_str(), Some("127.0.0.1") | Some("localhost")) && url.scheme() == "http" {
            let mut path = url.path().to_string();
            if let Some(query) = url.query() {
                path = format!("{path}?{query}");
            }
            let port = url.port().unwrap_or(80);
            let response = crate::http::request_with(port, request.method, &path, &request.headers, request.body.as_deref(), Duration::from_secs(60)).map_err(|e| e.to_string())?;
            return Ok(WebResponse { status: response.status, headers: response.headers, body: response.body });
        }
        safe_send(request)
    }
}

fn safe_send(request: &WebRequest) -> std::result::Result<WebResponse, String> {
    use key_safe_http::{CancellationToken, ContentTypePolicy, ExactHostAllowlist, HttpLimits, HttpMethod, HttpPolicy, HttpRequest, RateLimit, SafeHttpClient, SchemePolicy};
    let failed = |e: key_safe_http::HttpError| e.to_string();
    let url = url::Url::parse(&request.url).map_err(|e| e.to_string())?;
    let host = url.host_str().ok_or("The address has no host")?.to_string();
    let limits = HttpLimits {
        max_response_bytes: 32 * 1024 * 1024,
        max_request_bytes: 1024 * 1024,
        max_redirects: 2,
        max_concurrent: 2,
        request_timeout: Duration::from_secs(60),
        rate: RateLimit::new(120, Duration::from_secs(60)).map_err(failed)?,
        queue_timeout: Duration::from_secs(30),
        ..HttpLimits::default()
    };
    let policy = HttpPolicy::new(ExactHostAllowlist::new([host]).map_err(failed)?, ContentTypePolicy::any())
        .with_schemes(SchemePolicy::HttpsOnly)
        .with_limits(limits)
        .map_err(failed)?;
    let method = match request.method {
        "GET" => HttpMethod::Get,
        "POST" => HttpMethod::Post,
        "PUT" => HttpMethod::Put,
        "PATCH" => HttpMethod::Patch,
        "DELETE" => HttpMethod::Delete,
        other => return Err(format!("Unsupported method {other}")),
    };
    let mut http = HttpRequest::new(method, url.as_str()).map_err(failed)?;
    for (name, value) in &request.headers {
        http = http.with_header(name.as_str(), value.as_str()).map_err(failed)?;
    }
    if let Some(body) = &request.body {
        http = http.with_header("content-type", "application/json").and_then(|r| r.with_body(body.clone().into_bytes())).map_err(failed)?;
    }
    let response = SafeHttpClient::shared("zotero-web-api", policy).execute(http, &CancellationToken::active()).map_err(failed)?;
    Ok(WebResponse {
        status: response.status(),
        headers: response.headers().iter().filter_map(|h| Some((h.name().to_lowercase(), h.value_str()?.to_string()))).collect(),
        body: String::from_utf8_lossy(response.body()).to_string(),
    })
}

/// One API session: the key, the base, and the waits the API asked for.
struct Api<'a> {
    t: &'a dyn WebTransport,
    base: String,
    key: String,
    /// When the API said to come back (milliseconds since the epoch).
    wait_until: Cell<Option<i64>>,
}

impl Api<'_> {
    fn wait(&self, seconds: u64) {
        let until = key_store::now_ms() + (seconds as i64) * 1000;
        if self.wait_until.get().is_none_or(|u| u < until) {
            self.wait_until.set(Some(until));
        }
    }

    /// One request, slept and repeated (twice) when the API asks for a short wait. Any other
    /// status comes back as it is.
    fn call(&self, method: &'static str, path: &str, headers: &[(&str, String)], body: Option<&Json>) -> std::result::Result<WebResponse, Failure> {
        let mut request = WebRequest {
            method,
            url: format!("{}{path}", self.base),
            headers: vec![("Zotero-API-Version".into(), "3".into()), ("Zotero-API-Key".into(), self.key.clone())],
            body: body.map(Json::to_string),
        };
        request.headers.extend(headers.iter().map(|(n, v)| (n.to_string(), v.clone())));
        for attempt in 0..3 {
            let response = self.t.send(&request).map_err(|e| Failure { connection: Connection::Error, message: format!("Could not reach zotero.org: {e}") })?;
            if let Some(seconds) = response.header("backoff").and_then(|v| v.trim().parse::<u64>().ok()) {
                self.wait(seconds);
            }
            if response.status == 429 || response.status == 503 {
                let seconds = response.header("retry-after").and_then(|v| v.trim().parse::<u64>().ok()).unwrap_or(if response.status == 429 { 5 } else { 30 });
                if attempt < 2 && Duration::from_secs(seconds) <= SLEEP_AT_MOST {
                    self.t.sleep(Duration::from_secs(seconds));
                    continue;
                }
                self.wait(seconds);
                return Err(Failure { connection: Connection::Error, message: format!("zotero.org asked Key to wait {seconds} s; it tries again then.") });
            }
            return Ok(response);
        }
        unreachable!("the loop returns")
    }

    /// A GET that must succeed (or answer 304 when `allow_304`).
    fn get(&self, path: &str, headers: &[(&str, String)]) -> std::result::Result<WebResponse, Failure> {
        let response = self.call("GET", path, headers, None)?;
        match response.status {
            200 | 304 => Ok(response),
            403 => Err(Failure { connection: Connection::Unpaired, message: "zotero.org did not accept the API key, or the key may not read this library.".into() }),
            404 => Err(Failure { connection: Connection::Error, message: "zotero.org does not know this library.".into() }),
            status => Err(Failure { connection: Connection::Error, message: format!("zotero.org answered {status}: {}", response.body.chars().take(200).collect::<String>()) }),
        }
    }
}

// ── Configuration and status ───────────────────────────

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WebLibrary {
    /// "user" or "group".
    pub kind: String,
    pub id: i64,
    pub name: String,
    pub editable: bool,
}

impl WebLibrary {
    fn prefix(&self) -> String {
        if self.kind == "group" { format!("/groups/{}", self.id) } else { format!("/users/{}", self.id) }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WebConfig {
    pub enabled: bool,
    pub paused: bool,
    /// Another API base (a mock server in tests and smokes); KEY_ZOTERO_API_URL also sets it.
    pub base_url: Option<String>,
    #[serde(rename = "userID")]
    pub user_id: Option<i64>,
    pub username: Option<String>,
    pub library: Option<WebLibrary>,
    pub options: ImportOptions,
    pub created_at: i64,
    pub write_since: Option<i64>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WebStatus {
    pub configured: bool,
    pub paused: bool,
    pub connection: Option<Connection>,
    pub message: Option<String>,
    pub checked_at: Option<i64>,
    pub synced_at: Option<i64>,
    #[serde(rename = "userID")]
    pub user_id: Option<i64>,
    pub username: Option<String>,
    pub library: Option<WebLibrary>,
    pub options: Option<ImportOptions>,
    /// The library version Key has read up to.
    pub library_version: Option<i64>,
    pub items: usize,
    pub report: Option<crate::ImportReport>,
    /// "on", or "read-only" (the key or the group does not allow writing).
    pub write_back: Option<String>,
    pub key_stamp: Option<String>,
    pub push_pending: bool,
    /// zotero.org asked Key to wait until then (milliseconds since the epoch).
    pub wait_until: Option<i64>,
    /// Whether main has told this host a key (never the key itself).
    pub has_key: bool,
    pub scope: Option<Json>,
}

pub(crate) fn config(state: &State) -> Option<WebConfig> {
    state.meta("webConfig").and_then(|c| serde_json::from_str(&c).ok())
}

fn save_config(state: &State, config: &WebConfig) -> Result<()> {
    state.set_meta("webConfig", &serde_json::to_string(config).map_err(|e| e.to_string())?)
}

fn status_of(state: &State) -> WebStatus {
    state.meta("webStatus").and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn save_status(state: &State, status: &WebStatus) -> Result<()> {
    state.set_meta("webStatus", &serde_json::to_string(status).map_err(|e| e.to_string())?)
}

/// Whether this workspace follows Zotero through the Web API.
pub fn configured(store: &Store) -> bool {
    State::open(store.root()).ok().and_then(|s| config(&s)).is_some_and(|c| c.enabled)
}

/// Which route keeps this workspace in sync with Zotero: "webApi", "plugin" or none.
pub fn route(store: &Store) -> Option<&'static str> {
    if configured(store) {
        Some("webApi")
    } else if plugin::configured(store) {
        Some("plugin")
    } else {
        None
    }
}

/// The Web API route steps aside for the plugin: its settings are kept (turned off), and its
/// objects are fetched afresh if it is chosen again. The Zotero keys mapping stays.
pub(crate) fn stand_aside(state: &mut State) -> Result<()> {
    if let Some(mut config) = config(state).filter(|c| c.enabled) {
        config.enabled = false;
        save_config(state, &config)?;
        state.clear_meta("webStatus")?;
        state.save_web_items(&[], &[], true)?;
    }
    Ok(())
}

pub fn status(store: &Store, has_key: bool) -> Result<WebStatus> {
    let state = State::open(store.root())?;
    let mut status = status_of(&state);
    match config(&state) {
        Some(config) if config.enabled => {
            status.configured = true;
            status.paused = config.paused;
            status.user_id = config.user_id;
            status.username = config.username.clone();
            status.library = config.library.clone();
            status.options = Some(config.options);
            if config.paused {
                status.connection = Some(Connection::Paused);
            }
        }
        _ => {
            status = WebStatus { connection: Some(Connection::Off), ..Default::default() };
        }
    }
    status.has_key = has_key;
    Ok(status)
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WebConfigure {
    pub options: Option<ImportOptions>,
    pub library: Option<WebLibrary>,
    #[serde(rename = "userID")]
    pub user_id: Option<i64>,
    pub username: Option<String>,
    pub paused: Option<bool>,
    pub write_back: Option<bool>,
    pub write_back_all: Option<bool>,
    pub base_url: Option<String>,
    /// Stops syncing through the Web API. What came from Zotero stays in Key.
    pub remove: bool,
}

/// Chooses the Web API route (the plugin's sync is turned off) and changes its settings.
pub fn configure(store: &Store, args: WebConfigure, has_key: bool) -> Result<WebStatus> {
    let mut state = State::open(store.root())?;
    if args.remove {
        state.clear_meta("webConfig")?;
        state.clear_meta("webStatus")?;
        state.save_web_items(&[], &[], true)?;
        state.save_plugin_items(&[], &[], true)?;
        return status(store, has_key);
    }
    let mut config = config(&state).unwrap_or_else(|| WebConfig { created_at: key_store::now_ms(), ..Default::default() });
    if !config.enabled {
        // One route at a time: the plugin's sync stands aside, keeping its pairing.
        plugin::stand_aside(&mut state)?;
        state.save_plugin_items(&[], &[], true)?;
        state.clear_meta("webStatus")?;
    }
    config.enabled = true;
    if let Some(mut options) = args.options {
        options.data_dir = None;
        options.collections = None;
        options.unlink_outside_scope = true;
        options.write_back = config.options.write_back;
        options.write_back_all = config.options.write_back_all;
        config.options = options;
    }
    if let Some(write_back) = args.write_back {
        if write_back && !config.options.write_back {
            config.write_since = Some(key_store::now_ms());
        }
        config.options.write_back = write_back;
    }
    if let Some(all) = args.write_back_all {
        config.options.write_back_all = all;
    }
    if let Some(library) = args.library {
        if config.library.as_ref().is_some_and(|l| l.kind != library.kind || l.id != library.id) {
            // Another library: its objects are fetched afresh.
            state.clear_meta("webStatus")?;
            state.save_web_items(&[], &[], true)?;
            state.save_plugin_items(&[], &[], true)?;
        }
        config.library = Some(library);
    }
    if args.user_id.is_some() {
        config.user_id = args.user_id;
    }
    if args.username.is_some() {
        config.username = args.username;
    }
    if let Some(paused) = args.paused {
        config.paused = paused;
    }
    if let Some(base) = args.base_url {
        config.base_url = Some(base).filter(|b| !b.trim().is_empty());
    }
    if config.library.is_none() {
        if let Some(user) = config.user_id {
            config.library = Some(WebLibrary { kind: "user".into(), id: user, name: "My Library".into(), editable: true });
        }
    }
    save_config(&state, &config)?;
    status(store, has_key)
}

fn base(config: Option<&WebConfig>, given: Option<&str>) -> String {
    given
        .map(String::from)
        .or_else(|| config.and_then(|c| c.base_url.clone()))
        .or_else(|| std::env::var("KEY_ZOTERO_API_URL").ok().filter(|v| !v.is_empty()))
        .unwrap_or_else(|| DEFAULT_BASE.to_string())
        .trim_end_matches('/')
        .to_string()
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebProbe {
    pub connection: Option<Connection>,
    pub message: Option<String>,
    #[serde(rename = "userID")]
    pub user_id: Option<i64>,
    pub username: Option<String>,
    pub libraries: Vec<WebLibrary>,
}

/// Whether zotero.org takes the key, and the libraries it may read (the person's own and
/// their groups), with whether it may write to each.
pub fn probe(store: Option<&Store>, t: &dyn WebTransport, key: Option<&str>, base_url: Option<&str>) -> WebProbe {
    let Some(key) = key.map(str::trim).filter(|k| !k.is_empty()) else {
        return WebProbe { connection: Some(Connection::Unpaired), message: Some("Add your Zotero API key first.".into()), ..Default::default() };
    };
    let saved = store.and_then(|s| State::open(s.root()).ok()).and_then(|s| config(&s));
    let api = Api { t, base: base(saved.as_ref(), base_url), key: key.to_string(), wait_until: Cell::new(None) };
    let fail = |f: Failure| WebProbe { connection: Some(f.connection), message: Some(f.message), ..Default::default() };
    let current = match api.get("/keys/current", &[]).and_then(|r| r.json()) {
        Ok(current) => current,
        Err(failure) => return fail(failure),
    };
    let Some(user) = current["userID"].as_i64() else {
        return WebProbe { connection: Some(Connection::Unpaired), message: Some("zotero.org did not accept the API key.".into()), ..Default::default() };
    };
    let access = &current["access"];
    let mut libraries = Vec::new();
    if access["user"]["library"].as_bool().unwrap_or(false) {
        libraries.push(WebLibrary { kind: "user".into(), id: user, name: "My Library".into(), editable: access["user"]["write"].as_bool().unwrap_or(false) });
    }
    let groups = &access["groups"];
    if groups.as_object().is_some_and(|g| !g.is_empty()) {
        let listed = api.get(&format!("/users/{user}/groups?limit=100"), &[]).and_then(|r| r.json());
        for group in listed.ok().and_then(|g| g.as_array().cloned()).unwrap_or_default() {
            let Some(id) = group["id"].as_i64() else { continue };
            let own = &groups[id.to_string()];
            let all = &groups["all"];
            if !(own["library"].as_bool().unwrap_or(false) || all["library"].as_bool().unwrap_or(false)) {
                continue;
            }
            let editable = own["write"].as_bool().or(all["write"].as_bool()).unwrap_or(false);
            let name = group["data"]["name"].as_str().unwrap_or("Group").to_string();
            libraries.push(WebLibrary { kind: "group".into(), id, name, editable });
        }
    }
    WebProbe { connection: Some(Connection::Ok), message: None, user_id: Some(user), username: current["username"].as_str().map(String::from), libraries }
}

// ── Assembling records ──────────────────────────────────

/// Keys of an item's data that are not Zotero fields.
const NOT_FIELDS: &[&str] = &[
    "key", "version", "itemType", "creators", "tags", "collections", "relations", "dateAdded", "dateModified", "deleted", "parentItem", "note", "linkMode", "contentType", "charset",
    "filename", "md5", "mtime", "path", "inPublications",
];

type Flat = BTreeMap<String, (Option<String>, i64, Json)>;

fn load_flat(state: &State) -> Result<Flat> {
    Ok(state.web_items()?.into_iter().map(|(key, (parent, version, data))| (key, (parent, version, serde_json::from_str(&data).unwrap_or(Json::Null)))).collect())
}

/// The top-level item an object belongs to (itself if it has no parent).
fn top_of(flat: &Flat, key: &str) -> Option<String> {
    let mut current = key.to_string();
    for _ in 0..4 {
        let (parent, _, _) = flat.get(&current)?;
        match parent {
            Some(parent) => current = parent.clone(),
            None => return Some(current),
        }
    }
    None
}

fn children(flat: &Flat) -> HashMap<String, Vec<String>> {
    let mut index: HashMap<String, Vec<String>> = HashMap::new();
    for (key, (parent, _, _)) in flat {
        if let Some(parent) = parent {
            index.entry(parent.clone()).or_default().push(key.clone());
        }
    }
    index
}

fn is_deleted(data: &Json) -> bool {
    data["deleted"].as_bool().unwrap_or(false) || data["deleted"].as_i64().is_some_and(|d| d != 0)
}

fn link_mode(mode: &str) -> Option<i64> {
    Some(match mode {
        "imported_file" => 0,
        "imported_url" => 1,
        "linked_file" => 2,
        "linked_url" => 3,
        "embedded_image" => 4,
        _ => return None,
    })
}

fn annotation_kind(kind: &str) -> i64 {
    match kind {
        "highlight" => 1,
        "note" => 2,
        "image" => 3,
        "ink" => 4,
        "underline" => 5,
        "text" => 6,
        _ => 1,
    }
}

/// Where Zotero keeps a stored file on this Mac, when it does (the API knows only its name).
fn local_path(key: &str, data: &Json, data_dir: Option<&Path>) -> Option<String> {
    match data["linkMode"].as_str().unwrap_or("") {
        "linked_file" => data["path"].as_str().filter(|p| p.starts_with('/')).map(String::from),
        "imported_file" | "imported_url" => {
            let file = data_dir?.join("storage").join(key).join(data["filename"].as_str()?);
            file.is_file().then(|| file.to_string_lossy().to_string())
        }
        _ => None,
    }
}

fn note_of(key: &str, data: &Json) -> PNote {
    let html = data["note"].as_str().unwrap_or("").to_string();
    let title = crate::html::html_to_text(&html).lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("").chars().take(120).collect();
    PNote { key: key.to_string(), title, html }
}

fn attachment_of(key: &str, data: &Json, flat: &Flat, index: &HashMap<String, Vec<String>>, data_dir: Option<&Path>) -> PAttachment {
    let annotations = index
        .get(key)
        .into_iter()
        .flatten()
        .filter_map(|child| flat.get(child).map(|(_, _, d)| (child, d)))
        .filter(|(_, d)| d["itemType"] == "annotation" && !is_deleted(d))
        .map(|(child, d)| PAnnotation {
            key: child.clone(),
            kind: annotation_kind(d["annotationType"].as_str().unwrap_or("")),
            text: d["annotationText"].as_str().unwrap_or("").to_string(),
            comment: d["annotationComment"].as_str().unwrap_or("").to_string(),
            color: d["annotationColor"].as_str().unwrap_or("").to_string(),
            page_index: d["annotationPosition"].as_str().and_then(|p| serde_json::from_str::<Json>(p).ok()).and_then(|p| p["pageIndex"].as_i64()),
            sort_index: d["annotationSortIndex"].as_str().unwrap_or("").to_string(),
        })
        .collect();
    PAttachment {
        key: key.to_string(),
        title: data["title"].as_str().unwrap_or("").to_string(),
        content_type: data["contentType"].as_str().unwrap_or("").to_string(),
        link_mode: link_mode(data["linkMode"].as_str().unwrap_or("")),
        path: local_path(key, data, data_dir),
        annotations,
    }
}

/// One top-level item as the plugin would send it.
fn record(top: &str, flat: &Flat, index: &HashMap<String, Vec<String>>, data_dir: Option<&Path>) -> Option<Record> {
    let (_, version, data) = flat.get(top)?;
    let mut record = Record {
        key: top.to_string(),
        library_id: None,
        item_type: data["itemType"].as_str().unwrap_or("").to_string(),
        date_added: data["dateAdded"].as_str().unwrap_or("").to_string(),
        date_modified: data["dateModified"].as_str().unwrap_or("").to_string(),
        stamp: version.to_string(),
        deleted: is_deleted(data),
        fields: BTreeMap::new(),
        creators: serde_json::from_value::<Vec<PCreator>>(data["creators"].clone()).unwrap_or_default(),
        tags: data["tags"].as_array().into_iter().flatten().filter_map(|t| t["tag"].as_str().map(String::from)).collect(),
        collections: serde_json::from_value(data["collections"].clone()).unwrap_or_default(),
        ..Default::default()
    };
    match record.item_type.as_str() {
        "note" => record.note = Some(note_of(top, data)),
        "attachment" => record.attachment = Some(attachment_of(top, data, flat, index, data_dir)),
        _ => {
            if let Some(object) = data.as_object() {
                for (name, value) in object {
                    if !NOT_FIELDS.contains(&name.as_str()) && (value.is_string() || value.is_number()) {
                        record.fields.insert(name.clone(), value.clone());
                    }
                }
            }
            for child in index.get(top).into_iter().flatten() {
                let Some((_, _, d)) = flat.get(child) else { continue };
                if is_deleted(d) {
                    continue;
                }
                match d["itemType"].as_str() {
                    Some("note") => record.notes.push(note_of(child, d)),
                    Some("attachment") => record.attachments.push(attachment_of(child, d, flat, index, data_dir)),
                    _ => {}
                }
            }
        }
    }
    Some(record)
}

// ── Sync ────────────────────────────────────────────────

/// One sync through the Web API with this key: called on the app's timer and when a window
/// gets focus; one small request when nothing changed.
pub fn sync(store: &Store, t: &dyn WebTransport, key: Option<&str>, force: bool, progress: &dyn Fn(Progress)) -> Result<Outcome> {
    let state = State::open(store.root())?;
    let Some(config) = config(&state).filter(|c| c.enabled) else {
        return Ok(Outcome { connection: Some(Connection::Off), ..Default::default() });
    };
    if config.paused {
        return Ok(Outcome { connection: Some(Connection::Paused), ..Default::default() });
    }
    let Some(key) = key.filter(|k| !k.trim().is_empty()) else {
        return finish(&state, Err(Failure { connection: Connection::Unpaired, message: "Key has no Zotero API key. Add it in the Zotero sheet or Settings › Services.".into() }));
    };
    let status = status_of(&state);
    if let Some(until) = status.wait_until.filter(|u| *u > key_store::now_ms()) {
        if !force {
            return Ok(Outcome { connection: status.connection.clone(), message: status.message.clone(), next_ms: Some((until - key_store::now_ms()) as u64), ..Default::default() });
        }
    }
    let api = Api { t, base: base(Some(&config), None), key: key.to_string(), wait_until: Cell::new(None) };
    let outcome = sync_with(store, &api, &config, force, progress);
    let mut outcome = finish(&state, outcome)?;
    let mut status = status_of(&state);
    status.wait_until = api.wait_until.get();
    save_status(&state, &status)?;
    if let Some(until) = status.wait_until {
        outcome.next_ms = Some(((until - key_store::now_ms()).max(0) as u64).max(WEB_EVERY_MS));
    }
    Ok(outcome)
}

fn finish(state: &State, outcome: std::result::Result<Outcome, Failure>) -> Result<Outcome> {
    let mut status = status_of(state);
    let outcome = match outcome {
        Ok(outcome) => outcome,
        Err(failure) => Outcome { connection: Some(failure.connection), message: Some(failure.message), ..Default::default() },
    };
    if outcome.connection == Some(Connection::Ok) {
        status.checked_at = Some(key_store::now_ms());
    }
    status.connection = outcome.connection.clone();
    status.message = outcome.message.clone();
    save_status(state, &status)?;
    Ok(outcome)
}

fn scope_of(config: &WebConfig) -> Json {
    match (&config.options.collection_keys, &config.options.item_keys) {
        (None, None) => json!({"type": "all"}),
        (collections, items) => json!({"type": "mixed", "collections": collections.clone().unwrap_or_default(), "items": items.clone().unwrap_or_default()}),
    }
}

fn versions(response: &WebResponse) -> std::result::Result<BTreeMap<String, i64>, Failure> {
    let map: BTreeMap<String, i64> = serde_json::from_value(response.json()?).map_err(|e| Failure { connection: Connection::Error, message: e.to_string() })?;
    Ok(map)
}

fn sync_with(store: &Store, api: &Api, config: &WebConfig, force: bool, progress: &dyn Fn(Progress)) -> std::result::Result<Outcome, Failure> {
    let mut state = State::open(store.root())?;
    let mut status = status_of(&state);
    let library = config.library.clone().ok_or_else(|| Failure { connection: Connection::Error, message: "Choose which Zotero library to follow.".into() })?;
    let prefix = library.prefix();
    let since = status.library_version.unwrap_or(0);
    let full = status.library_version.is_none();
    let scope = scope_of(config);
    let scope_changed = status.scope.as_ref() != Some(&scope);

    // Zotero's side: which items changed since the version Key read.
    let conditional: Vec<(&str, String)> = if full { Vec::new() } else { vec![("If-Modified-Since-Version", since.to_string())] };
    let changed = api.get(&format!("{prefix}/items?since={since}&format=versions&includeTrashed=1"), &conditional)?;
    let unchanged = changed.status == 304;
    let version = if unchanged { since } else { changed.version().unwrap_or(since) };

    let write_back = match config.options.write_back {
        false => None,
        true if !library.editable => Some("read-only"),
        true => Some("on"),
    };
    let writes = write_back == Some("on");
    let key_changed = writes && (status.push_pending || status.key_stamp != Some(plugin::key_stamp(store)?));
    if status.write_back.as_deref() != write_back {
        status.write_back = write_back.map(String::from);
        save_status(&state, &status)?;
    }
    if unchanged && !force && !key_changed && !scope_changed {
        return Ok(Outcome { connection: Some(Connection::Ok), ..Default::default() });
    }

    let mut flat = load_flat(&state)?;
    let before = flat.clone();
    let mut touched: BTreeSet<String> = BTreeSet::new();
    let mut removed: Vec<String> = Vec::new();
    let mut upserts: Vec<(String, Option<String>, i64, String)> = Vec::new();
    let mut collections: BTreeMap<String, PCollection> = state.meta("webCollections").and_then(|c| serde_json::from_str(&c).ok()).unwrap_or_default();
    if !unchanged {
        let item_versions = versions(&changed)?;
        // Collections changed and objects deleted since then.
        let collection_versions = versions(&api.get(&format!("{prefix}/collections?since={since}&format=versions"), &[])?)?;
        if full {
            collections.clear();
            // Whatever Key held of an earlier fetch is replaced.
            removed.extend(flat.keys().filter(|k| !item_versions.contains_key(*k)).cloned());
        } else {
            let deleted = api.get(&format!("{prefix}/deleted?since={since}"), &[])?.json()?;
            for key in deleted["items"].as_array().into_iter().flatten().filter_map(Json::as_str) {
                if flat.contains_key(key) {
                    removed.push(key.to_string());
                }
            }
            for key in deleted["collections"].as_array().into_iter().flatten().filter_map(Json::as_str) {
                collections.remove(key);
            }
        }
        // Fetch what changed, 50 at a time.
        let wanted: Vec<String> = item_versions.iter().filter(|(k, v)| flat.get(*k).is_none_or(|(_, have, _)| have != *v)).map(|(k, _)| k.clone()).collect();
        let total = wanted.len();
        for (done, chunk) in wanted.chunks(KEYS_PER_REQUEST).enumerate() {
            let answer = api.get(&format!("{prefix}/items?itemKey={}&includeTrashed=1&limit={KEYS_PER_REQUEST}", chunk.join(",")), &[])?.json()?;
            for object in answer.as_array().into_iter().flatten() {
                let Some(key) = object["key"].as_str() else { continue };
                let data = object["data"].clone();
                let parent = data["parentItem"].as_str().filter(|p| !p.is_empty()).map(String::from);
                let version = object["version"].as_i64().unwrap_or(0);
                upserts.push((key.to_string(), parent, version, data.to_string()));
            }
            progress(Progress::new("fetching", ((done + 1) * KEYS_PER_REQUEST).min(total), total));
        }
        let wanted_collections: Vec<String> = collection_versions.keys().cloned().collect();
        for chunk in wanted_collections.chunks(KEYS_PER_REQUEST) {
            let answer = api.get(&format!("{prefix}/collections?collectionKey={}&limit={KEYS_PER_REQUEST}", chunk.join(",")), &[])?.json()?;
            for object in answer.as_array().into_iter().flatten() {
                let Some(key) = object["key"].as_str() else { continue };
                let data = &object["data"];
                collections.insert(
                    key.to_string(),
                    PCollection { key: key.to_string(), name: data["name"].as_str().unwrap_or("").to_string(), parent_key: data["parentCollection"].as_str().map(String::from) },
                );
            }
        }
        for key in &removed {
            flat.remove(key);
            touched.insert(key.clone());
        }
        for (key, parent, version, data) in &upserts {
            flat.insert(key.clone(), (parent.clone(), *version, serde_json::from_str(data).unwrap_or(Json::Null)));
            touched.insert(key.clone());
        }
        state.save_web_items(&upserts, &removed, full).map_err(Failure::from)?;
        state.set_meta("webCollections", &serde_json::to_string(&collections).map_err(|e| e.to_string())?)?;
    }

    // The mirror the merge reads: the top-level items whose objects changed.
    let data_dir = crate::default_data_dir();
    let index = children(&flat);
    let mut mirror = Mirror::load(&state)?;
    if full || mirror.items.is_empty() {
        let records: Vec<Record> = flat.iter().filter(|(_, (parent, _, _))| parent.is_none()).filter_map(|(key, _)| record(key, &flat, &index, data_dir.as_deref())).collect();
        mirror.replace(collections.values().cloned().collect(), records);
    } else {
        let mut tops: BTreeSet<String> = BTreeSet::new();
        for key in &touched {
            tops.extend(top_of(&before, key));
            tops.extend(top_of(&flat, key));
        }
        for top in tops {
            match record(&top, &flat, &index, data_dir.as_deref()).filter(|_| flat.get(&top).is_some_and(|(p, _, _)| p.is_none())) {
                Some(record) => mirror.upsert(vec![record]),
                None => mirror.remove(&top),
            }
        }
        mirror.collections = collections.values().cloned().collect();
    }
    mirror.save(&mut state)?;
    status.library_version = Some(version);
    status.scope = Some(scope);
    save_status(&state, &status)?;

    let snapshot = mirror.snapshot(Path::new("Zotero"));
    let mut options = config.options.clone();
    options.unlink_outside_scope = true;
    let pusher = WebPusher { api, prefix: &prefix, mirror: &mirror, since: config.write_since.unwrap_or(config.created_at), down: Cell::new(false) };
    let report = sync::run_snapshot(store, &options, Mode::Sync, &snapshot, writes.then_some(&pusher as &dyn Pusher), progress)?;
    let mut status = status_of(&state);
    status.key_stamp = if writes { Some(plugin::key_stamp(store)?) } else { None };
    status.push_pending = report.push_failed > 0;
    let moved =
        report.added + report.updated + report.trashed + report.restored + report.notes + report.notes_updated + report.notes_deleted + report.collections + report.unlinked + report.pushed;
    if moved > 0 || status.synced_at.is_none() {
        status.synced_at = Some(key_store::now_ms());
    }
    status.items = report.items;
    status.report = Some(report.clone());
    save_status(&state, &status)?;
    Ok(Outcome { ran: true, connection: Some(Connection::Ok), message: None, report: Some(report), next_ms: None })
}

/// Writes one item's changes with the item's version as precondition.
struct WebPusher<'a> {
    api: &'a Api<'a>,
    prefix: &'a str,
    mirror: &'a Mirror,
    since: i64,
    /// zotero.org stopped answering: the rest waits for the next run.
    down: Cell<bool>,
}

impl Pusher for WebPusher<'_> {
    fn since(&self) -> i64 {
        self.since
    }

    fn push(&self, push: &Push) -> Pushed {
        if self.down.get() {
            return Pushed::Retry;
        }
        let Some(record) = self.mirror.items.get(&push.key) else { return Pushed::Retry };
        let (body, skipped) = crate::write::web_patch(record, push);
        if body.as_object().is_some_and(Map::is_empty) {
            return Pushed::Done { skipped };
        }
        let headers = [("If-Unmodified-Since-Version", record.stamp.clone())];
        let response = match self.api.call("PATCH", &format!("{}/items/{}", self.prefix, push.key), &headers, Some(&body)) {
            Ok(response) => response,
            Err(_) => {
                self.down.set(true);
                return Pushed::Retry;
            }
        };
        match response.status {
            200 | 204 => Pushed::Done { skipped },
            // Changed in Zotero since Key read it: the next run merges that first.
            412 => Pushed::Retry,
            403 => Pushed::Rejected("the API key may not change this library.".into()),
            404 => Pushed::Rejected("the item is no longer in Zotero.".into()),
            400 | 409 | 413 => Pushed::Rejected(format!("zotero.org refused the change: {}", response.body.chars().take(200).collect::<String>())),
            _ => {
                self.down.set(true);
                Pushed::Retry
            }
        }
    }
}

/// Main hands the hosts the key; the tests and the lifecycle use this to point at a folder.
pub fn workspace_root(store: &Store) -> PathBuf {
    store.root().to_path_buf()
}
