//! Site icons on the host side: the safe fetcher for icon candidates, manifests and DOI
//! landing pages, and the points where saving or refreshing a source picks up its icon.
//! Choosing, decoding and storing are Rust library code (key-store `icons`, key-favicons).
use key_favicons::IconStore;
use key_safe_http::{
    CancellationToken, ContentTypePolicy, ContentTypeRule, ExactHostAllowlist, HttpError, HttpLimits, HttpPolicy, HttpRequest, SafeHttpClient,
    SchemePolicy,
};
use key_store::{
    Result, Store,
    icons::{Fetched, IconLink, IconRef, Want},
};
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// The shared store: `KEY_ICON_DIR` (Key's app data, set by the app), else beside this
/// workspace's library for a host started on its own.
pub fn icon_store(store: &Store) -> IconStore {
    IconStore::from_env(&store.root().join("icons"))
}

/// How long one icon request may take.
const ICON_TIMEOUT: Duration = Duration::from_secs(6);

/// One bounded GET: public HTTP(S) only, at most five hosts across redirects.
pub fn fetch(raw: &str, want: Want) -> Result<Fetched> {
    fetch_within(raw, want, ICON_TIMEOUT)
}

/// `fetch` that gives up after `timeout` (each hop's resolve, connect and transfer, and the
/// redirects together), so a caller's budget holds inside a request too.
fn fetch_within(raw: &str, want: Want, timeout: Duration) -> Result<Fetched> {
    let started = Instant::now();
    let url = key_store::media::import::public_url(raw)?;
    let mut hosts = vec![url.host_str().ok_or("URL has no host")?.to_string()];
    let mut rules = vec![ContentTypeRule::type_wildcard("image"), ContentTypeRule::exact("application/octet-stream"), ContentTypeRule::exact("text/plain")];
    match want {
        Want::Icon => {}
        Want::Manifest => rules.extend([ContentTypeRule::exact("application/json"), ContentTypeRule::structured_suffix("json")]),
        Want::Page => rules.extend([ContentTypeRule::exact("text/html"), ContentTypeRule::exact("application/xhtml+xml")]),
    }
    let types = ContentTypePolicy::new(rules.into_iter().collect::<std::result::Result<Vec<_>, _>>().map_err(|e| e.to_string())?, true).map_err(|e| e.to_string())?;
    let max = match want {
        Want::Icon => key_favicons::MAX_RASTER_BYTES,
        Want::Manifest => 64 * 1024,
        Want::Page => key_store::web_meta::MAX_HTML_BYTES,
    };
    loop {
        let left = timeout.saturating_sub(started.elapsed()).min(ICON_TIMEOUT);
        if left < Duration::from_millis(50) {
            return Err("Icon lookup took too long".into());
        }
        let limits = HttpLimits {
            max_response_bytes: max,
            max_redirects: 5,
            max_concurrent: 1,
            resolve_timeout: left.min(Duration::from_secs(4)),
            connect_timeout: left.min(Duration::from_secs(4)),
            request_timeout: left,
            ..Default::default()
        };
        let policy = HttpPolicy::new(ExactHostAllowlist::new(&hosts).map_err(|e| e.to_string())?, types.clone())
            .with_schemes(SchemePolicy::HttpAndHttps)
            .with_limits(limits)
            .map_err(|e| e.to_string())?;
        let request = HttpRequest::get(raw).and_then(|r| r.with_header("user-agent", "Key/0.1 site icon")).map_err(|e| e.to_string())?;
        match SafeHttpClient::new(policy).execute(request, &CancellationToken::active()) {
            Ok(response) if (200..300).contains(&response.status()) => {
                return Ok(Fetched { url: response.final_url().to_string(), mime: response.content_type().unwrap_or("").to_string(), bytes: response.body().to_vec() });
            }
            Ok(response) => return Err(format!("HTTP {}", response.status())),
            // A redirect to a CDN or the DOI's publisher: follow it, within bounds.
            Err(HttpError::HostDenied(host)) if hosts.len() < 5 && !hosts.contains(&host) => hosts.push(host),
            Err(error) => return Err(error.to_string()),
        }
    }
}

/// `fetch`, refusing once `budget` has passed and cutting each request short at the budget's
/// end: one icon never holds a save for long.
pub fn within(budget: Duration) -> impl Fn(&str, Want) -> Result<Fetched> {
    let start = Instant::now();
    move |url, want| {
        let left = budget.saturating_sub(start.elapsed());
        if left.is_zero() { Err("Icon lookup took too long".into()) } else { fetch_within(url, want, left) }
    }
}

/// The candidates the browser extension collected (`icons`), validated: at most 32, each an
/// HTTP(S) or `data:image/` URL with a known relation.
pub fn extension_links(args: &Value) -> Vec<IconLink> {
    let Some(list) = args.get("icons").and_then(Value::as_array) else { return Vec::new() };
    list.iter()
        .take(32)
        .filter_map(|v| serde_json::from_value::<IconLink>(v.clone()).ok())
        .filter(|l| {
            ["icon", "apple-touch-icon", "mask-icon", "manifest", "browser"].contains(&l.rel.as_str())
                && (l.url.starts_with("data:image/") && l.url.len() <= 1_400_000 || key_store::icons::site_key(&l.url).is_some() && l.url.len() <= 4096)
                && l.sizes.as_ref().is_none_or(|s| s.len() <= 200)
                && l.mime.as_ref().is_none_or(|s| s.len() <= 100)
        })
        .collect()
}

/// The panel's view of an icon: its store hash and tone, the site, and the small PNG as a
/// `data:` URL (an extension page cannot load Key's protocol).
pub fn preview_value(icons: &IconStore, icon: &IconRef, page_url: &str) -> Value {
    json!({"hash": icon.hash, "tone": icon.tone, "host": key_store::icons::site_key(page_url), "dataUrl": icons.data_url(&icon.hash)})
}

/// The icon for a page about to be saved, for the Save preview. Bounded to a few seconds.
pub fn for_preview(store: &Store, url: &str, html: &str, args: &Value) -> Option<Value> {
    let icons = icon_store(store);
    let fetch = within(Duration::from_secs(5));
    let icon = store.site_icon_for_page(&icons, url, html, &extension_links(args), &fetch).ok()??;
    Some(preview_value(&icons, &icon, url))
}

/// After a page is saved: attach its site's icon (and its journal's and publisher's, on the
/// publisher's own site) on a background thread, so the save never waits for icon fetches.
pub fn capture_later(store: Store, id: String, page_url: String, html: Option<String>, extra: Vec<IconLink>) {
    std::thread::spawn(move || {
        key_store::priority::set_thread_class(key_store::priority::Class::Background);
        let icons = icon_store(&store);
        let fetch = within(Duration::from_secs(20));
        let html = match html {
            Some(html) => html,
            // A source added by URL: the known site icon needs no page; otherwise read the page.
            None if key_store::icons::site_key(&page_url).and_then(|site| store.owner_icon("site", &site).ok().flatten()).is_some_and(|i| icons.contains(&i.hash)) => String::new(),
            None => fetch(&page_url, Want::Page).ok().filter(|r| r.mime.contains("html")).map(|r| String::from_utf8_lossy(&r.bytes).into_owned()).unwrap_or_default(),
        };
        let _ = store.capture_source_icon(&icons, &id, &page_url, &html, &extra, &fetch);
    });
}

/// On "Update metadata": known site, journal or publisher icons first, then a DOI landing.
pub fn backfill(store: &Store, id: &str) {
    let fetch = within(Duration::from_secs(8));
    let _ = store.backfill_icon(&icon_store(store), id, Some(&fetch));
}

/// Sources waiting for `backfill` on the icons' background queue, oldest first.
static QUEUE: Mutex<VecDeque<(Store, String)>> = Mutex::new(VecDeque::new());
/// Whether the queue's worker thread runs.
static WORKER: AtomicBool = AtomicBool::new(false);
/// The most sources that wait at once (a large Update metadata queues the first ones).
const MAX_QUEUED: usize = 500;

/// `backfill` later, on one background thread that works through the queue one source at a
/// time (at background priority, yielding to the person's work), so the caller's answer never
/// waits for icon fetches. A source already waiting is not queued twice.
pub fn backfill_later(store: Store, id: String) {
    {
        let mut queue = QUEUE.lock().unwrap_or_else(|e| e.into_inner());
        if queue.len() >= MAX_QUEUED || queue.iter().any(|(s, i)| *i == id && s.root() == store.root()) {
            return;
        }
        queue.push_back((store, id));
    }
    if WORKER.swap(true, Ordering::SeqCst) {
        return;
    }
    let spawned = std::thread::Builder::new().name("key-icon-backfill".into()).spawn(|| {
        key_store::priority::set_thread_class(key_store::priority::Class::Background);
        key_safe_http::with_priority(key_safe_http::Priority::Background, || loop {
            let next = QUEUE.lock().unwrap_or_else(|e| e.into_inner()).pop_front();
            let Some((store, id)) = next else {
                WORKER.store(false, Ordering::SeqCst);
                // Queued between the last pop and the flag: take it on, unless another worker did.
                if QUEUE.lock().unwrap_or_else(|e| e.into_inner()).is_empty() || WORKER.swap(true, Ordering::SeqCst) {
                    return;
                }
                continue;
            };
            key_store::priority::yield_if_needed();
            backfill(&store, &id);
        });
    });
    if spawned.is_err() {
        WORKER.store(false, Ordering::SeqCst);
    }
}

/// How many sources wait on the icons' background queue.
pub fn backfill_queued() -> usize {
    QUEUE.lock().unwrap_or_else(|e| e.into_inner()).len()
}

/// The scheduler's job that sweeps the shared icon store (manifest `scheduling.jobs`,
/// `metadata.icons.sweep`).
pub const SWEEP_JOB: &str = "icons";
/// How long an icon no workspace has marked as in use stays in the store. Workspaces mark
/// their icons each time they sweep (about daily while open), so only icons of workspaces
/// left closed for half a year, or of nothing at all, go; those are fetched again if needed.
pub const UNUSED_FOR: Duration = Duration::from_secs(180 * 24 * 3600);
/// The wait after opening before the first sweep, and between sweeps.
const SWEEP_SETTLE: Duration = Duration::from_secs(10 * 60);
const SWEEP_EVERY: Duration = Duration::from_secs(24 * 3600);

/// One run of the sweep job: tidies this workspace's icon records and removes icons unused for
/// `UNUSED_FOR` from the shared store, at idle priority. Answers `{nextRunInMs}` (the rest of
/// the settling time after opening, else a day) and what it removed.
pub fn sweep(store: &Store, opened: Duration) -> Value {
    key_store::priority::with_class(key_store::priority::Class::Idle, || sweep_at_this_priority(store, opened))
}

/// `sweep` at the calling thread's priority.
fn sweep_at_this_priority(store: &Store, opened: Duration) -> Value {
    let settling = SWEEP_SETTLE.saturating_sub(opened);
    if !settling.is_zero() {
        return json!({ "nextRunInMs": settling.as_millis() as u64 });
    }
    match store.sweep_icons(&icon_store(store), UNUSED_FOR) {
        Ok(report) => json!({
            "nextRunInMs": SWEEP_EVERY.as_millis() as u64,
            "forgotten": report.forgotten,
            "removedFiles": report.removed_files,
            "freedBytes": report.freed_bytes,
        }),
        // A busy or broken store: try again in an hour.
        Err(_) => json!({ "nextRunInMs": 3_600_000u64 }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refuses_private_and_executable_urls() {
        for url in ["file:///tmp/a.png", "javascript:alert(1)", "https://user:pw@example.org/a.png", "http://127.0.0.1/favicon.ico", "http://localhost/favicon.ico"] {
            assert!(fetch(url, Want::Icon).is_err(), "{url}");
        }
    }
    #[test]
    fn a_spent_budget_refuses_before_asking_and_backfills_queue_without_waiting() {
        let fetch = within(Duration::ZERO);
        let started = Instant::now();
        assert_eq!(fetch("https://example.org/favicon.ico", Want::Icon).err().as_deref(), Some("Icon lookup took too long"));
        assert!(started.elapsed() < Duration::from_millis(50));
        // Queuing returns at once; a source already waiting is queued once.
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let started = Instant::now();
        let before = backfill_queued();
        let mut queue = QUEUE.lock().unwrap();
        queue.push_back((store.clone(), "held".into()));
        drop(queue);
        backfill_later(store.clone(), "held".into());
        assert!(started.elapsed() < Duration::from_millis(50));
        assert!(backfill_queued() <= before + 1);
    }

    #[test]
    fn the_sweep_waits_for_the_app_to_settle_then_runs_daily() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        // At the test thread's priority: idle QoS can starve a test on a busy machine.
        assert_eq!(sweep_at_this_priority(&store, Duration::from_secs(60))["nextRunInMs"], 9 * 60 * 1000);
        assert!(sweep_at_this_priority(&store, Duration::from_secs(60)).get("removedFiles").is_none(), "nothing swept while settling");
        let ran = sweep_at_this_priority(&store, Duration::from_secs(3600));
        assert_eq!(ran["nextRunInMs"], 24 * 3600 * 1000);
        assert_eq!(ran["removedFiles"], 0);
    }

    #[test]
    fn extension_candidates_are_validated() {
        let args = json!({"icons": [
            {"url": "https://a.test/i.svg", "rel": "icon", "type": "image/svg+xml"},
            {"url": "data:image/png;base64,iVBORw0KGgo=", "rel": "browser"},
            {"url": "file:///etc/passwd", "rel": "icon"},
            {"url": "https://a.test/x", "rel": "stylesheet"},
            {"url": "https://doi.org/10.1/x", "rel": "icon"},
            {"url": "https://a.test/big", "rel": "icon", "sizes": "x".repeat(300)},
            "not an object"
        ]});
        let links = extension_links(&args);
        assert_eq!(links.iter().map(|l| l.url.as_str()).collect::<Vec<_>>(), ["https://a.test/i.svg", "data:image/png;base64,iVBORw0KGgo="]);
        let many = json!({"icons": (0..100).map(|i| json!({"url": format!("https://a.test/{i}.png"), "rel": "icon"})).collect::<Vec<_>>()});
        assert_eq!(extension_links(&many).len(), 32);
    }
}
