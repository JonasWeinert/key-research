// What the user follows (an RSS/Atom feed, a saved OpenAlex search, an author, a journal, a
// topic, new works citing a collection, a PubMed search) and each one's fetch state (when it
// was checked, when it is due, failures, ETag/Last-Modified, the OpenAlex cursor): feeds' own
// table in the workspace database (`Store::plugin_tables`), created by its own
// `ensure_schema`. What a subscription brings is the library's: each subscription is an Inbox
// sender (key-store inbox.rs), registered when it is saved and removed when it goes, and what
// it found is delivered through `Store::deliver_to_inbox`. Workspaces from before the split
// keep their table (`feed_subscriptions`) and its rows as they were.
use key_store::inbox::{RecentRecord, Sender};
use key_store::rusqlite::{Connection, OptionalExtension, params};
use key_store::{Result, Store, new_id, now_ms};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};

pub const PLUGIN: &str = "org.key.feeds";

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS feed_subscriptions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  interval_minutes INTEGER NOT NULL DEFAULT 360,
  paused INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  checked_at INTEGER,
  next_at INTEGER,
  failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  etag TEXT,
  last_modified TEXT,
  cursor TEXT
);
-- A journal follow that checks the journal's own feed (journal_feeds.rs): the feed, where it
-- came from, when it was last validated, and the person's choice (mode 'openalex': never look).
CREATE TABLE IF NOT EXISTS journal_feeds (
  subscription_id TEXT PRIMARY KEY,
  feed_url TEXT,
  feed_source TEXT,
  checked_at INTEGER,
  mode TEXT,
  list_version TEXT,
  source_name TEXT,
  failures INTEGER NOT NULL DEFAULT 0
);
-- The journal feeds list (journal-feeds.json, the last good copy) and its fetch state.
CREATE TABLE IF NOT EXISTS journal_feed_list (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT,
  etag TEXT,
  last_modified TEXT,
  fetched_at INTEGER,
  checked_at INTEGER,
  error TEXT
);
";

fn e(error: impl std::fmt::Display) -> String {
    error.to_string()
}

pub fn ensure_schema(db: &Connection) -> Result<()> {
    db.execute_batch(SCHEMA).map_err(e)
}

/// rss | openalex | author | venue | topic | citing | related | pubmed
pub const KINDS: &[&str] = &["rss", "openalex", "author", "venue", "topic", "citing", "related", "pubmed"];
pub const MIN_INTERVAL: i64 = 15;
pub const MAX_INTERVAL: i64 = 7 * 24 * 60;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Subscription {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub config: Map<String, Json>,
    pub interval_minutes: i64,
    pub paused: bool,
    pub created_at: i64,
    pub checked_at: Option<i64>,
    pub next_at: Option<i64>,
    pub failures: i64,
    pub last_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub etag: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_modified: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// Items from it that are unread and not dismissed (the Inbox's count).
    #[serde(default)]
    pub unread: i64,
    #[serde(default)]
    pub total: i64,
    /// When it last brought something new.
    #[serde(default)]
    pub last_item_at: Option<i64>,
    /// The last 30 days: what arrived and what was kept (added to the library).
    #[serde(default)]
    pub recent: RecentRecord,
    /// A journal follow's own feed, when it checks that instead of OpenAlex.
    #[serde(flatten)]
    pub journal_feed: JournalFeed,
}

/// Where a journal follow's items come from (journal_feeds.rs): its feed (`feedUrl`, found by
/// `feedSource` "publisher:<id>" | "wikidata" | "journal", validated at `feedCheckedAt`), or
/// OpenAlex. `feedMode` "openalex" is the person's choice not to use a feed.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JournalFeed {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feed_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feed_source: Option<String>,
    /// The publisher rule's name, for "Checks the journal's feed · Elsevier".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feed_source_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feed_checked_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub feed_mode: Option<String>,
    /// The list version it was last looked up with (not sent).
    #[serde(skip)]
    pub list_version: Option<String>,
    /// Feed checks failed in a row (three fall back to OpenAlex; not sent).
    #[serde(skip)]
    pub failures: i64,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionInput {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub config: Option<Map<String, Json>>,
    #[serde(default)]
    pub interval_minutes: Option<i64>,
    #[serde(default)]
    pub paused: Option<bool>,
}

/// How one check went, as the poller records it.
#[derive(Clone, Debug, Default)]
pub struct Check {
    pub ok: bool,
    pub error: Option<String>,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub cursor: Option<String>,
    /// A wait the service asked for (Retry-After), beyond the usual backoff.
    pub retry_after_ms: Option<i64>,
}

/// The default check interval for a kind, in minutes: feeds change more often than catalogues.
pub fn default_interval(kind: &str) -> i64 {
    if kind == "rss" { 180 } else { 720 }
}

/// What makes two subscriptions the same: a feed's address, a search and its filters, an id.
pub fn identity(kind: &str, config: &Map<String, Json>) -> String {
    let pick = |k: &str| config.get(k).map(|v| match v {
        Json::String(s) => s.trim().to_lowercase(),
        other => other.to_string(),
    });
    match kind {
        "rss" => format!("rss:{}", pick("url").unwrap_or_default().trim_end_matches('/')),
        "openalex" => format!("openalex:{}|{}", pick("query").unwrap_or_default(), pick("filters").unwrap_or_default()),
        "pubmed" => format!("pubmed:{}", pick("query").unwrap_or_default()),
        // Works citing a discovery map's works (`openalexIds`), or a collection's or a source's.
        "citing" if !work_ids(config).is_empty() => format!("citing:works:{}", work_ids(config).join("|")),
        "citing" => format!("citing:{}|{}", pick("collectionId").unwrap_or_default(), pick("sourceId").unwrap_or_default()),
        "related" => format!("related:{}", work_ids(config).join("|")),
        // A topic narrowed by words is a different follow from the topic.
        "topic" if pick("query").is_some_and(|q| !q.is_empty()) => format!("topic:{}|{}", pick("openalexId").unwrap_or_default(), pick("query").unwrap_or_default()),
        other => format!("{other}:{}", pick("openalexId").or_else(|| pick("orcid")).or_else(|| pick("issn")).unwrap_or_default()),
    }
}

/// A follow's OpenAlex work ids (`openalexIds`: a discovery map's works), short, upper-cased,
/// sorted and without repeats, so the same map is the same follow whatever its order.
pub fn work_ids(config: &Map<String, Json>) -> Vec<String> {
    let mut ids: Vec<String> = config
        .get("openalexIds")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(Json::as_str)
        .map(|id| id.trim().trim_end_matches('/').rsplit('/').next().unwrap_or("").to_uppercase())
        .filter(|id| id.len() > 1 && id.starts_with('W') && id[1..].chars().all(|c| c.is_ascii_digit()))
        .collect();
    ids.sort();
    ids.dedup();
    ids
}

const COLUMNS: &str = "s.id, s.kind, s.title, s.config, s.interval_minutes, s.paused, s.created_at, s.checked_at, s.next_at, s.failures, s.last_error, s.etag, s.last_modified, s.cursor,
  j.feed_url, j.feed_source, j.checked_at, j.mode, j.list_version, j.source_name, coalesce(j.failures, 0) FROM feed_subscriptions s LEFT JOIN journal_feeds j ON j.subscription_id = s.id";

fn read_subscription(r: &key_store::rusqlite::Row) -> key_store::rusqlite::Result<Subscription> {
    Ok(Subscription {
        id: r.get(0)?,
        kind: r.get(1)?,
        title: r.get(2)?,
        config: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
        interval_minutes: r.get(4)?,
        paused: r.get::<_, i64>(5)? != 0,
        created_at: r.get(6)?,
        checked_at: r.get(7)?,
        next_at: r.get(8)?,
        failures: r.get(9)?,
        last_error: r.get(10)?,
        etag: r.get(11)?,
        last_modified: r.get(12)?,
        cursor: r.get(13)?,
        unread: 0,
        total: 0,
        last_item_at: None,
        recent: RecentRecord::default(),
        journal_feed: JournalFeed {
            feed_url: r.get(14)?,
            feed_source: r.get(15)?,
            feed_source_name: r.get(19)?,
            feed_checked_at: r.get(16)?,
            feed_mode: r.get(17)?,
            list_version: r.get(18)?,
            failures: r.get(20)?,
        },
    })
}

/// feeds' tables, on the workspace store.
pub(crate) fn tables<T>(store: &Store, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
    store.plugin_tables(|db| {
        ensure_schema(db)?;
        f(db)
    })
}

fn sender(s: &Subscription) -> Sender {
    Sender { id: s.id.clone(), plugin: PLUGIN.into(), kind: s.kind.clone(), title: s.title.clone() }
}

/// Subscriptions on the workspace store.
pub trait Subscriptions {
    fn feed_subscriptions(&self) -> Result<Vec<Subscription>>;
    fn feed_subscription(&self, id: &str) -> Result<Option<Subscription>>;
    /// The subscription that already follows this, if any.
    fn find_feed_subscription(&self, kind: &str, config: &Map<String, Json>) -> Result<Option<Subscription>>;
    /// Creates (or, with an id, changes) a subscription. Following something already followed
    /// answers the existing one.
    fn save_feed_subscription(&self, input: &SubscriptionInput) -> Result<Subscription>;
    /// Removes a subscription, and from the Inbox the items only it brought, but those saved
    /// or added.
    fn delete_feed_subscription(&self, id: &str) -> Result<()>;
    /// Subscriptions due a check now: not paused, and their time has come.
    fn due_feed_subscriptions(&self, now: i64) -> Result<Vec<Subscription>>;
    /// Records a check: on failure the next one backs off (twice the interval each time, at
    /// most a day, or what the service asked for).
    fn record_feed_check(&self, id: &str, check: &Check) -> Result<()>;
    /// Asks for a check at once (Refresh).
    fn feed_check_now(&self, id: Option<&str>) -> Result<()>;
}

impl Subscriptions for Store {
    fn feed_subscriptions(&self) -> Result<Vec<Subscription>> {
        let mut list: Vec<Subscription> = tables(self, |db| {
            let mut statement = db.prepare(&format!("SELECT {COLUMNS} ORDER BY s.created_at")).map_err(e)?;
            let rows = statement.query_map([], read_subscription).map_err(e)?;
            rows.collect::<std::result::Result<_, _>>().map_err(e)
        })?;
        let counts = self.inbox_sender_counts(PLUGIN)?;
        for s in &mut list {
            if let Some(c) = counts.get(&s.id) {
                (s.unread, s.total, s.last_item_at, s.recent) = (c.unread, c.total, c.last_item_at, c.recent.clone());
            }
        }
        Ok(list)
    }

    fn feed_subscription(&self, id: &str) -> Result<Option<Subscription>> {
        let found = tables(self, |db| db.query_row(&format!("SELECT {COLUMNS} WHERE s.id = ?1"), [id], read_subscription).optional().map_err(e))?;
        let Some(mut s) = found else { return Ok(None) };
        if let Some(c) = self.inbox_sender_counts(PLUGIN)?.remove(&s.id) {
            (s.unread, s.total, s.last_item_at, s.recent) = (c.unread, c.total, c.last_item_at, c.recent);
        }
        Ok(Some(s))
    }

    fn find_feed_subscription(&self, kind: &str, config: &Map<String, Json>) -> Result<Option<Subscription>> {
        let wanted = identity(kind, config);
        Ok(self.feed_subscriptions()?.into_iter().find(|s| identity(&s.kind, &s.config) == wanted))
    }

    fn save_feed_subscription(&self, input: &SubscriptionInput) -> Result<Subscription> {
        let interval = |kind: &str| input.interval_minutes.unwrap_or_else(|| default_interval(kind)).clamp(MIN_INTERVAL, MAX_INTERVAL);
        if let Some(id) = input.id.as_deref() {
            let current = self.feed_subscription(id)?.ok_or("No such subscription")?;
            let config = input.config.clone().unwrap_or(current.config.clone());
            let title = input.title.as_deref().map(str::trim).filter(|t| !t.is_empty()).unwrap_or(&current.title).to_string();
            let paused = input.paused.unwrap_or(current.paused);
            let minutes = input.interval_minutes.map(|_| interval(&current.kind)).unwrap_or(current.interval_minutes);
            // A changed interval or a resumed subscription is next checked on its new schedule.
            let next = if minutes != current.interval_minutes || (current.paused && !paused) {
                Some(current.checked_at.map(|at| at + minutes * 60_000).unwrap_or_else(now_ms))
            } else {
                current.next_at
            };
            tables(self, |db| {
                db.execute(
                    "UPDATE feed_subscriptions SET title = ?2, config = ?3, interval_minutes = ?4, paused = ?5, next_at = ?6 WHERE id = ?1",
                    params![id, title, Json::Object(config).to_string(), minutes, paused as i64, next],
                )
                .map_err(e)
            })?;
            let saved = self.feed_subscription(id)?.ok_or("No such subscription")?;
            // A renamed subscription is renamed in the Inbox too.
            self.register_inbox_sender(&sender(&saved))?;
            return Ok(saved);
        }
        let kind = input.kind.trim();
        if !KINDS.contains(&kind) {
            return Err(format!("Unknown subscription kind {kind}"));
        }
        let config = input.config.clone().unwrap_or_default();
        if let Some(existing) = self.find_feed_subscription(kind, &config)? {
            return Ok(existing);
        }
        let id = new_id();
        let title = input.title.as_deref().map(str::trim).filter(|t| !t.is_empty()).unwrap_or("Untitled feed").chars().take(300).collect::<String>();
        tables(self, |db| {
            db.execute(
                "INSERT INTO feed_subscriptions(id, kind, title, config, interval_minutes, paused, created_at, next_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                params![id, kind, title, Json::Object(config).to_string(), interval(kind), input.paused.unwrap_or(false) as i64, now_ms()],
            )
            .map_err(e)
        })?;
        let saved = self.feed_subscription(&id)?.ok_or("The subscription was not saved")?;
        self.register_inbox_sender(&sender(&saved))?;
        Ok(saved)
    }

    fn delete_feed_subscription(&self, id: &str) -> Result<()> {
        tables(self, |db| {
            db.execute("DELETE FROM journal_feeds WHERE subscription_id = ?1", [id]).map_err(e)?;
            db.execute("DELETE FROM feed_subscriptions WHERE id = ?1", [id]).map_err(e)
        })?;
        self.remove_inbox_sender(id)
    }

    fn due_feed_subscriptions(&self, now: i64) -> Result<Vec<Subscription>> {
        Ok(self.feed_subscriptions()?.into_iter().filter(|s| !s.paused && s.next_at.is_none_or(|at| at <= now)).collect())
    }

    fn record_feed_check(&self, id: &str, check: &Check) -> Result<()> {
        let Some(current) = self.feed_subscription(id)? else { return Ok(()) };
        let now = now_ms();
        let interval = current.interval_minutes * 60_000;
        let failures = if check.ok { 0 } else { current.failures + 1 };
        let wait = if check.ok { interval } else { (interval.min(60 * 60_000) * (1 << failures.min(5))).min(24 * 60 * 60_000) };
        let next = now + wait.max(check.retry_after_ms.unwrap_or(0));
        tables(self, |db| {
            db.execute(
                "UPDATE feed_subscriptions SET checked_at = ?2, next_at = ?3, failures = ?4, last_error = ?5,
                   etag = coalesce(?6, etag), last_modified = coalesce(?7, last_modified), cursor = coalesce(?8, cursor) WHERE id = ?1",
                params![id, now, next, failures, check.error, check.etag, check.last_modified, check.cursor],
            )
            .map_err(e)
        })?;
        Ok(())
    }

    fn feed_check_now(&self, id: Option<&str>) -> Result<()> {
        tables(self, |db| {
            match id {
                Some(id) => db.execute("UPDATE feed_subscriptions SET next_at = 0 WHERE id = ?1", [id]),
                None => db.execute("UPDATE feed_subscriptions SET next_at = 0 WHERE paused = 0", []),
            }
            .map_err(e)
        })?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use key_store::inbox::ItemQuery;
    use serde_json::json;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        (dir, store)
    }

    fn subscribe(store: &Store, kind: &str, config: Json) -> Subscription {
        store.save_feed_subscription(&SubscriptionInput { kind: kind.into(), title: Some("T".into()), config: config.as_object().cloned(), ..Default::default() }).unwrap()
    }

    #[test]
    fn following_the_same_thing_twice_is_one_subscription_and_one_sender() {
        let (_dir, store) = store();
        let a = subscribe(&store, "rss", json!({ "url": "https://a.example/feed" }));
        assert_eq!(subscribe(&store, "rss", json!({ "url": "https://A.example/feed/" })).id, a.id, "the same feed is one subscription");
        let b = subscribe(&store, "openalex", json!({ "query": "x" }));
        let one = json!({ "title": "Graph neural networks for chemistry", "doi": "10.1/abc", "year": 2025 });
        store.deliver_to_inbox(&a.id, &[one.clone()]).unwrap();
        store.deliver_to_inbox(&b.id, &[one]).unwrap();
        assert_eq!(store.feed_subscriptions().unwrap().iter().map(|s| (s.unread, s.total)).collect::<Vec<_>>(), [(1, 1), (1, 1)]);
        // Renamed: the Inbox says the new name.
        store.save_feed_subscription(&SubscriptionInput { id: Some(b.id.clone()), title: Some("Chemistry alert".into()), ..Default::default() }).unwrap();
        let item = store.inbox_items(&ItemQuery::default()).unwrap().items.remove(0);
        assert!(item.subscriptions.contains(&"Chemistry alert".to_string()));
        // Unfollowed: what only it brought leaves the Inbox; what another brought stays.
        store.delete_feed_subscription(&a.id).unwrap();
        assert_eq!(store.inbox_items(&ItemQuery::default()).unwrap().total, 1);
        store.delete_feed_subscription(&b.id).unwrap();
        assert_eq!(store.inbox_items(&ItemQuery::default()).unwrap().total, 0);
        assert!(store.inbox_senders(PLUGIN).unwrap().is_empty());
    }

    /// Each follow says what it brought in the last 30 days and what of that was added to the library.
    #[test]
    fn follows_report_what_arrived_and_was_kept_in_30_days() {
        let (_dir, store) = store();
        let a = subscribe(&store, "rss", json!({ "url": "https://a.example/feed" }));
        let b = subscribe(&store, "openalex", json!({ "query": "x" }));
        let one = json!({ "title": "Graph neural networks for chemistry", "doi": "10.1/abc" });
        let ids = store.deliver_to_inbox(&a.id, &[one.clone(), json!({ "title": "Another work on graphs", "doi": "10.1/def" })]).unwrap();
        store.deliver_to_inbox(&b.id, &[one]).unwrap();
        store.inbox_item_added(&ids[0], "source-1").unwrap();
        let recent = store.feed_subscription(&a.id).unwrap().unwrap().recent;
        assert_eq!((recent.arrived, recent.kept, recent.bins.len(), recent.bins[9].arrived, recent.bins[9].kept), (2, 1, 10, 2, 1));
        let all = store.feed_subscriptions().unwrap();
        assert_eq!((all[1].recent.arrived, all[1].recent.kept), (1, 1));
        let json = serde_json::to_value(&all[0]).unwrap();
        assert_eq!((json["recent"]["arrived"].as_i64(), json["recent"]["bins"].as_array().map(Vec::len)), (Some(2), Some(10)));
    }

    /// Unfollowing keeps what the user saved, also when they dismissed it afterwards, and
    /// never touches works saved from elsewhere that no feed brought.
    #[test]
    fn unfollowing_keeps_items_saved_then_dismissed() {
        let (_dir, store) = store();
        let a = subscribe(&store, "rss", json!({ "url": "https://a.example/feed" }));
        let works: Vec<Json> = (0..3).map(|i| json!({ "title": format!("Work number {i} with a title"), "landingUrl": format!("https://a.example/{i}") })).collect();
        let ids = store.deliver_to_inbox(&a.id, &works).unwrap();
        // Saved, then dismissed.
        store.set_inbox_items(&ids[..1], None, Some(true), None).unwrap();
        store.set_inbox_items(&ids[..1], None, None, Some(true)).unwrap();
        // Saved by the user from a web search, then dismissed: never brought by a feed.
        let mine = store.save_to_inbox(&json!({ "title": "Sparse attention for long documents", "doi": "10.5/sparse" }), &json!({ "kind": "web-search", "label": "sparse" })).unwrap();
        let mine = mine.item_id.unwrap();
        store.set_inbox_items(std::slice::from_ref(&mine), None, None, Some(true)).unwrap();
        store.delete_feed_subscription(&a.id).unwrap();
        let dismissed: Vec<String> = store.inbox_items(&ItemQuery { view: Some("dismissed".into()), ..Default::default() }).unwrap().items.into_iter().map(|i| i.id).collect();
        assert!(dismissed.contains(&ids[0]), "saved then dismissed survives the unfollow");
        assert!(dismissed.contains(&mine), "saved from elsewhere is not the feed's to remove");
        assert_eq!(store.inbox_items(&ItemQuery { view: Some("all".into()), ..Default::default() }).unwrap().total, 0, "the rest it alone brought went");
        // Undoing the dismissal brings it back saved.
        store.set_inbox_items(&ids[..1], None, None, Some(false)).unwrap();
        let back = store.inbox_items(&ItemQuery { view: Some("saved".into()), ..Default::default() }).unwrap();
        assert_eq!(back.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), [ids[0].as_str()]);
    }

    #[test]
    fn checks_back_off_after_failures() {
        let (_dir, store) = store();
        let s = subscribe(&store, "rss", json!({ "url": "https://a.example/feed" }));
        assert_eq!(store.due_feed_subscriptions(now_ms()).unwrap().len(), 1);
        store.record_feed_check(&s.id, &Check { ok: true, etag: Some("\"e1\"".into()), ..Default::default() }).unwrap();
        let ok = store.feed_subscription(&s.id).unwrap().unwrap();
        assert!(ok.next_at.unwrap() - ok.checked_at.unwrap() == 180 * 60_000);
        store.record_feed_check(&s.id, &Check { ok: false, error: Some("down".into()), ..Default::default() }).unwrap();
        store.record_feed_check(&s.id, &Check { ok: false, error: Some("down".into()), ..Default::default() }).unwrap();
        let failed = store.feed_subscription(&s.id).unwrap().unwrap();
        assert_eq!((failed.failures, failed.etag.as_deref(), failed.last_error.as_deref()), (2, Some("\"e1\""), Some("down")));
        assert_eq!(failed.next_at.unwrap() - failed.checked_at.unwrap(), 4 * 60 * 60_000);
        assert!(store.due_feed_subscriptions(now_ms()).unwrap().is_empty());
        store.feed_check_now(Some(&s.id)).unwrap();
        assert_eq!(store.due_feed_subscriptions(now_ms()).unwrap().len(), 1);
        store.save_feed_subscription(&SubscriptionInput { id: Some(s.id.clone()), paused: Some(true), ..Default::default() }).unwrap();
        assert!(store.due_feed_subscriptions(now_ms()).unwrap().is_empty());
        store.delete_feed_subscription(&s.id).unwrap();
        assert!(store.feed_subscriptions().unwrap().is_empty());
    }

    /// A workspace from before the split: its subscriptions, their fetch state and what they
    /// brought are all there after it opens, with each subscription the Inbox's sender.
    #[test]
    fn a_workspace_from_before_the_split_keeps_its_subscriptions() {
        let dir = tempfile::tempdir().unwrap();
        {
            let db = Connection::open(dir.path().join("key.db")).unwrap();
            db.execute_batch(
                "CREATE TABLE feed_subscriptions (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', interval_minutes INTEGER NOT NULL DEFAULT 360, paused INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, checked_at INTEGER, next_at INTEGER, failures INTEGER NOT NULL DEFAULT 0, last_error TEXT, etag TEXT, last_modified TEXT, cursor TEXT);
                 CREATE TABLE feed_items (id TEXT PRIMARY KEY, work TEXT NOT NULL, title TEXT NOT NULL, published TEXT, found_at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, saved INTEGER NOT NULL DEFAULT 0, dismissed_at INTEGER, source_id TEXT, origin TEXT);
                 CREATE TABLE feed_item_subscriptions (item_id TEXT NOT NULL, subscription_id TEXT NOT NULL, PRIMARY KEY (item_id, subscription_id));
                 CREATE TABLE feed_item_keys (key TEXT PRIMARY KEY, item_id TEXT, at INTEGER NOT NULL);
                 INSERT INTO feed_subscriptions(id, kind, title, config, created_at, checked_at, next_at, etag) VALUES ('s1', 'rss', 'Sleep blog', '{\"url\":\"https://sleep.example/feed\"}', 1, 2, 3, '\"e\"');
                 INSERT INTO feed_items(id, work, title, found_at) VALUES ('i1', '{\"title\":\"Sleep spindles and memory\"}', 'Sleep spindles and memory', 5);
                 INSERT INTO feed_item_subscriptions VALUES ('i1', 's1');",
            )
            .unwrap();
        }
        let store = Store::open(dir.path()).unwrap();
        let s = store.feed_subscription("s1").unwrap().unwrap();
        assert_eq!((s.title.as_str(), s.checked_at, s.next_at, s.etag.as_deref(), s.unread, s.total), ("Sleep blog", Some(2), Some(3), Some("\"e\""), 1, 1));
        assert_eq!(store.inbox_senders(PLUGIN).unwrap()[0].title, "Sleep blog");
    }
}
