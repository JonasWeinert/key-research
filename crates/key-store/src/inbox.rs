// The Inbox (the library's): works waiting to be looked at, that the user saved from anywhere
// (a web search, a clip, a source's references) or that something delivered (org.key.feeds'
// subscriptions and alerts), de-duplicated by every identifier a work carries (DOI, OpenAlex,
// arXiv, link, title and year). Each item is read or unread, may be saved for later or
// dismissed, and remembers the library source it became. A dismissed or purged item leaves its
// keys behind, so a feed that still lists it does not bring it back.
//
// Whatever delivers registers itself as a sender (its plugin, a kind and a title, so the Inbox
// can filter and say why an item came while that plugin is off) and delivers works through
// `deliver_to_inbox`: the library seam. What a sender is and when it fetches (feeds'
// subscriptions and their fetch state) is the sender's own (plugins/org.key.feeds).
use crate::matching::{LinkKey, MatchQuery, bare_arxiv, bare_doi, bare_openalex, link_key, title_key};
use crate::{Result, Store, e, new_id, now_ms};
use rusqlite::{Connection, OptionalExtension, params, params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};
use std::collections::HashMap;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS inbox_items (
  id TEXT PRIMARY KEY,
  work TEXT NOT NULL,
  title TEXT NOT NULL,
  published TEXT,
  found_at INTEGER NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  saved INTEGER NOT NULL DEFAULT 0,
  dismissed_at INTEGER,
  source_id TEXT
);
CREATE INDEX IF NOT EXISTS inbox_items_found ON inbox_items(found_at);
-- What delivers into the Inbox (a feed, an alert), as the Inbox shows it.
CREATE TABLE IF NOT EXISTS inbox_senders (
  id TEXT PRIMARY KEY,
  plugin TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS inbox_item_senders (
  item_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  PRIMARY KEY (item_id, sender_id)
);
CREATE INDEX IF NOT EXISTS inbox_item_senders_sender ON inbox_item_senders(sender_id);
-- Every key an item is known by; item_id NULL once it is purged (it stays seen).
CREATE TABLE IF NOT EXISTS inbox_item_keys (
  key TEXT PRIMARY KEY,
  item_id TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS inbox_item_keys_item ON inbox_item_keys(item_id);
-- What a delivered item cites, who wrote it and its topics (OpenAlex ids), for Fits your
-- library (inbox_fit.rs). JSON arrays.
CREATE TABLE IF NOT EXISTS inbox_item_signals (
  item_id TEXT PRIMARY KEY,
  refs TEXT,
  authors TEXT,
  topics TEXT
);
";

fn table_exists(db: &Connection, name: &str) -> Result<bool> {
    db.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1", [name], |_| Ok(())).optional().map(|r| r.is_some()).map_err(e)
}

/// Once: the Inbox's rows leave the tables they shared with feeds (`feed_items`,
/// `feed_item_keys`, `feed_item_subscriptions`) for the library's own, in one transaction, and
/// each subscription that delivered becomes a sender with its kind and title. The
/// subscriptions themselves (`feed_subscriptions`) stay where they are: feeds' own.
fn migrate_from_feeds(db: &Connection) -> Result<()> {
    if !table_exists(db, "feed_items")? || table_exists(db, "inbox_items")? {
        return Ok(());
    }
    let tx = db.unchecked_transaction().map_err(e)?;
    tx.execute_batch(
        "DROP INDEX IF EXISTS feed_items_found;
         DROP INDEX IF EXISTS feed_item_keys_item;
         DROP INDEX IF EXISTS feed_item_subscriptions_sub;
         ALTER TABLE feed_items RENAME TO inbox_items;",
    )
    .map_err(e)?;
    if table_exists(&tx, "feed_item_keys")? {
        tx.execute_batch("ALTER TABLE feed_item_keys RENAME TO inbox_item_keys").map_err(e)?;
    }
    if table_exists(&tx, "feed_item_subscriptions")? {
        tx.execute_batch("ALTER TABLE feed_item_subscriptions RENAME TO inbox_item_senders; ALTER TABLE inbox_item_senders RENAME COLUMN subscription_id TO sender_id;").map_err(e)?;
    }
    tx.execute_batch(SCHEMA).map_err(e)?;
    if table_exists(&tx, "feed_subscriptions")? {
        tx.execute("INSERT OR IGNORE INTO inbox_senders(id, plugin, kind, title) SELECT id, 'org.key.feeds', kind, title FROM feed_subscriptions", []).map_err(e)?;
    }
    tx.commit().map_err(e)
}

pub(crate) fn ensure_schema(db: &Connection) -> Result<()> {
    migrate_from_feeds(db)?;
    db.execute_batch(SCHEMA).map_err(e)?;
    // Works the user saved themselves remember where they were found.
    if db.prepare("SELECT origin FROM inbox_items LIMIT 0").is_err() {
        db.execute_batch("ALTER TABLE inbox_items ADD COLUMN origin TEXT").map_err(e)?;
    }
    Ok(())
}

/// Something that delivers into the Inbox: one of feeds' subscriptions, say. Its id is the
/// deliverer's own (unique across them); kind and title are what the Inbox filters and shows.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Sender {
    pub id: String,
    pub plugin: String,
    pub kind: String,
    pub title: String,
}

/// What a sender's deliveries amount to now.
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SenderCounts {
    /// Its items that are unread and not dismissed.
    pub unread: i64,
    pub total: i64,
    /// When it last brought something new.
    pub last_item_at: Option<i64>,
    /// What it brought in the last 30 days and what of that was kept (added to the library).
    pub recent: RecentRecord,
}

/// Days a sender's recent record covers, in bins of three days.
pub const RECENT_DAYS: i64 = 30;
const RECENT_BINS: usize = 10;

/// A sender's last 30 days: how many items arrived and how many were kept (added to the
/// library), overall and in ten three-day bins, oldest first.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecentRecord {
    pub arrived: i64,
    pub kept: i64,
    pub bins: Vec<RecentBin>,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecentBin {
    pub arrived: i64,
    pub kept: i64,
}

impl RecentRecord {
    fn empty() -> Self {
        RecentRecord { arrived: 0, kept: 0, bins: vec![RecentBin::default(); RECENT_BINS] }
    }

    fn count(&mut self, found_at: i64, kept: bool, since: i64) {
        let span = RECENT_DAYS * 86_400_000 / RECENT_BINS as i64;
        let bin = &mut self.bins[(((found_at - since).max(0)) / span).min(RECENT_BINS as i64 - 1) as usize];
        self.arrived += 1;
        bin.arrived += 1;
        if kept {
            self.kept += 1;
            bin.kept += 1;
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InboxItem {
    pub id: String,
    /// The work as web search describes it (title, authors, year, venue, abstract, doi, ids, landingUrl …).
    pub work: Json,
    pub published: Option<String>,
    pub found_at: i64,
    pub read: bool,
    pub saved: bool,
    pub dismissed: bool,
    /// The library source it was added as, or (when not added) the one it matches.
    pub source_id: Option<String>,
    pub added: bool,
    /// doi | openalex | arxiv | url | title, when the library has it.
    pub in_library: Option<String>,
    /// Titles of the subscriptions that brought it.
    pub subscriptions: Vec<String>,
    pub subscription_ids: Vec<String>,
    /// Saved by the user from somewhere (a web search, a source's references, a page):
    /// { kind, label, query?, sourceId?, url?, at }. None for what feeds brought.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origin: Option<Json>,
    /// How it fits the library (inbox_fit.rs); null when nothing does.
    pub fit: Option<crate::inbox_fit::Fit>,
}

/// What saving a work to the Inbox did.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InboxSave {
    /// inbox | library (the library has it, so nothing was stored)
    pub state: &'static str,
    pub item_id: Option<String>,
    pub source_id: Option<String>,
    /// It was in the Inbox already.
    pub existed: bool,
}

/// Where a work stands, for an "Add to Inbox" button.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InboxState {
    /// none | inbox | library
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
    pub saved: bool,
}

/// Something in the library worth following: a journal, person or topic and how many
/// sources it has there.
#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntity {
    pub id: String,
    pub name: String,
    pub openalex_id: Option<String>,
    /// An ISSN (journals), an ORCID (people) or the topic's level.
    pub detail: Option<String>,
    pub count: i64,
}

/// A work's fields worth keeping in an item (web hits carry ranking noise).
fn clean_work(work: &Json) -> Json {
    let mut out = Map::new();
    for key in ["title", "authors", "year", "venue", "abstract", "doi", "ids", "landingUrl", "pdfUrl", "type", "published", "openAccess", "oaStatus", "citedBy", "url", "isRetracted", "record"] {
        if let Some(v) = work.get(key).filter(|v| !v.is_null()) {
            out.insert(key.into(), v.clone());
        }
    }
    Json::Object(out)
}

/// `old` with the blanks filled from `work`.
fn merge_blanks(old: &str, work: &Json) -> String {
    let mut merged: Map<String, Json> = serde_json::from_str(old).unwrap_or_default();
    for (k, v) in work.as_object().into_iter().flatten() {
        let blank = merged.get(k).is_none_or(|old| old.is_null() || old.as_str() == Some("") || old.as_array().is_some_and(Vec::is_empty));
        if blank {
            merged.insert(k.clone(), v.clone());
        }
    }
    Json::Object(merged).to_string()
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemQuery {
    #[serde(default)]
    pub subscription_id: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    /// unread | all (default: not dismissed) | saved | dismissed
    #[serde(default)]
    pub view: Option<String>,
    #[serde(default)]
    pub offset: usize,
    #[serde(default)]
    pub limit: Option<usize>,
    /// Items read while the list was shown: they stay in the unread view until it is left.
    #[serde(default)]
    pub keep: Vec<String>,
    /// Only what the user saved themselves (not brought by a feed).
    #[serde(default)]
    pub saved_by_you: bool,
    /// newest (default) | best: what fits the library first (by fit score), then newest.
    #[serde(default)]
    pub sort: Option<String>,
}

/// The `subscriptionId` that lists what fits the library, from any sender.
pub const FITS: &str = "fits";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemPage {
    pub items: Vec<InboxItem>,
    pub total: usize,
    pub next_offset: Option<usize>,
    pub unread: i64,
    pub saved: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Retention {
    /// Unread items older than this are removed (0 keeps them).
    pub unread_days: i64,
    /// Read items, not saved or added.
    pub read_days: i64,
    pub dismissed_days: i64,
}
impl Default for Retention {
    fn default() -> Self {
        Self { unread_days: 90, read_days: 30, dismissed_days: 7 }
    }
}
const RETENTION_META: &str = "feeds.retention";
/// Purged items' keys are forgotten after a year.
const SEEN_DAYS: i64 = 365;

pub(crate) fn text(work: &Json, key: &str) -> Option<String> {
    work.get(key).and_then(Json::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

/// Every key a work is known by, most certain first.
pub fn work_keys(work: &Json) -> Vec<String> {
    let mut keys = Vec::new();
    let ids = work.get("ids").cloned().unwrap_or(Json::Null);
    if let Some(doi) = text(work, "doi").as_deref().and_then(bare_doi) {
        // arXiv's DataCite DOIs are the arXiv id too.
        if let Some(arxiv) = doi.strip_prefix("10.48550/arxiv.") {
            keys.push(format!("arxiv:{arxiv}"));
        }
        keys.push(format!("doi:{doi}"));
    }
    if let Some(id) = text(&ids, "openalex").as_deref().and_then(bare_openalex) {
        keys.push(format!("openalex:{id}"));
    }
    if let Some(id) = text(&ids, "arxiv").as_deref().and_then(bare_arxiv) {
        keys.push(format!("arxiv:{id}"));
    }
    for url in [text(work, "landingUrl"), text(work, "url")].into_iter().flatten() {
        match link_key(&url) {
            Some(LinkKey::Doi(d)) => keys.push(format!("doi:{d}")),
            Some(LinkKey::Arxiv(a)) => keys.push(format!("arxiv:{a}")),
            Some(LinkKey::Pmid(p)) => keys.push(format!("pmid:{p}")),
            Some(LinkKey::Url(u)) => keys.push(format!("url:{u}")),
            None => {}
        }
    }
    if let Some(title) = text(work, "title") {
        let t = title_key(&title);
        if t.len() >= 12 {
            let year = work.get("year").and_then(Json::as_i64).map(|y| y.to_string()).unwrap_or_default();
            keys.push(format!("title:{t}|{year}"));
        }
    }
    let mut seen = std::collections::HashSet::new();
    keys.retain(|k| seen.insert(k.clone()));
    keys
}

pub(crate) fn match_query(key: &str, work: &Json) -> MatchQuery {
    let ids = work.get("ids").cloned().unwrap_or(Json::Null);
    MatchQuery {
        key: key.into(),
        doi: text(work, "doi"),
        url: text(work, "landingUrl").or_else(|| text(work, "url")),
        arxiv: text(&ids, "arxiv"),
        openalex: text(&ids, "openalex"),
        pmid: text(&ids, "pmid"),
        title: text(work, "title"),
        year: work.get("year").and_then(Json::as_i64),
        first_author: work.get("authors").and_then(|a| a.get(0)).and_then(Json::as_str).map(String::from),
        ..Default::default()
    }
}


impl Store {
    pub(crate) fn inbox_db(&self) -> Result<crate::priority::Guard<'_, Connection>> {
        let db = self.db()?;
        ensure_schema(&db)?;
        Ok(db)
    }

    /// Registers (or renames) a sender: done by whatever delivers, when it starts following.
    pub fn register_inbox_sender(&self, sender: &Sender) -> Result<()> {
        let db = self.inbox_db()?;
        db.execute(
            "INSERT INTO inbox_senders(id, plugin, kind, title) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(id) DO UPDATE SET plugin = excluded.plugin, kind = excluded.kind, title = excluded.title",
            params![sender.id, sender.plugin, sender.kind, sender.title],
        )
        .map_err(e)?;
        Ok(())
    }

    /// A plugin's senders.
    pub fn inbox_senders(&self, plugin: &str) -> Result<Vec<Sender>> {
        let db = self.inbox_db()?;
        let mut statement = db.prepare("SELECT id, plugin, kind, title FROM inbox_senders WHERE plugin = ?1").map_err(e)?;
        let rows = statement.query_map([plugin], |r| Ok(Sender { id: r.get(0)?, plugin: r.get(1)?, kind: r.get(2)?, title: r.get(3)? })).map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)
    }

    /// A sender stops: it goes, with the items only it brought, but those saved (also when
    /// dismissed later), saved by the user from elsewhere, or added. Items it never brought are
    /// not touched.
    pub fn remove_inbox_sender(&self, id: &str) -> Result<()> {
        let db = self.inbox_db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        tx.execute_batch("CREATE TEMP TABLE IF NOT EXISTS inbox_stopping (item_id TEXT PRIMARY KEY); DELETE FROM inbox_stopping;").map_err(e)?;
        tx.execute("INSERT OR IGNORE INTO inbox_stopping(item_id) SELECT item_id FROM inbox_item_senders WHERE sender_id = ?1", [id]).map_err(e)?;
        tx.execute("DELETE FROM inbox_item_senders WHERE sender_id = ?1", [id]).map_err(e)?;
        tx.execute("DELETE FROM inbox_senders WHERE id = ?1", [id]).map_err(e)?;
        let orphan = "SELECT id FROM inbox_items WHERE id IN (SELECT item_id FROM inbox_stopping) AND saved = 0 AND origin IS NULL AND source_id IS NULL AND NOT EXISTS (SELECT 1 FROM inbox_item_senders x WHERE x.item_id = inbox_items.id)";
        tx.execute(&format!("DELETE FROM inbox_item_keys WHERE item_id IN ({orphan})"), []).map_err(e)?;
        tx.execute(&format!("DELETE FROM inbox_item_signals WHERE item_id IN ({orphan})"), []).map_err(e)?;
        tx.execute(&format!("DELETE FROM inbox_items WHERE id IN ({orphan})"), []).map_err(e)?;
        tx.execute("DELETE FROM inbox_stopping", []).map_err(e)?;
        tx.commit().map_err(e)
    }

    /// Each of a plugin's senders' unread and total items, and when it last brought one.
    pub fn inbox_sender_counts(&self, plugin: &str) -> Result<HashMap<String, SenderCounts>> {
        let db = self.inbox_db()?;
        let mut statement = db
            .prepare(
                "SELECT s.id,
                   (SELECT count(*) FROM inbox_item_senders x JOIN inbox_items i ON i.id = x.item_id WHERE x.sender_id = s.id AND i.read = 0 AND i.dismissed_at IS NULL),
                   (SELECT count(*) FROM inbox_item_senders x WHERE x.sender_id = s.id),
                   (SELECT max(i.found_at) FROM inbox_item_senders x JOIN inbox_items i ON i.id = x.item_id WHERE x.sender_id = s.id)
                 FROM inbox_senders s WHERE s.plugin = ?1",
            )
            .map_err(e)?;
        let rows = statement
            .query_map([plugin], |r| Ok((r.get::<_, String>(0)?, SenderCounts { unread: r.get(1)?, total: r.get(2)?, last_item_at: r.get(3)?, recent: RecentRecord::empty() })))
            .map_err(e)?;
        let mut counts: HashMap<String, SenderCounts> = rows.collect::<std::result::Result<_, _>>().map_err(e)?;
        // The last 30 days: arrived and kept (became a library source), in three-day bins.
        let since = now_ms() - RECENT_DAYS * 86_400_000;
        let mut statement = db
            .prepare(
                "SELECT x.sender_id, i.found_at, i.source_id IS NOT NULL
                 FROM inbox_item_senders x JOIN inbox_items i ON i.id = x.item_id JOIN inbox_senders s ON s.id = x.sender_id
                 WHERE s.plugin = ?1 AND i.found_at >= ?2",
            )
            .map_err(e)?;
        let rows = statement.query_map(params![plugin, since], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, bool>(2)?))).map_err(e)?;
        for row in rows {
            let (sender, found_at, kept) = row.map_err(e)?;
            if let Some(c) = counts.get_mut(&sender) {
                c.recent.count(found_at, kept, since);
            }
        }
        Ok(counts)
    }

    /// The library seam for whatever delivers: stores the works a sender found; those already
    /// known (by any key) are linked to it and filled in, not repeated. Answers the new items' ids.
    pub fn deliver_to_inbox(&self, sender_id: &str, works: &[Json]) -> Result<Vec<String>> {
        let db = self.inbox_db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let now = now_ms();
        let mut added = Vec::new();
        for work in works.iter().take(500) {
            let (work, signals) = crate::inbox_fit::take_signals(work);
            let work = &work;
            let Some(title) = text(work, "title") else { continue };
            let keys = work_keys(work);
            if keys.is_empty() {
                continue;
            }
            let mut known: Option<Option<String>> = None;
            for key in &keys {
                if let Some(item) = tx.query_row("SELECT item_id FROM inbox_item_keys WHERE key = ?1", [key], |r| r.get::<_, Option<String>>(0)).optional().map_err(e)? {
                    known = Some(item);
                    if known.as_ref().is_some_and(Option::is_some) {
                        break;
                    }
                }
            }
            let item_id = match known {
                // Seen before and purged (or dismissed long ago): not brought back.
                Some(None) => continue,
                Some(Some(id)) => {
                    // A second source of the same work may know more (a DOI, an abstract).
                    let old: String = tx.query_row("SELECT work FROM inbox_items WHERE id = ?1", [&id], |r| r.get(0)).map_err(e)?;
                    tx.execute("UPDATE inbox_items SET work = ?2 WHERE id = ?1", params![id, merge_blanks(&old, work)]).map_err(e)?;
                    id
                }
                None => {
                    let id = new_id();
                    tx.execute(
                        "INSERT INTO inbox_items(id, work, title, published, found_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                        params![id, work.to_string(), title, text(work, "published"), now],
                    )
                    .map_err(e)?;
                    added.push(id.clone());
                    id
                }
            };
            for key in &keys {
                tx.execute("INSERT INTO inbox_item_keys(key, item_id, at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET item_id = coalesce(item_id, excluded.item_id)", params![key, item_id, now]).map_err(e)?;
            }
            tx.execute("INSERT OR IGNORE INTO inbox_item_senders(item_id, sender_id) VALUES (?1, ?2)", params![item_id, sender_id]).map_err(e)?;
            if let Some(signals) = &signals {
                crate::inbox_fit::store_signals(&tx, &item_id, signals)?;
            }
        }
        tx.commit().map_err(e)?;
        Ok(added)
    }

    fn item_conditions(query: &ItemQuery) -> (String, Vec<Value>) {
        let mut conditions = vec![match query.view.as_deref() {
            Some("unread") => "i.read = 0 AND i.dismissed_at IS NULL",
            Some("saved") => "i.saved = 1 AND i.dismissed_at IS NULL",
            Some("dismissed") => "i.dismissed_at IS NOT NULL",
            _ => "i.dismissed_at IS NULL",
        }
        .to_string()];
        let mut values = Vec::new();
        let keep: Vec<&String> = query.keep.iter().take(500).collect();
        if query.view.as_deref() == Some("unread") && !keep.is_empty() {
            conditions[0] = format!("(i.read = 0 OR i.id IN ({})) AND i.dismissed_at IS NULL", vec!["?"; keep.len()].join(","));
            values.extend(keep.into_iter().map(|id| Value::Text(id.clone())));
        }
        if let Some(id) = query.subscription_id.as_ref().filter(|id| id.as_str() != FITS) {
            conditions.push("EXISTS (SELECT 1 FROM inbox_item_senders x WHERE x.item_id = i.id AND x.sender_id = ?)".into());
            values.push(Value::Text(id.clone()));
        }
        if query.saved_by_you {
            conditions.push("i.origin IS NOT NULL".into());
        }
        if let Some(kind) = &query.kind {
            conditions.push("EXISTS (SELECT 1 FROM inbox_item_senders x JOIN inbox_senders s ON s.id = x.sender_id WHERE x.item_id = i.id AND s.kind = ?)".into());
            values.push(Value::Text(kind.clone()));
        }
        (format!("WHERE {}", conditions.join(" AND ")), values)
    }

    /// A page of items, newest first (or what fits the library first, `sort: "best"`), each
    /// with what the library knows of it and how it fits (`subscriptionId: "fits"`: only what fits).
    pub fn inbox_items(&self, query: &ItemQuery) -> Result<ItemPage> {
        let limit = query.limit.unwrap_or(100).clamp(1, 500);
        let fits_only = query.subscription_id.as_deref() == Some(FITS);
        let best = query.sort.as_deref() == Some("best");
        // Ranked or narrowed by fit: every matching item is scored, then paged here.
        let whole = fits_only || best;
        let (clause, values) = Self::item_conditions(query);
        let library = self.fit_library()?;
        let (mut items, mut total, unread, saved) = {
            let db = self.inbox_db()?;
            let total: i64 = db.query_row(&format!("SELECT count(*) FROM inbox_items i {clause}"), params_from_iter(values.iter()), |r| r.get(0)).map_err(e)?;
            let page = if whole { "LIMIT 5000".to_string() } else { format!("LIMIT {limit} OFFSET {}", query.offset) };
            let sql = format!(
                "SELECT i.id, i.work, i.published, i.found_at, i.read, i.saved, i.dismissed_at, i.source_id,
                   (SELECT group_concat(s.title, char(31)) FROM inbox_item_senders x JOIN inbox_senders s ON s.id = x.sender_id WHERE x.item_id = i.id),
                   (SELECT group_concat(x.sender_id, char(31)) FROM inbox_item_senders x WHERE x.item_id = i.id),
                   i.origin
                 FROM inbox_items i {clause}
                 ORDER BY coalesce(i.published, '') = '' , i.found_at DESC, i.published DESC, i.rowid DESC {page}"
            );
            let mut statement = db.prepare(&sql).map_err(e)?;
            let split = |v: Option<String>| v.map(|v| v.split('\u{1f}').map(String::from).collect::<Vec<_>>()).unwrap_or_default();
            let mut items = statement
                .query_map(params_from_iter(values.iter()), |r| {
                    let source_id: Option<String> = r.get(7)?;
                    Ok(InboxItem {
                        id: r.get(0)?,
                        work: serde_json::from_str(&r.get::<_, String>(1)?).unwrap_or(Json::Null),
                        published: r.get(2)?,
                        found_at: r.get(3)?,
                        read: r.get::<_, i64>(4)? != 0,
                        saved: r.get::<_, i64>(5)? != 0,
                        dismissed: r.get::<_, Option<i64>>(6)?.is_some(),
                        added: source_id.is_some(),
                        source_id,
                        in_library: None,
                        subscriptions: split(r.get(8)?),
                        subscription_ids: split(r.get(9)?),
                        origin: r.get::<_, Option<String>>(10)?.and_then(|o| serde_json::from_str(&o).ok()),
                        fit: None,
                    })
                })
                .map_err(e)?
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(e)?;
            let unread: i64 = db.query_row("SELECT count(*) FROM inbox_items WHERE read = 0 AND dismissed_at IS NULL", [], |r| r.get(0)).map_err(e)?;
            let saved: i64 = db.query_row("SELECT count(*) FROM inbox_items WHERE saved = 1 AND dismissed_at IS NULL", [], |r| r.get(0)).map_err(e)?;
            if !library.is_empty() {
                let ids: Vec<String> = items.iter().map(|i| i.id.clone()).collect();
                let signals = crate::inbox_fit::signals_for(&db, &ids)?;
                for item in items.iter_mut() {
                    item.fit = library.fit(&item.work, signals.get(&item.id));
                }
            }
            (items, total as usize, unread, saved)
        };
        if whole {
            if fits_only {
                items.retain(|i| i.fit.is_some());
            }
            if best {
                // Stable: equal scores (and no fit) stay newest first.
                items.sort_by(|a, b| {
                    let score = |i: &InboxItem| i.fit.as_ref().map_or(0.0, |f| f.score);
                    score(b).total_cmp(&score(a))
                });
            }
            if fits_only {
                total = items.len();
            }
            items = items.into_iter().skip(query.offset).take(limit).collect();
        }
        // "In library": the identifier matcher, certain matches only.
        let queries: Vec<MatchQuery> = items.iter().map(|i| match_query(&i.id, &i.work)).collect();
        for hit in self.match_identifiers(&queries)?.into_iter().filter(|h| h.certain) {
            if let Some(item) = items.iter_mut().find(|i| i.id == hit.key) {
                item.in_library = Some(hit.kind.to_string());
                item.source_id = item.source_id.take().or(Some(hit.source_id));
            }
        }
        for item in items.iter_mut().filter(|i| i.added && i.in_library.is_none()) {
            // Added, then trashed or merged: the source it became is gone.
            let live = self.source(&self.resolve_source_id(item.source_id.as_deref().unwrap_or(""))?)?.is_some_and(|s| s.trashed_at.is_none());
            if live {
                item.in_library = Some("added".into());
            }
        }
        let next = query.offset + items.len();
        Ok(ItemPage { next_offset: (next < total).then_some(next), items, total, unread, saved })
    }

    /// Marks items read or unread, saved or not, dismissed or back.
    pub fn set_inbox_items(&self, ids: &[String], read: Option<bool>, saved: Option<bool>, dismissed: Option<bool>) -> Result<usize> {
        if ids.is_empty() {
            return Ok(0);
        }
        let db = self.inbox_db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let now = now_ms();
        let mut changed = 0;
        for id in ids {
            if let Some(read) = read {
                changed += tx.execute("UPDATE inbox_items SET read = ?2 WHERE id = ?1 AND read <> ?2", params![id, read as i64]).map_err(e)?;
            }
            if let Some(saved) = saved {
                changed += tx.execute("UPDATE inbox_items SET saved = ?2 WHERE id = ?1 AND saved <> ?2", params![id, saved as i64]).map_err(e)?;
            }
            match dismissed {
                // Dismissing reads it too. A saved item stays marked saved (the views and counts
                // leave dismissed items out), so undoing the dismissal brings it back saved and
                // neither an unfollow nor the purge removes what the user saved.
                Some(true) => changed += tx.execute("UPDATE inbox_items SET dismissed_at = ?2, read = 1 WHERE id = ?1 AND dismissed_at IS NULL", params![id, now]).map_err(e)?,
                Some(false) => changed += tx.execute("UPDATE inbox_items SET dismissed_at = NULL WHERE id = ?1", [id]).map_err(e)?,
                None => {}
            }
        }
        tx.commit().map_err(e)?;
        Ok(changed)
    }

    /// An item added to the library: it is read, and remembers the source it became.
    pub fn inbox_item_added(&self, id: &str, source_id: &str) -> Result<()> {
        let db = self.inbox_db()?;
        db.execute("UPDATE inbox_items SET source_id = ?2, read = 1 WHERE id = ?1", params![id, source_id]).map_err(e)?;
        Ok(())
    }

    pub fn mark_inbox_read(&self, query: &ItemQuery) -> Result<usize> {
        let (clause, values) = Self::item_conditions(&ItemQuery { view: Some("unread".into()), ..query.clone() });
        let db = self.inbox_db()?;
        db.execute(&format!("UPDATE inbox_items SET read = 1 WHERE id IN (SELECT i.id FROM inbox_items i {clause})"), params_from_iter(values.iter())).map_err(e)
    }

    /// Unread items, and those found since `since` (the status bar's quiet count).
    pub fn inbox_counts(&self, since: Option<i64>) -> Result<Json> {
        let db = self.inbox_db()?;
        let unread: i64 = db.query_row("SELECT count(*) FROM inbox_items WHERE read = 0 AND dismissed_at IS NULL", [], |r| r.get(0)).map_err(e)?;
        let fresh: i64 = db
            .query_row("SELECT count(*) FROM inbox_items WHERE read = 0 AND dismissed_at IS NULL AND found_at > ?1", [since.unwrap_or(i64::MAX)], |r| r.get(0))
            .map_err(e)?;
        let subscriptions: i64 = db.query_row("SELECT count(*) FROM inbox_senders", [], |r| r.get(0)).map_err(e)?;
        let latest: Option<i64> = db.query_row("SELECT max(found_at) FROM inbox_items", [], |r| r.get(0)).map_err(e)?;
        Ok(json!({ "unread": unread, "fresh": fresh, "subscriptions": subscriptions, "latest": latest }))
    }

    pub fn inbox_retention(&self) -> Result<Retention> {
        Ok(self.meta(RETENTION_META)?.and_then(|v| serde_json::from_str(&v).ok()).unwrap_or_default())
    }

    pub fn set_inbox_retention(&self, retention: &Retention) -> Result<Retention> {
        let clean = Retention { unread_days: retention.unread_days.clamp(0, 3650), read_days: retention.read_days.clamp(0, 3650), dismissed_days: retention.dismissed_days.clamp(0, 3650) };
        self.set_meta(RETENTION_META, &serde_json::to_string(&clean).map_err(e)?)?;
        Ok(clean)
    }

    /// Removes old items by the retention policy; saved items (dismissed or not), works the user
    /// saved from elsewhere and added items stay. Their keys stay seen, so the feed does not
    /// bring them back.
    pub fn purge_inbox_items(&self, now: i64) -> Result<usize> {
        let r = self.inbox_retention()?;
        let day = 86_400_000i64;
        let db = self.inbox_db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let mut doomed = Vec::new();
        let mut take = |sql: &str, days: i64| -> Result<()> {
            if days <= 0 {
                return Ok(());
            }
            let mut statement = tx.prepare(sql).map_err(e)?;
            let rows = statement.query_map([now - days * day], |r| r.get::<_, String>(0)).map_err(e)?;
            for row in rows {
                doomed.push(row.map_err(e)?);
            }
            Ok(())
        };
        take("SELECT id FROM inbox_items WHERE dismissed_at IS NOT NULL AND saved = 0 AND dismissed_at < ?1", r.dismissed_days)?;
        take("SELECT id FROM inbox_items WHERE dismissed_at IS NULL AND saved = 0 AND source_id IS NULL AND read = 0 AND found_at < ?1", r.unread_days)?;
        take("SELECT id FROM inbox_items WHERE dismissed_at IS NULL AND saved = 0 AND source_id IS NULL AND read = 1 AND found_at < ?1", r.read_days)?;
        for id in &doomed {
            tx.execute("UPDATE inbox_item_keys SET item_id = NULL WHERE item_id = ?1", [id]).map_err(e)?;
            tx.execute("DELETE FROM inbox_item_senders WHERE item_id = ?1", [id]).map_err(e)?;
            tx.execute("DELETE FROM inbox_item_signals WHERE item_id = ?1", [id]).map_err(e)?;
            tx.execute("DELETE FROM inbox_items WHERE id = ?1", [id]).map_err(e)?;
        }
        tx.execute("DELETE FROM inbox_item_keys WHERE item_id IS NULL AND at < ?1", [now - SEEN_DAYS * day]).map_err(e)?;
        tx.commit().map_err(e)?;
        Ok(doomed.len())
    }

    /// OpenAlex work ids of the sources in a collection (or the whole library), most recently
    /// added first: what "new works citing these" asks about.
    pub fn openalex_ids_in(&self, collection_id: Option<&str>, source_id: Option<&str>, limit: usize) -> Result<Vec<String>> {
        let db = self.read()?;
        let (sql, values): (&str, Vec<Value>) = match (source_id, collection_id) {
            (Some(id), _) => ("SELECT openalex_id FROM sources s WHERE s.id = ?1 AND s.openalex_id IS NOT NULL", vec![Value::Text(id.into())]),
            (None, Some(c)) => (
                "SELECT s.openalex_id FROM sources s WHERE s.trashed_at IS NULL AND s.openalex_id IS NOT NULL AND s.id IN (SELECT sc.source_id FROM source_collections sc WHERE sc.collection_id IN (
                   WITH RECURSIVE tree(id) AS (SELECT ?1 UNION ALL SELECT c.id FROM collections c JOIN tree ON c.parent_id = tree.id) SELECT id FROM tree))
                 ORDER BY s.added_at DESC",
                vec![Value::Text(c.into())],
            ),
            (None, None) => ("SELECT s.openalex_id FROM sources s WHERE s.trashed_at IS NULL AND s.openalex_id IS NOT NULL ORDER BY s.added_at DESC", vec![]),
        };
        let mut statement = db.prepare(sql).map_err(e)?;
        let rows = statement.query_map(params_from_iter(values.iter()), |r| r.get::<_, String>(0)).map_err(e)?;
        let mut out = Vec::new();
        for row in rows {
            if let Some(id) = bare_openalex(&row.map_err(e)?) {
                if !out.contains(&id) {
                    out.push(id);
                }
            }
            if out.len() >= limit {
                break;
            }
        }
        Ok(out)
    }
}

/// The certain library match for each work, by position.
fn library_hits(store: &Store, works: &[Json]) -> Result<Vec<Option<String>>> {
    let queries: Vec<MatchQuery> = works.iter().enumerate().map(|(i, w)| match_query(&i.to_string(), w)).collect();
    let mut out = vec![None; works.len()];
    for hit in store.match_identifiers(&queries)?.into_iter().filter(|h| h.certain) {
        if let Ok(i) = hit.key.parse::<usize>() {
            if out.get(i).is_some_and(Option::is_none) {
                out[i] = Some(hit.source_id);
            }
        }
    }
    Ok(out)
}

/// The live item a work is already known as, by any of its keys.
fn known_item(db: &Connection, keys: &[String]) -> Result<Option<String>> {
    for key in keys {
        let item = db
            .query_row("SELECT k.item_id FROM inbox_item_keys k JOIN inbox_items i ON i.id = k.item_id WHERE k.key = ?1", [key], |r| r.get::<_, String>(0))
            .optional()
            .map_err(e)?;
        if item.is_some() {
            return Ok(item);
        }
    }
    Ok(None)
}

pub(crate) fn creator_of(name: &str) -> crate::Creator {
    let name = name.trim();
    if let Some((family, given)) = name.split_once(',') {
        return crate::Creator { family: Some(family.trim().into()), given: Some(given.trim().into()), literal: None, role: "author".into(), person_id: None };
    }
    let parts: Vec<&str> = name.split_whitespace().collect();
    match parts.split_last() {
        Some((family, given)) if !given.is_empty() => crate::Creator { family: Some((*family).into()), given: Some(given.join(" ")), literal: None, role: "author".into(), person_id: None },
        _ => crate::Creator { family: None, given: None, literal: Some(name.into()), role: "author".into(), person_id: None },
    }
}

impl Store {
    /// "Add to Inbox": keeps a work not in the library as an item the user saved, with where
    /// it was found. One the library has is not stored; one the Inbox has is saved, not
    /// repeated (and comes back if it was dismissed). Saved items are read: not news.
    pub fn save_to_inbox(&self, work: &Json, origin: &Json) -> Result<InboxSave> {
        let work = clean_work(work);
        let title = text(&work, "title").ok_or("This work has no title")?;
        if let Some(Some(source_id)) = library_hits(self, std::slice::from_ref(&work))?.into_iter().next() {
            return Ok(InboxSave { state: "library", item_id: None, source_id: Some(source_id), existed: true });
        }
        let keys = work_keys(&work);
        if keys.is_empty() {
            return Err("This work has no title or identifier to keep it by".into());
        }
        let mut origin = origin.as_object().cloned().unwrap_or_default();
        origin.retain(|_, v| !v.is_null());
        origin.insert("at".into(), json!(now_ms()));
        let origin = Json::Object(origin).to_string();
        let db = self.inbox_db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let now = now_ms();
        let (id, existed) = match known_item(&tx, &keys)? {
            Some(id) => {
                let (old, saved, dismissed): (String, i64, Option<i64>) =
                    tx.query_row("SELECT work, saved, dismissed_at FROM inbox_items WHERE id = ?1", [&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(e)?;
                tx.execute(
                    "UPDATE inbox_items SET work = ?2, saved = 1, read = 1, dismissed_at = NULL, origin = coalesce(origin, ?3) WHERE id = ?1",
                    params![id, merge_blanks(&old, &work), origin],
                )
                .map_err(e)?;
                (id, saved == 1 && dismissed.is_none())
            }
            None => {
                let id = new_id();
                tx.execute(
                    "INSERT INTO inbox_items(id, work, title, published, found_at, read, saved, origin) VALUES (?1, ?2, ?3, ?4, ?5, 1, 1, ?6)",
                    params![id, work.to_string(), title, text(&work, "published"), now, origin],
                )
                .map_err(e)?;
                (id, false)
            }
        };
        for key in &keys {
            tx.execute("INSERT INTO inbox_item_keys(key, item_id, at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET item_id = coalesce(item_id, excluded.item_id)", params![key, id, now]).map_err(e)?;
        }
        tx.commit().map_err(e)?;
        Ok(InboxSave { state: "inbox", item_id: Some(id), source_id: None, existed })
    }

    /// Where each work stands: in the library, in the Inbox (not dismissed), or neither.
    pub fn inbox_states(&self, works: &[Json]) -> Result<Vec<InboxState>> {
        let works: Vec<Json> = works.iter().take(500).map(clean_work).collect();
        let library = library_hits(self, &works)?;
        let db = self.inbox_db()?;
        let mut out = Vec::with_capacity(works.len());
        for (work, source_id) in works.iter().zip(library) {
            if source_id.is_some() {
                out.push(InboxState { state: "library", item_id: None, source_id, saved: false });
                continue;
            }
            let item = known_item(&db, &work_keys(work))?;
            let live = match &item {
                Some(id) => db.query_row("SELECT saved FROM inbox_items WHERE id = ?1 AND dismissed_at IS NULL", [id], |r| r.get::<_, i64>(0)).optional().map_err(e)?,
                None => None,
            };
            out.push(match live {
                Some(saved) => InboxState { state: "inbox", item_id: item, source_id: None, saved: saved == 1 },
                None => InboxState { state: "none", item_id: None, source_id: None, saved: false },
            });
        }
        Ok(out)
    }

    /// The journals, people and topics the library has most sources of: what to follow first.
    pub fn followable_in_library(&self, limit: usize) -> Result<Json> {
        let db = self.read()?;
        let run = |sql: &str| -> Result<Vec<LibraryEntity>> {
            let mut statement = db.prepare(sql).map_err(e)?;
            let rows = statement
                .query_map([limit as i64], |r| Ok(LibraryEntity { id: r.get(0)?, name: r.get(1)?, openalex_id: r.get(2)?, detail: r.get(3)?, count: r.get(4)? }))
                .map_err(e)?;
            rows.collect::<std::result::Result<Vec<_>, _>>().map_err(e)
        };
        let journals = run(
            "SELECT v.id, v.name, v.openalex_id, v.issn_l, count(*) n FROM sources s JOIN venues v ON v.id = s.venue_id
             WHERE s.trashed_at IS NULL AND coalesce(v.type, 'journal') NOT IN ('repository', 'ebook platform') GROUP BY v.id HAVING n >= 2 ORDER BY n DESC, v.name LIMIT ?1",
        )?;
        let people = run(
            "SELECT p.id, p.name, p.openalex_id, p.orcid, count(DISTINCT sp.source_id) n FROM source_people sp JOIN people p ON p.id = sp.person_id JOIN sources s ON s.id = sp.source_id
             WHERE s.trashed_at IS NULL GROUP BY p.id HAVING n >= 2 ORDER BY n DESC, p.name LIMIT ?1",
        )?;
        let topics = run(
            "SELECT t.id, t.name, t.id, t.level, count(DISTINCT st.source_id) n FROM source_topics st JOIN topics t ON t.id = st.topic_id JOIN sources s ON s.id = st.source_id
             WHERE s.trashed_at IS NULL AND t.level IN ('topic', 'subfield') GROUP BY t.id HAVING n >= 2 ORDER BY n DESC, t.name LIMIT ?1",
        )?;
        Ok(json!({ "journals": journals, "people": people, "topics": topics }))
    }

    /// How many library sources each OpenAlex journal (S…) or author (A…) has.
    pub fn library_counts_for_openalex(&self, ids: &[String]) -> Result<Map<String, Json>> {
        let db = self.read()?;
        let mut out = Map::new();
        for id in ids.iter().take(50) {
            let short = id.trim().trim_end_matches('/').rsplit('/').next().unwrap_or("").to_uppercase();
            let sql = match short.chars().next() {
                Some('S') => "SELECT count(*) FROM sources s JOIN venues v ON v.id = s.venue_id WHERE s.trashed_at IS NULL AND upper(v.openalex_id) = ?1",
                Some('A') => "SELECT count(DISTINCT sp.source_id) FROM source_people sp JOIN people p ON p.id = sp.person_id JOIN sources s ON s.id = sp.source_id WHERE s.trashed_at IS NULL AND upper(p.openalex_id) = ?1",
                _ => continue,
            };
            let n: i64 = db.query_row(sql, [&short], |r| r.get(0)).map_err(e)?;
            if n > 0 {
                out.insert(short, json!(n));
            }
        }
        Ok(out)
    }

    /// Adds new items to the library on their own, into a collection (a subscription's
    /// "also add to …"). Answers how many sources were made.
    pub fn auto_add_inbox_items(&self, item_ids: &[String], collection_id: &str) -> Result<usize> {
        Ok(self.auto_add_inbox_sources(item_ids, Some(collection_id))?.iter().filter(|(_, created)| *created).count())
    }

    /// Adds Inbox items to the library (in a collection, when given), as a follow's automatic
    /// add: the source each item is, with whether it was made now (false: the library had it,
    /// and it was reconciled). Items already added or gone are skipped.
    pub fn auto_add_inbox_sources(&self, item_ids: &[String], collection_id: Option<&str>) -> Result<Vec<(String, bool)>> {
        let mut out = Vec::new();
        for id in item_ids.iter().take(100) {
            let work: Option<String> = self.inbox_db()?.query_row("SELECT work FROM inbox_items WHERE id = ?1 AND source_id IS NULL", [id], |r| r.get(0)).optional().map_err(e)?;
            let Some(work) = work.and_then(|w| serde_json::from_str::<Json>(&w).ok()) else { continue };
            let origin = json!({ "kind": "feed", "label": "a feed" });
            let candidate = crate::ingest::work_candidate(&work);
            let collections: Vec<String> = collection_id.map(String::from).into_iter().collect();
            if let Some(Some(existing)) = library_hits(self, std::slice::from_ref(&work))?.first() {
                self.reconcile(existing, &candidate, &origin, &[])?;
                out.push((existing.clone(), false));
                continue;
            }
            let source = self.create_from(&candidate, &origin, collections)?;
            self.inbox_item_added(id, &source.id)?;
            out.push((source.id, true));
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        (dir, store)
    }

    /// A sender, as feeds registers one of its subscriptions.
    fn sender(store: &Store, id: &str, kind: &str) -> String {
        store.register_inbox_sender(&Sender { id: id.into(), plugin: "org.key.feeds".into(), kind: kind.into(), title: format!("T {id}") }).unwrap();
        id.into()
    }

    #[test]
    fn keys_cover_every_identifier() {
        let keys = work_keys(&json!({ "title": "A long enough title here", "year": 2024, "doi": "https://doi.org/10.48550/arXiv.2401.00001", "landingUrl": "https://www.example.org/a?utm_source=x" }));
        assert_eq!(keys, ["arxiv:2401.00001", "doi:10.48550/arxiv.2401.00001", "url:example.org/a", "title:a long enough title here|2024"]);
    }

    #[test]
    fn items_are_deduplicated_across_senders_and_matched_with_the_library() {
        let (_dir, store) = store();
        let a = sender(&store, "a", "rss");
        let b = sender(&store, "b", "openalex");
        let one = json!({ "title": "Graph neural networks for chemistry", "doi": "10.1/abc", "year": 2025 });
        assert_eq!(store.deliver_to_inbox(&a, &[one.clone()]).unwrap().len(), 1);
        // The same work from OpenAlex, with its abstract, by DOI.
        let again = json!({ "title": "Graph Neural Networks for Chemistry", "doi": "https://doi.org/10.1/ABC", "abstract": "We…", "ids": { "openalex": "W1" } });
        assert_eq!(store.deliver_to_inbox(&b, &[again]).unwrap().len(), 0);
        let page = store.inbox_items(&ItemQuery::default()).unwrap();
        assert_eq!(page.items.len(), 1);
        assert_eq!(page.items[0].work["abstract"], "We…");
        assert_eq!(page.items[0].subscription_ids.len(), 2);
        assert_eq!(page.items[0].subscriptions, ["T a", "T b"]);
        assert_eq!(page.unread, 1);
        let counts = store.inbox_sender_counts("org.key.feeds").unwrap();
        assert_eq!((counts["a"].unread, counts["b"].unread, counts["b"].total), (1, 1, 1));
        assert_eq!(store.inbox_items(&ItemQuery { kind: Some("openalex".into()), ..Default::default() }).unwrap().total, 1);
        assert_eq!(store.inbox_items(&ItemQuery { kind: Some("venue".into()), ..Default::default() }).unwrap().total, 0);
        // The library has it: "In library".
        let mut fields = Map::new();
        fields.insert("title".into(), json!("Graph neural networks for chemistry"));
        fields.insert("doi".into(), json!("10.1/abc"));
        let source = store.insert_source(crate::SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap();
        let page = store.inbox_items(&ItemQuery::default()).unwrap();
        assert_eq!((page.items[0].in_library.as_deref(), page.items[0].source_id.as_deref()), (Some("doi"), Some(source.id.as_str())));
    }

    #[test]
    fn a_sender_that_stops_takes_only_what_it_alone_brought() {
        let (_dir, store) = store();
        let (a, b) = (sender(&store, "a", "rss"), sender(&store, "b", "rss"));
        let works: Vec<Json> = (0..3).map(|i| json!({ "title": format!("Work number {i} with a title"), "landingUrl": format!("https://a.example/{i}") })).collect();
        let ids = store.deliver_to_inbox(&a, &works).unwrap();
        store.deliver_to_inbox(&b, &works[..1]).unwrap();
        store.set_inbox_items(&ids[1..2], None, Some(true), None).unwrap();
        store.remove_inbox_sender(&a).unwrap();
        let left: Vec<String> = store.inbox_items(&ItemQuery::default()).unwrap().items.into_iter().map(|i| i.id).collect();
        assert_eq!(left.len(), 2, "the one b brought too and the saved one stay");
        assert!(left.contains(&ids[0]) && left.contains(&ids[1]));
        assert_eq!(store.inbox_senders("org.key.feeds").unwrap().len(), 1);
    }

    #[test]
    fn triage_states_views_and_retention() {
        let (_dir, store) = store();
        let s = sender(&store, "s", "rss");
        let works: Vec<Json> = (0..3).map(|i| json!({ "title": format!("Work number {i} with a title"), "landingUrl": format!("https://a.example/{i}") })).collect();
        assert_eq!(store.deliver_to_inbox(&s, &works).unwrap().len(), 3);
        let ids: Vec<String> = store.inbox_items(&ItemQuery::default()).unwrap().items.iter().map(|i| i.id.clone()).collect();
        store.set_inbox_items(&ids[..1], None, None, Some(true)).unwrap();
        store.set_inbox_items(&ids[1..2], None, Some(true), None).unwrap();
        let view = |v: &str| store.inbox_items(&ItemQuery { view: Some(v.into()), ..Default::default() }).unwrap().total;
        assert_eq!((view("all"), view("unread"), view("saved"), view("dismissed")), (2, 2, 1, 1));
        store.mark_inbox_read(&ItemQuery::default()).unwrap();
        assert_eq!(view("unread"), 0);
        let kept = store.inbox_items(&ItemQuery { view: Some("unread".into()), keep: vec![ids[2].clone()], ..Default::default() }).unwrap();
        assert_eq!(kept.total, 1, "read while shown: still listed");
        // A dismissed item is not brought back by the feed that still lists it, even purged.
        store.set_inbox_retention(&Retention { unread_days: 1, read_days: 1, dismissed_days: 1 }).unwrap();
        let later = now_ms() + 2 * 86_400_000;
        assert_eq!(store.purge_inbox_items(later).unwrap(), 2, "the dismissed one and the read one; the saved one stays");
        assert_eq!(store.deliver_to_inbox(&s, &works).unwrap().len(), 0);
        assert_eq!(view("all"), 1);
        // Saved, then dismissed: the purge leaves it.
        store.set_inbox_items(&ids[1..2], None, None, Some(true)).unwrap();
        assert_eq!(store.purge_inbox_items(later + 30 * 86_400_000).unwrap(), 0);
        assert_eq!(view("dismissed"), 1);
    }

    #[test]
    fn saved_works_are_kept_once_with_their_origin_and_are_not_news() {
        let (_dir, store) = store();
        let work = json!({ "title": "Sparse attention for long documents", "doi": "10.5/sparse", "year": 2024, "authors": ["Ada Lovelace"], "key": "doi:x", "foundBy": ["openalex"], "rank": 0 });
        let origin = json!({ "kind": "web-search", "label": "sparse attention", "query": "sparse attention", "sourceId": null });
        assert_eq!(store.inbox_states(std::slice::from_ref(&work)).unwrap()[0].state, "none");
        let saved = store.save_to_inbox(&work, &origin).unwrap();
        assert_eq!((saved.state, saved.existed), ("inbox", false));
        let again = store.save_to_inbox(&json!({ "title": "Sparse Attention for Long Documents", "doi": "https://doi.org/10.5/SPARSE" }), &json!({ "kind": "page" })).unwrap();
        assert_eq!((again.item_id.as_deref(), again.existed), (saved.item_id.as_deref(), true));
        let page = store.inbox_items(&ItemQuery { view: Some("saved".into()), ..Default::default() }).unwrap();
        assert_eq!(page.total, 1);
        let item = &page.items[0];
        assert_eq!((item.origin.as_ref().unwrap()["label"].as_str(), item.origin.as_ref().unwrap()["kind"].as_str()), (Some("sparse attention"), Some("web-search")));
        assert!(item.work.get("foundBy").is_none(), "ranking noise is not kept");
        assert_eq!((page.unread, store.inbox_counts(None).unwrap()["unread"].as_i64()), (0, Some(0)), "saved by you is not unread news");
        assert_eq!(store.inbox_items(&ItemQuery { saved_by_you: true, ..Default::default() }).unwrap().total, 1);
        let state = &store.inbox_states(std::slice::from_ref(&work)).unwrap()[0];
        assert_eq!((state.state, state.saved), ("inbox", true));
        // Dismissed, then saved again: back.
        store.set_inbox_items(std::slice::from_ref(saved.item_id.as_ref().unwrap()), None, None, Some(true)).unwrap();
        assert_eq!(store.inbox_states(std::slice::from_ref(&work)).unwrap()[0].state, "none");
        assert!(!store.save_to_inbox(&work, &origin).unwrap().existed);
        // In the library: not stored.
        let mut fields = Map::new();
        fields.insert("title".into(), json!("Sparse attention for long documents"));
        fields.insert("doi".into(), json!("10.5/sparse"));
        let source = store.insert_source(crate::SourceInput { kind: "reference".into(), fields, ..Default::default() }).unwrap();
        let out = store.save_to_inbox(&work, &origin).unwrap();
        assert_eq!((out.state, out.source_id.as_deref()), ("library", Some(source.id.as_str())));
        assert_eq!(store.inbox_states(&[work]).unwrap()[0].state, "library");
    }

    #[test]
    fn new_items_can_be_added_to_a_collection_on_their_own() {
        let (_dir, store) = store();
        let s = sender(&store, "s", "venue");
        let collection = store.create_collection("Auto", None, None).unwrap();
        let ids = store.deliver_to_inbox(&s, &[json!({ "title": "An automatically added article", "doi": "10.9/auto", "authors": ["Grace Hopper"], "venue": "J" })]).unwrap();
        assert_eq!(store.auto_add_inbox_items(&ids, &collection.id).unwrap(), 1);
        let item = store.inbox_items(&ItemQuery::default()).unwrap().items.remove(0);
        assert!(item.added && item.read);
        let source = store.source(item.source_id.as_deref().unwrap()).unwrap().unwrap();
        assert!(source.collections.contains(&collection.id));
        assert_eq!(source.creators[0].family.as_deref(), Some("Hopper"));
        assert_eq!(store.auto_add_inbox_items(&ids, &collection.id).unwrap(), 0, "only once");
        let picks = store.followable_in_library(5).unwrap();
        assert!(picks["journals"].as_array().unwrap().is_empty(), "one source is not enough to suggest");
    }

    #[test]
    fn items_say_how_they_fit_the_library_and_rank_by_it() {
        let (_dir, store) = store();
        let s = sender(&store, "s", "openalex");
        let mut fields = Map::new();
        fields.insert("title".into(), json!("Sleep and memory consolidation"));
        fields.insert("openalexId".into(), json!("W100"));
        let cited = store.insert_source(crate::SourceInput { kind: "reference".into(), fields, creators: vec![creator_of("Ada Lovelace")], ..Default::default() }).unwrap();
        let works = vec![
            json!({ "title": "Nothing in common with anything", "doi": "10.1/none" }),
            json!({ "title": "Spindles and recall in older adults", "doi": "10.1/cites", "signals": { "refs": ["https://openalex.org/W100", "https://openalex.org/W999"], "authorIds": [], "topics": [] } }),
            json!({ "title": "A work by a person the library has", "doi": "10.1/author", "authors": ["Lovelace, Ada"] }),
        ];
        store.deliver_to_inbox(&s, &works).unwrap();
        let page = store.inbox_items(&ItemQuery::default()).unwrap();
        let by_title = |t: &str| page.items.iter().find(|i| i.work["title"] == t).unwrap().clone();
        let citing = by_title("Spindles and recall in older adults");
        let fit = citing.fit.as_ref().unwrap();
        assert_eq!((fit.cites.len(), fit.cites[0].id.as_str(), fit.cites[0].title.as_str()), (1, cited.id.as_str(), "Sleep and memory consolidation"));
        assert!(citing.work.get("signals").is_none(), "signals are kept apart from the work");
        assert_eq!(by_title("A work by a person the library has").fit.unwrap().authors, ["Ada Lovelace"]);
        assert!(by_title("Nothing in common with anything").fit.is_none());
        let best = store.inbox_items(&ItemQuery { sort: Some("best".into()), ..Default::default() }).unwrap();
        assert_eq!((best.total, best.items[0].work["title"].as_str()), (3, Some("Spindles and recall in older adults")));
        assert!(best.items[2].fit.is_none());
        let fits = store.inbox_items(&ItemQuery { subscription_id: Some(FITS.into()), limit: Some(1), ..Default::default() }).unwrap();
        assert_eq!((fits.total, fits.items.len(), fits.next_offset), (2, 1, Some(1)));
        // The library side is kept between listings and read again once the library changes.
        assert!(std::sync::Arc::ptr_eq(&store.fit_library().unwrap(), &store.fit_library().unwrap()));
        store.set_inbox_items(&[citing.id.clone()], Some(true), None, None).unwrap();
        let kept = store.fit_library().unwrap();
        assert!(std::sync::Arc::ptr_eq(&kept, &store.fit_library().unwrap()), "an Inbox change keeps it");
        store.trash(&[cited.id.clone()], true).unwrap();
        assert!(!std::sync::Arc::ptr_eq(&kept, &store.fit_library().unwrap()));
        let after = store.inbox_items(&ItemQuery::default()).unwrap();
        assert!(after.items.iter().find(|i| i.id == citing.id).unwrap().fit.as_ref().is_none_or(|f| f.cites.is_empty()), "a trashed source is no longer cited");
    }

    /// A workspace from before the split: feeds' and the Inbox's rows shared tables. Opening it
    /// moves the Inbox's rows to the library's tables once, keeps every row and link, and leaves
    /// the subscriptions to feeds.
    #[test]
    fn a_workspace_from_before_the_split_keeps_every_item_and_link() {
        let dir = tempfile::tempdir().unwrap();
        {
            let db = Connection::open(dir.path().join("key.db")).unwrap();
            db.execute_batch(
                "CREATE TABLE feed_subscriptions (id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', interval_minutes INTEGER NOT NULL DEFAULT 360, paused INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, checked_at INTEGER, next_at INTEGER, failures INTEGER NOT NULL DEFAULT 0, last_error TEXT, etag TEXT, last_modified TEXT, cursor TEXT);
                 CREATE TABLE feed_items (id TEXT PRIMARY KEY, work TEXT NOT NULL, title TEXT NOT NULL, published TEXT, found_at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, saved INTEGER NOT NULL DEFAULT 0, dismissed_at INTEGER, source_id TEXT, origin TEXT);
                 CREATE INDEX feed_items_found ON feed_items(found_at);
                 CREATE TABLE feed_item_subscriptions (item_id TEXT NOT NULL, subscription_id TEXT NOT NULL, PRIMARY KEY (item_id, subscription_id));
                 CREATE INDEX feed_item_subscriptions_sub ON feed_item_subscriptions(subscription_id);
                 CREATE TABLE feed_item_keys (key TEXT PRIMARY KEY, item_id TEXT, at INTEGER NOT NULL);
                 CREATE INDEX feed_item_keys_item ON feed_item_keys(item_id);
                 INSERT INTO feed_subscriptions(id, kind, title, created_at) VALUES ('s1', 'venue', 'Journal of Sleep Research', 1);
                 INSERT INTO feed_items(id, work, title, found_at) VALUES ('i1', '{\"title\":\"Sleep spindles and memory\",\"doi\":\"10.1/s\"}', 'Sleep spindles and memory', 5);
                 INSERT INTO feed_items(id, work, title, found_at, read, saved, origin) VALUES ('i2', '{\"title\":\"Napping and learning\"}', 'Napping and learning', 6, 1, 1, '{\"kind\":\"web-search\"}');
                 INSERT INTO feed_item_subscriptions VALUES ('i1', 's1');
                 INSERT INTO feed_item_keys VALUES ('doi:10.1/s', 'i1', 5), ('title:gone|', NULL, 4);",
            )
            .unwrap();
        }
        let store = Store::open(dir.path()).unwrap();
        let page = store.inbox_items(&ItemQuery::default()).unwrap();
        assert_eq!(page.total, 2);
        let item = page.items.iter().find(|i| i.id == "i1").unwrap();
        assert_eq!((item.subscriptions.as_slice(), item.subscription_ids.as_slice()), (&["Journal of Sleep Research".to_string()][..], &["s1".to_string()][..]));
        assert_eq!(store.inbox_items(&ItemQuery { kind: Some("venue".into()), ..Default::default() }).unwrap().total, 1);
        assert_eq!(store.inbox_items(&ItemQuery { saved_by_you: true, ..Default::default() }).unwrap().items[0].id, "i2");
        assert_eq!(store.deliver_to_inbox("s1", &[json!({ "title": "Sleep spindles and memory", "doi": "10.1/s" })]).unwrap().len(), 0, "its keys came along");
        let db = store.read().unwrap();
        let tables: Vec<String> = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'feed%' ORDER BY name").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        assert_eq!(tables, ["feed_subscriptions"], "only feeds' own table keeps its name, untouched");
        let seen: i64 = db.query_row("SELECT count(*) FROM inbox_item_keys WHERE item_id IS NULL", [], |r| r.get(0)).unwrap();
        assert_eq!(seen, 1, "purged items stay seen");
        drop(db);
        // Opening it again changes nothing.
        drop(store);
        assert_eq!(Store::open(dir.path()).unwrap().inbox_items(&ItemQuery::default()).unwrap().total, 2);
    }
}
