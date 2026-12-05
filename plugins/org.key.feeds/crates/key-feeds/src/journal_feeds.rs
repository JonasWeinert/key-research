// Journal follows that check the journal's own RSS/Atom feed (a conditional GET, a 304 when
// nothing changed) instead of asking OpenAlex every time. Where a journal's feed is comes from,
// in order: (a) the list's per-ISSN override, (b) its publisher rules, matched on the OpenAlex
// source's publisher (host organisation and its lineage) or homepage, (c) Wikidata's "web feed
// URL" (P1019) for the journal's ISSN (P236). Nothing else: no page discovery. Every candidate is
// validated before it is used (its items' DOIs belong to the journal in OpenAlex, or, without
// DOIs, the feed names the journal's ISSN), and OpenAlex stays the fallback: after three feed
// failures in a row, or when a recheck no longer validates, the follow goes back to OpenAlex
// and looks again when the list changes.
//
// The list (`journal-feeds.json`, format 1) is a GitHub release asset, never bundled. It is
// fetched at most weekly by the poll job (and on demand, `feeds.journalFeeds.refresh`),
// conditionally, and only once something is followed; the last good copy is kept in feeds'
// own table. Tests point it at a mock with KEY_FEEDS_JOURNAL_LIST_URL (Wikidata with
// KEY_FEEDS_WIKIDATA_URL) and KEY_FEEDS_ALLOW_LOOPBACK=1.
//
// A feed's new items with DOIs are enriched with one batched OpenAlex works call (the fields
// "Fits your library", articles only and only-what-fits need); items without a DOI, or that
// OpenAlex does not know yet, are delivered as the feed has them.
use crate::subscriptions::{Check, Subscription, SubscriptionInput, Subscriptions, tables};
use crate::{EXTRA_FIELDS, Failure, Feeds, Inner, config_text, delivered_work, parse, short};
use key_plugin::arg;
use key_safe_http::CancellationToken;
use key_store::now_ms;
use key_store::rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use url::Url;

pub const LIST_URL: &str = "https://github.com/JonasWeinert/key-research/releases/download/journal-feeds/journal-feeds.json";
pub const WIKIDATA_URL: &str = "https://query.wikidata.org/sparql";
const DAY_MS: i64 = 86_400_000;
const WEEK_MS: i64 = 7 * DAY_MS;
/// A feed in use is validated again this often (on a check that brings it).
const REVALIDATE_MS: i64 = 30 * DAY_MS;
/// Feed failures in a row before the follow goes back to OpenAlex.
pub const MAX_FEED_FAILURES: i64 = 3;
const MAX_LIST_BYTES: usize = 4 * 1024 * 1024;
/// Candidates fetched to find one journal's feed.
const MAX_ATTEMPTS: usize = 6;
/// Follows looked up per poll.
const RESOLVE_PER_POLL: usize = 3;
/// DOIs per OpenAlex request (its limit for one filter).
const DOIS_PER_REQUEST: usize = 50;
const JSON_ACCEPT: &str = "application/json, application/octet-stream;q=0.9, */*;q=0.1";
const SPARQL_ACCEPT: &str = "application/sparql-results+json, application/json;q=0.9";
/// `journal_feeds.mode`: the person chose OpenAlex for this follow.
const MODE_OPENALEX: &str = "openalex";
/// How a rule's feed items name their journal.
const IDENTIFIES: &[&str] = &["doi", "pii", "issn", "title", "link"];

fn env_url(name: &str, default: &str) -> Result<Url, String> {
    let text = std::env::var(name).ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| default.to_string());
    Url::parse(text.trim()).map_err(|e| format!("{name}: {e}"))
}

// The list's format (version 1).

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct List {
    pub version: u32,
    pub updated: String,
    #[serde(default)]
    pub publishers: Vec<Rule>,
    /// Per-ISSN overrides: ISSN → feed.
    #[serde(default)]
    pub journals: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Rule {
    pub id: String,
    pub name: String,
    #[serde(rename = "match", default)]
    pub matches: Match,
    /// The feed's address with {issn}, {issn_nodash} and {code}.
    pub feed: String,
    /// print | electronic | any: the ISSN the template wants (OpenAlex does not tell them
    /// apart, so each of the journal's is tried).
    #[serde(default)]
    pub issn: Option<String>,
    #[serde(default)]
    pub code: Option<Code>,
    /// How the feed's items name their journal: doi (the default) | pii | issn | title | link.
    #[serde(default)]
    pub identifies: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Match {
    #[serde(default)]
    pub publisher: Vec<String>,
    #[serde(default)]
    pub homepage: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Code {
    pub from: String,
    pub pattern: String,
}

fn fill(template: &str, issn: &str, code: Option<&str>) -> String {
    template.replace("{issn_nodash}", &issn.replace('-', "")).replace("{issn}", issn).replace("{code}", code.unwrap_or(""))
}

fn web_address(text: &str) -> Option<Url> {
    Url::parse(text.trim()).ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some())
}

/// The list, if it is format 1 and every rule can be used.
pub fn validate_list(text: &str) -> Result<List, String> {
    if text.len() > MAX_LIST_BYTES {
        return Err("The journal feeds list is too large".into());
    }
    let list: List = serde_json::from_str(text).map_err(|e| format!("The journal feeds list is not valid: {e}"))?;
    if list.version != 1 {
        return Err(format!("The journal feeds list has format {} (Key reads 1)", list.version));
    }
    if list.updated.trim().is_empty() {
        return Err("The journal feeds list has no date".into());
    }
    let bad = |what: String| Err(format!("The journal feeds list is not valid: {what}"));
    let mut ids = HashSet::new();
    for rule in &list.publishers {
        if rule.id.trim().is_empty() || !ids.insert(rule.id.as_str()) {
            return bad(format!("rule id \"{}\" is empty or repeated", rule.id));
        }
        if rule.name.trim().is_empty() {
            return bad(format!("rule {} has no name", rule.id));
        }
        if rule.matches.publisher.iter().chain(&rule.matches.homepage).all(|m| m.trim().is_empty()) {
            return bad(format!("rule {} matches nothing", rule.id));
        }
        if rule.issn.as_deref().is_some_and(|i| !matches!(i, "print" | "electronic" | "any")) {
            return bad(format!("rule {} wants an unknown ISSN", rule.id));
        }
        if rule.identifies.as_deref().is_some_and(|i| !IDENTIFIES.contains(&i)) {
            return bad(format!("rule {} says its items are identified by an unknown kind", rule.id));
        }
        // A template may start with the code (an OJS journal's base address).
        let sample = if rule.feed.starts_with("{code}") { "https://journal.example/index.php/j" } else { "code" };
        let filled = fill(&rule.feed, "1234-5678", Some(sample));
        if filled.contains(['{', '}']) || web_address(&filled).is_none() {
            return bad(format!("rule {} has an unusable feed template", rule.id));
        }
        if rule.feed.contains("{code}") && rule.code.is_none() {
            return bad(format!("rule {} uses {{code}} without a code pattern", rule.id));
        }
        if let Some(code) = &rule.code {
            // A pattern Rust's regex cannot compile (lookaround) leaves the rule unusable, not
            // the list: its code is never derived, so it is skipped.
            let ok = code.from == "homepage" && !code.pattern.trim().is_empty() && regex::Regex::new(&code.pattern).map_or(true, |r| r.captures_len() >= 2);
            if !ok {
                return bad(format!("rule {} has an unusable code pattern", rule.id));
            }
        }
    }
    for (issn, feed) in &list.journals {
        if parse::issn_in(issn).as_deref() != Some(issn.trim().to_uppercase().as_str()) || web_address(feed).is_none() {
            return bad(format!("the override for {issn}"));
        }
    }
    Ok(list)
}

/// The list's last good copy and how fetching it went.
#[derive(Clone, Debug, Default)]
struct Stored {
    body: Option<String>,
    etag: Option<String>,
    last_modified: Option<String>,
    fetched_at: Option<i64>,
    checked_at: Option<i64>,
    error: Option<String>,
}

fn stored(store: &key_store::Store) -> Result<Stored, String> {
    tables(store, |db| {
        db.query_row("SELECT body, etag, last_modified, fetched_at, checked_at, error FROM journal_feed_list WHERE id = 1", [], |r| {
            Ok(Stored { body: r.get(0)?, etag: r.get(1)?, last_modified: r.get(2)?, fetched_at: r.get(3)?, checked_at: r.get(4)?, error: r.get(5)? })
        })
        .optional()
        .map_err(|e| e.to_string())
    })
    .map(Option::unwrap_or_default)
}

fn save_stored(store: &key_store::Store, s: &Stored) -> Result<(), String> {
    tables(store, |db| {
        db.execute(
            "INSERT INTO journal_feed_list(id, body, etag, last_modified, fetched_at, checked_at, error) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET body = excluded.body, etag = excluded.etag, last_modified = excluded.last_modified,
               fetched_at = excluded.fetched_at, checked_at = excluded.checked_at, error = excluded.error",
            params![s.body, s.etag, s.last_modified, s.fetched_at, s.checked_at, s.error],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
    })
}

/// A follow's journal ISSNs (its ISSN-L, then those the source record gave), as NNNN-NNNX.
fn issns_of(s: &Subscription) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let listed = s.config.get("issns").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str).map(String::from);
    for text in config_text(&s.config, "issn").into_iter().chain(listed) {
        if let Some(issn) = parse::issn_in(&text).filter(|i| !out.contains(i)) {
            out.push(issn);
        }
    }
    out
}

fn bare_doi(doi: &str) -> String {
    let d = doi.trim().to_lowercase();
    for prefix in ["https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "http://dx.doi.org/", "doi:"] {
        if let Some(rest) = d.strip_prefix(prefix) {
            return rest.to_string();
        }
    }
    d
}

/// A feed's item DOIs that can go into an OpenAlex filter.
fn item_dois(items: &[Json]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for doi in items.iter().filter_map(|w| w["doi"].as_str()).map(bare_doi) {
        if doi.starts_with("10.") && !doi.contains([',', '|']) && !out.contains(&doi) {
            out.push(doi);
        }
    }
    out
}

/// A found feed: its address, where it came from, and the rule's name.
type Candidate = (String, String, Option<String>);

impl Inner {
    fn journal_list(&self) -> Option<List> {
        stored(&self.store).ok()?.body.and_then(|b| validate_list(&b).ok())
    }

    fn journal_follows(&self) -> Vec<Subscription> {
        self.store.feed_subscriptions().map(|all| all.into_iter().filter(|s| s.kind == "venue").collect()).unwrap_or_default()
    }

    /// Fetches the list (conditionally when a good copy is kept). Answers whether it changed.
    pub(crate) fn refresh_journal_list(&self) -> Result<Json, String> {
        let mut st = stored(&self.store)?;
        let url = env_url("KEY_FEEDS_JOURNAL_LIST_URL", LIST_URL)?;
        let good = st.body.as_deref().and_then(|b| validate_list(b).ok());
        let (etag, modified) = if good.is_some() { (st.etag.clone(), st.last_modified.clone()) } else { (None, None) };
        let now = now_ms();
        st.checked_at = Some(now);
        let outcome: Result<bool, String> = match self.get_accepting(&url, JSON_ACCEPT, etag.as_deref(), modified.as_deref(), &CancellationToken::active()) {
            Err(failure) => Err(failure.message),
            Ok(r) if r.status == 304 => {
                st.fetched_at = Some(now);
                Ok(false)
            }
            Ok(r) => {
                let text = String::from_utf8_lossy(&r.body).into_owned();
                validate_list(&text).map(|list| {
                    let changed = good.as_ref() != Some(&list);
                    st.body = Some(text);
                    st.etag = r.header("etag").map(String::from);
                    st.last_modified = r.header("last-modified").map(String::from);
                    st.fetched_at = Some(now);
                    changed
                })
            }
        };
        st.error = outcome.as_ref().err().cloned();
        save_stored(&self.store, &st)?;
        let updated = outcome?;
        let list = self.journal_list();
        Ok(json!({
            "updated": updated,
            "version": list.as_ref().map(|l| l.updated.clone()),
            "rules": list.as_ref().map_or(0, |l| l.publishers.len()),
            "journals": list.as_ref().map_or(0, |l| l.journals.len()),
            "fetchedAt": st.fetched_at,
        }))
    }

    fn journal_list_status(&self) -> Result<Json, String> {
        let st = stored(&self.store)?;
        let list = st.body.as_deref().and_then(|b| validate_list(b).ok());
        Ok(json!({
            "version": list.as_ref().map(|l| l.updated.clone()),
            "rules": list.as_ref().map_or(0, |l| l.publishers.len()),
            "journals": list.as_ref().map_or(0, |l| l.journals.len()),
            "fetchedAt": st.fetched_at,
            "checkedAt": st.checked_at,
            "error": st.error,
            "url": env_url("KEY_FEEDS_JOURNAL_LIST_URL", LIST_URL).map(|u| u.to_string()).ok(),
            "following": self.journal_follows().iter().filter(|s| s.journal_feed.feed_url.is_some()).count(),
        }))
    }

    /// The poll job's part: the list at most weekly (a day after a failure), once a journal is
    /// followed; then a few journal follows not yet looked up with this list.
    pub(crate) fn journal_feeds_poll(&self) {
        let follows = self.journal_follows();
        if follows.is_empty() || self.paused() {
            return;
        }
        let st = stored(&self.store).unwrap_or_default();
        let now = now_ms();
        let wait = if st.error.is_some() { DAY_MS } else { WEEK_MS };
        if st.checked_at.is_none_or(|at| now - at >= wait) {
            let _ = self.refresh_journal_list();
        }
        self.resolve_pending(RESOLVE_PER_POLL);
    }

    /// Looks up the feed of journal follows still on OpenAlex that were not looked up with the
    /// list as it is now.
    fn resolve_pending(&self, limit: usize) {
        let version = self.journal_list().map(|l| l.updated).unwrap_or_else(|| "none".into());
        let pending = self.journal_follows().into_iter().filter(|s| {
            let jf = &s.journal_feed;
            // "<version>?": a feed whose items OpenAlex did not know yet; asked again after a day.
            let unsure = jf.list_version.as_deref() == Some(format!("{version}?").as_str());
            let tried = jf.list_version.as_deref() == Some(version.as_str()) || (unsure && jf.feed_checked_at.is_some_and(|at| now_ms() - at < DAY_MS));
            !s.paused && jf.feed_url.is_none() && jf.feed_mode.as_deref() != Some(MODE_OPENALEX) && !tried
        });
        for s in pending.take(limit) {
            if self.paused() {
                break;
            }
            let _ = self.resolve_journal_feed(&s);
        }
    }

    /// Finds and validates the journal's feed and stores the outcome (also when there is
    /// none, so it is not looked up again until the list changes). Errors (OpenAlex not
    /// answering) store nothing.
    pub(crate) fn resolve_journal_feed(&self, s: &Subscription) -> Result<Option<Candidate>, String> {
        let list = self.journal_list();
        let version = list.as_ref().map(|l| l.updated.clone()).unwrap_or_else(|| "none".into());
        let cancel = CancellationToken::active();
        let mut s = s.clone();
        // The source record, once: its publisher, homepage and every ISSN.
        if list.is_some() && !s.config.contains_key("publisher") {
            if let Some(id) = config_text(&s.config, "openalexId").map(|i| short(&i)).filter(|i| i.starts_with('S')) {
                let record = self
                    .web
                    .openalex_json(&format!("sources/{id}"), &[("select", "id,display_name,issn_l,issn,host_organization_name,host_organization_lineage_names,homepage_url")], &cancel)
                    .map_err(|e| e.message)?;
                let mut config = s.config.clone();
                config.insert("publisher".into(), json!(record["host_organization_name"].as_str().unwrap_or("")));
                let lineage: Vec<&str> = record["host_organization_lineage_names"].as_array().into_iter().flatten().filter_map(Json::as_str).collect();
                config.insert("publishers".into(), json!(lineage));
                if let Some(name) = record["display_name"].as_str() {
                    config.insert("sourceName".into(), json!(name));
                }
                if let Some(home) = record["homepage_url"].as_str().filter(|_| config_text(&config, "homepage").is_none()) {
                    config.insert("homepage".into(), json!(home));
                }
                let issns: Vec<&str> = record["issn"].as_array().into_iter().flatten().filter_map(Json::as_str).collect();
                config.insert("issns".into(), json!(issns));
                if config_text(&config, "issn").is_none() {
                    if let Some(l) = record["issn_l"].as_str() {
                        config.insert("issn".into(), json!(l));
                    }
                }
                s = self.store.save_feed_subscription(&SubscriptionInput { id: Some(s.id.clone()), config: Some(config), ..Default::default() })?;
            }
        }
        let issns = issns_of(&s);
        let mut candidates: Vec<Candidate> = Vec::new();
        if let Some(list) = &list {
            candidates.extend(list_candidates(list, &s.config, &issns));
        }
        let mut attempts = 0;
        let mut unsure = false;
        let mut found = self.first_valid(&s, &issns, list.as_ref(), &candidates, &mut attempts, &mut unsure, &cancel)?;
        // Wikidata only when the list has nothing that works: one request for every ISSN.
        if found.is_none() && !issns.is_empty() && attempts < MAX_ATTEMPTS {
            if let Ok(feeds) = self.wikidata_feeds(&issns, &cancel) {
                let tried: Vec<Candidate> = feeds.into_iter().filter(|u| !candidates.iter().any(|c| &c.0 == u)).take(3).map(|u| (u, "wikidata".to_string(), Some("Wikidata".to_string()))).collect();
                found = self.first_valid(&s, &issns, list.as_ref(), &tried, &mut attempts, &mut unsure, &cancel)?;
            }
        }
        let version = if found.is_none() && unsure { format!("{version}?") } else { version };
        self.set_journal_feed(&s.id, found.as_ref(), &version)?;
        Ok(found)
    }

    /// The first candidate that validates, in order (a rule that does not is passed over for
    /// the next). `unsure` says one could not be decided yet (items too new for OpenAlex).
    #[allow(clippy::too_many_arguments)]
    fn first_valid(&self, s: &Subscription, issns: &[String], list: Option<&List>, candidates: &[Candidate], attempts: &mut usize, unsure: &mut bool, cancel: &CancellationToken) -> Result<Option<Candidate>, String> {
        for candidate in candidates {
            if *attempts >= MAX_ATTEMPTS || cancel.is_cancelled() {
                break;
            }
            let Some(url) = web_address(&candidate.0) else { continue };
            *attempts += 1;
            let Ok(response) = self.get(&url, None, None, cancel) else { continue };
            let text = String::from_utf8_lossy(&response.body).into_owned();
            let Some(feed) = parse::feed(&text, Some(&url)) else { continue };
            match self.feed_belongs(s, issns, &text, &feed, identifies_of(list, &candidate.1), cancel)? {
                Some(true) => return Ok(Some(candidate.clone())),
                Some(false) => {}
                None => *unsure = true,
            }
        }
        Ok(None)
    }

    /// Whether a feed is the followed journal's (`None`: cannot tell yet). Its items' DOIs (for
    /// a `link` rule also those their links map to) are looked up in OpenAlex: at least three
    /// (all, when fewer are known) must be the journal's works. Without DOIs, or when OpenAlex
    /// knows none of them yet, the feed itself must say so: the rule's `identifies` first
    /// (Elsevier's PIIs, an ISSN, the channel title), then an ISSN or the title.
    fn feed_belongs(&self, s: &Subscription, issns: &[String], text: &str, feed: &parse::Feed, identifies: &str, cancel: &CancellationToken) -> Result<Option<bool>, String> {
        let mut dois = item_dois(&feed.items);
        if identifies == "link" {
            for doi in link_dois(&feed.items) {
                if !dois.contains(&doi) {
                    dois.push(doi);
                }
            }
        }
        dois.truncate(25);
        if !dois.is_empty() {
            let filter = format!("doi:{}", dois.join("|"));
            let body = self.web.openalex_json("works", &[("filter", &filter), ("select", "id,doi,primary_location"), ("per-page", "50")], cancel).map_err(|e| e.message)?;
            let source_id = config_text(&s.config, "openalexId").map(|i| short(&i));
            let results: Vec<&Json> = body["results"].as_array().into_iter().flatten().collect();
            let matched = results
                .iter()
                .filter(|w| {
                    let src = &w["primary_location"]["source"];
                    src["id"].as_str().is_some_and(|id| source_id.as_deref() == Some(short(id).as_str()))
                        || src["issn"].as_array().into_iter().flatten().filter_map(Json::as_str).chain(src["issn_l"].as_str()).any(|i| issns.iter().any(|x| x.eq_ignore_ascii_case(i)))
                })
                .count();
            if !results.is_empty() {
                return Ok(Some(matched >= 3 || matched == results.len()));
            }
        }
        let name = config_text(&s.config, "sourceName").unwrap_or_else(|| s.title.clone());
        let checks = [identifies, "pii", "issn", "title"];
        if let Some(verdict) = checks.iter().find_map(|how| feed_identifies(how, text, feed, issns, &name)) {
            return Ok(Some(verdict));
        }
        // DOIs OpenAlex does not know yet, and nothing else to go by: asked again later.
        Ok(if dois.is_empty() { Some(false) } else { None })
    }

    /// Wikidata's web feed URLs (P1019) of the journal with one of these ISSNs (P236).
    fn wikidata_feeds(&self, issns: &[String], cancel: &CancellationToken) -> Result<Vec<String>, String> {
        let values: Vec<String> = issns.iter().filter(|i| parse::issn_in(i).as_deref() == Some(i.as_str())).map(|i| format!("\"{i}\"")).collect();
        if values.is_empty() {
            return Ok(Vec::new());
        }
        let query = format!("SELECT DISTINCT ?feed WHERE {{ VALUES ?issn {{ {} }} ?journal wdt:P236 ?issn ; wdt:P1019 ?feed . }} LIMIT 5", values.join(" "));
        let mut url = env_url("KEY_FEEDS_WIKIDATA_URL", WIKIDATA_URL)?;
        url.query_pairs_mut().append_pair("format", "json").append_pair("query", &query);
        let response = self.get_accepting(&url, SPARQL_ACCEPT, None, None, cancel).map_err(|f| f.message)?;
        let body: Json = serde_json::from_slice(&response.body).map_err(|e| format!("Wikidata sent an unreadable answer: {e}"))?;
        Ok(body["results"]["bindings"].as_array().into_iter().flatten().filter_map(|b| b["feed"]["value"].as_str()).filter(|u| web_address(u).is_some()).map(String::from).collect())
    }

    /// Stores what was found (or that nothing was, with this list), and starts the feed's
    /// conditional state afresh.
    fn set_journal_feed(&self, id: &str, found: Option<&Candidate>, version: &str) -> Result<(), String> {
        let (url, source, name) = match found {
            Some((u, s, n)) => (Some(u.as_str()), Some(s.as_str()), n.as_deref()),
            None => (None, None, None),
        };
        tables(&self.store, |db| {
            db.execute(
                "INSERT INTO journal_feeds(subscription_id, feed_url, feed_source, source_name, checked_at, list_version, failures) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)
                 ON CONFLICT(subscription_id) DO UPDATE SET feed_url = excluded.feed_url, feed_source = excluded.feed_source, source_name = excluded.source_name,
                   checked_at = excluded.checked_at, list_version = excluded.list_version, failures = 0",
                params![id, url, source, name, now_ms(), version],
            )
            .map_err(|e| e.to_string())?;
            db.execute("UPDATE feed_subscriptions SET etag = NULL, last_modified = NULL WHERE id = ?1", [id]).map_err(|e| e.to_string())?;
            Ok(())
        })
    }

    fn set_journal_mode(&self, id: &str, mode: Option<&str>) -> Result<(), String> {
        tables(&self.store, |db| {
            db.execute(
                "INSERT INTO journal_feeds(subscription_id, mode) VALUES (?1, ?2) ON CONFLICT(subscription_id) DO UPDATE SET mode = excluded.mode",
                params![id, mode],
            )
            .map(|_| ())
            .map_err(|e| e.to_string())
        })
    }

    fn set_feed_failures(&self, id: &str, failures: i64) {
        let _ = tables(&self.store, |db| db.execute("UPDATE journal_feeds SET failures = ?2 WHERE subscription_id = ?1", params![id, failures]).map_err(|e| e.to_string()));
    }

    fn touch_feed(&self, id: &str) {
        let _ = tables(&self.store, |db| db.execute("UPDATE journal_feeds SET checked_at = ?2 WHERE subscription_id = ?1", params![id, now_ms()]).map_err(|e| e.to_string()));
    }

    /// Back to OpenAlex; looked up again when the list changes.
    fn drop_journal_feed(&self, s: &Subscription) {
        let version = s.journal_feed.list_version.clone().or_else(|| self.journal_list().map(|l| l.updated)).unwrap_or_else(|| "none".into());
        let _ = self.set_journal_feed(&s.id, None, &version);
    }

    /// A journal follow's check through its feed; `None` when it has none (or just went back
    /// to OpenAlex), so the caller asks OpenAlex.
    pub(crate) fn journal_feed_check(&self, s: &Subscription, cancel: &CancellationToken) -> Result<Option<(Vec<Json>, Check)>, Failure> {
        let jf = &s.journal_feed;
        if s.kind != "venue" || jf.feed_mode.as_deref() == Some(MODE_OPENALEX) {
            return Ok(None);
        }
        let Some(url) = jf.feed_url.as_deref() else { return Ok(None) };
        let Some(url) = web_address(url) else {
            self.drop_journal_feed(s);
            return Ok(None);
        };
        let failed = |failure: Failure| -> Result<Option<(Vec<Json>, Check)>, Failure> {
            if failure.message == "Cancelled" {
                return Err(failure);
            }
            if jf.failures + 1 >= MAX_FEED_FAILURES {
                self.drop_journal_feed(s);
                return Ok(None);
            }
            self.set_feed_failures(&s.id, jf.failures + 1);
            Err(failure)
        };
        let response = match self.get(&url, s.etag.as_deref(), s.last_modified.as_deref(), cancel) {
            Ok(r) => r,
            Err(failure) => return failed(failure),
        };
        let check = Check { ok: true, etag: response.header("etag").map(String::from), last_modified: response.header("last-modified").map(String::from), ..Default::default() };
        if response.status == 304 {
            if jf.failures > 0 {
                self.set_feed_failures(&s.id, 0);
            }
            return Ok(Some((Vec::new(), check)));
        }
        let text = String::from_utf8_lossy(&response.body).into_owned();
        let Some(feed) = parse::feed(&text, Some(&url)) else { return failed(Failure::from("The journal's feed no longer serves a feed".to_string())) };
        if jf.failures > 0 {
            self.set_feed_failures(&s.id, 0);
        }
        // Validated again now and then: a feed that no longer is the journal's goes.
        if jf.feed_checked_at.is_none_or(|at| now_ms() - at > REVALIDATE_MS) {
            let list = self.journal_list();
            let identifies = identifies_of(list.as_ref(), jf.feed_source.as_deref().unwrap_or(""));
            match self.feed_belongs(s, &issns_of(s), &text, &feed, identifies, cancel) {
                Ok(Some(false)) => {
                    self.drop_journal_feed(s);
                    return Ok(None);
                }
                Ok(Some(true)) => self.touch_feed(&s.id),
                Ok(None) | Err(_) => {}
            }
        }
        let items = self.enrich(s, feed.items, cancel)?;
        Ok(Some((items, check)))
    }

    /// New items with a DOI get OpenAlex's record (one request): the signals "Fits your
    /// library" compares and the type articles-only filters on. The rest stay as the feed has them.
    fn enrich(&self, s: &Subscription, items: Vec<Json>, cancel: &CancellationToken) -> Result<Vec<Json>, Failure> {
        let states = self.store.inbox_states(&items).unwrap_or_default();
        let fresh: Vec<Json> = items.iter().enumerate().filter(|(i, _)| states.get(*i).is_none_or(|st| st.state == "none")).map(|(_, w)| w.clone()).collect();
        let dois: Vec<String> = item_dois(&fresh).into_iter().take(DOIS_PER_REQUEST).collect();
        let mut by_doi: HashMap<String, Json> = HashMap::new();
        if !dois.is_empty() {
            let filter = format!("doi:{}", dois.join("|"));
            let select = format!("{},{EXTRA_FIELDS}", self.web.fields());
            let per_page = DOIS_PER_REQUEST.to_string();
            let body = self
                .web
                .openalex_json("works", &[("filter", &filter), ("select", &select), ("per-page", &per_page)], cancel)
                .map_err(|e| Failure { message: e.message, retry_after_ms: e.retry_after.map(|d| d.as_millis() as i64) })?;
            for raw in body["results"].as_array().into_iter().flatten() {
                if let Some(doi) = raw["doi"].as_str() {
                    by_doi.insert(bare_doi(doi), raw.clone());
                }
            }
        }
        let articles_only = s.config.get("articlesOnly").and_then(Json::as_bool) == Some(true);
        let mut out = Vec::with_capacity(items.len());
        for item in items {
            let Some(raw) = item["doi"].as_str().map(bare_doi).and_then(|d| by_doi.get(&d)) else {
                out.push(item);
                continue;
            };
            if articles_only && raw["type"].as_str().is_some_and(|t| t != "article") {
                continue;
            }
            let Some(parsed) = self.web.parse_work(raw) else {
                out.push(item);
                continue;
            };
            let mut work = delivered_work(raw, parsed);
            if work["abstract"].as_str().is_none_or(|a| a.trim().is_empty()) {
                if let Some(text) = item.get("abstract").filter(|a| a.is_string()) {
                    work["abstract"] = text.clone();
                }
            }
            out.push(work);
        }
        Ok(out)
    }
}

/// How the items of a feed from this source name their journal (doi unless its rule says).
fn identifies_of<'a>(list: Option<&'a List>, source: &str) -> &'a str {
    let rule = source.strip_prefix("publisher:").and_then(|id| list?.publishers.iter().find(|r| r.id == id));
    rule.and_then(|r| r.identifies.as_deref()).unwrap_or("doi")
}

/// An item's address and guid.
fn item_links(item: &Json) -> impl Iterator<Item = &str> {
    ["landingUrl", "url", "providerId"].into_iter().filter_map(move |k| item[k].as_str())
}

/// DOIs a JMIR article's address stands for: `https://<code>.jmir.org/<year>/<issue>/e12345`
/// is 10.2196/12345.
fn link_dois(items: &[Json]) -> Vec<String> {
    let Ok(pattern) = regex::Regex::new(r"(?i)^https?://[^/]*jmir\.org/.*/e(\d+)/?(?:[?#].*)?$") else { return Vec::new() };
    let mut out = Vec::new();
    for item in items {
        if let Some(doi) = item_links(item).find_map(|l| pattern.captures(l)).map(|c| format!("10.2196/{}", &c[1])) {
            if !out.contains(&doi) {
                out.push(doi);
            }
        }
    }
    out
}

/// A journal's name as compared with a feed's title: lower case, "&" as "and", words only.
fn title_key(text: &str) -> String {
    let words: String = text.to_lowercase().replace('&', " and ").chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect();
    let words: Vec<&str> = words.split_whitespace().collect();
    words.strip_prefix(&["the"]).unwrap_or(&words).join(" ")
}

/// What the feed itself says about its journal, one way (`None`: it does not say that way).
/// pii: Elsevier's links carry `/pii/S` + the print ISSN without its hyphen; at least three
/// (all, when fewer) must be one of the journal's. issn: the feed names one of its ISSNs. title:
/// the channel's title is, or contains, the journal's name.
pub fn feed_identifies(how: &str, text: &str, feed: &parse::Feed, issns: &[String], journal: &str) -> Option<bool> {
    match how {
        "pii" => {
            let pattern = regex::Regex::new(r"(?i)/pii/S?(\d{7}[\dX])").ok()?;
            let piis: Vec<String> = feed
                .items
                .iter()
                .filter_map(|item| item_links(item).find_map(|l| pattern.captures(l)).map(|c| format!("{}-{}", &c[1][..4], c[1][4..].to_uppercase())))
                .collect();
            if piis.is_empty() {
                return None;
            }
            let matched = piis.iter().filter(|p| issns.contains(p)).count();
            Some(matched >= 3 || matched == piis.len())
        }
        "issn" => {
            let named = parse::feed_issns(text);
            (!named.is_empty()).then(|| named.iter().any(|i| issns.contains(i)))
        }
        "title" => {
            let (title, journal) = (title_key(feed.title.as_deref()?), title_key(journal));
            (!title.is_empty() && journal.len() >= 4).then(|| title == journal || format!(" {title} ").contains(&format!(" {journal} ")))
        }
        _ => None,
    }
}

/// The list's candidates for a journal: its override, then each publisher rule that matches
/// (with each of the journal's ISSNs, at most two).
pub fn list_candidates(list: &List, config: &Map<String, Json>, issns: &[String]) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    for issn in issns {
        if let Some(feed) = list.journals.iter().find(|(k, _)| k.trim().eq_ignore_ascii_case(issn)).map(|(_, v)| v) {
            out.push((feed.clone(), "journal".into(), None));
        }
    }
    let mut publishers: Vec<String> = config_text(config, "publisher").into_iter().collect();
    publishers.extend(config.get("publishers").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str).map(String::from));
    let publishers: Vec<String> = publishers.iter().map(|p| p.trim().to_lowercase()).filter(|p| !p.is_empty()).collect();
    let homepage = config_text(config, "homepage");
    let home_lower = homepage.as_deref().map(str::to_lowercase);
    for rule in &list.publishers {
        let by_publisher = rule.matches.publisher.iter().any(|p| publishers.contains(&p.trim().to_lowercase()));
        let by_homepage = home_lower.as_deref().is_some_and(|h| rule.matches.homepage.iter().map(|m| m.trim().to_lowercase()).any(|m| !m.is_empty() && h.contains(&m)));
        if !by_publisher && !by_homepage {
            continue;
        }
        let code = match &rule.code {
            Some(code) => {
                let found = homepage
                    .as_deref()
                    .and_then(|h| regex::Regex::new(&code.pattern).ok()?.captures(h)?.get(1).map(|m| m.as_str().to_string()))
                    .filter(|c| !c.is_empty());
                match found {
                    Some(c) => Some(c),
                    None => continue,
                }
            }
            None => None,
        };
        let wants_issn = rule.feed.contains("{issn");
        if wants_issn && issns.is_empty() {
            continue;
        }
        let tries: Vec<&str> = if wants_issn { issns.iter().take(2).map(String::as_str).collect() } else { vec![""] };
        for issn in tries {
            let url = fill(&rule.feed, issn, code.as_deref());
            if !out.iter().any(|c| c.0 == url) {
                out.push((url, format!("publisher:{}", rule.id), Some(rule.name.clone())));
            }
        }
    }
    out
}

impl Feeds {
    /// After a journal is followed: its feed is looked up in the background (the follow does
    /// not wait; its first items came from OpenAlex).
    pub(crate) fn resolve_soon(&self, id: &str) {
        if self.inner.paused() {
            return;
        }
        let inner = self.inner.clone();
        let id = id.to_string();
        let _ = std::thread::Builder::new().name("key-feeds-journal".into()).spawn(move || {
            key_store::priority::set_thread_class(key_store::priority::Class::Background);
            if let Ok(Some(s)) = inner.store.feed_subscription(&id) {
                let _ = inner.resolve_journal_feed(&s);
            }
        });
    }
}

/// `feeds.journalFeeds.refresh`, `feeds.journalFeeds.status` and `feeds.journalFeed.use`.
pub(crate) fn dispatch(feeds: &Feeds, command: &str, args: &Json) -> Option<Result<Json, String>> {
    let inner = &feeds.inner;
    Some(match command {
        "feeds_journal_feeds_refresh" => (|| {
            if !inner.env.lock().unwrap_or_else(|e| e.into_inner()).online {
                return Err("Key is offline".to_string());
            }
            let out = inner.refresh_journal_list()?;
            if out["updated"] == true {
                // Journal follows still on OpenAlex look again with the new list.
                let inner = inner.clone();
                let _ = std::thread::Builder::new().name("key-feeds-journal".into()).spawn(move || {
                    key_store::priority::set_thread_class(key_store::priority::Class::Background);
                    inner.resolve_pending(usize::MAX);
                });
            }
            Ok(out)
        })(),
        "feeds_journal_feeds_status" => inner.journal_list_status(),
        // The ⋯ menu: "Use OpenAlex instead" (`use: "openalex"`) or "Look for the journal's
        // feed" (`use: "feed"`, looked up now, also when it was looked up before).
        "feeds_journal_feed_use" => (|| {
            let id: String = arg(args, "id")?;
            let choice: String = arg(args, "use")?;
            let s = inner.store.feed_subscription(&id)?.ok_or("That follow is gone")?;
            if s.kind != "venue" {
                return Err("Only a journal follow checks a journal's feed".into());
            }
            let found = match choice.as_str() {
                "openalex" => {
                    inner.set_journal_mode(&id, Some(MODE_OPENALEX))?;
                    let version = inner.journal_list().map(|l| l.updated).unwrap_or_else(|| "none".into());
                    inner.set_journal_feed(&id, None, &version)?;
                    None
                }
                "feed" => {
                    inner.set_journal_mode(&id, None)?;
                    if stored(&inner.store)?.body.is_none() && !inner.paused() {
                        let _ = inner.refresh_journal_list();
                    }
                    let s = inner.store.feed_subscription(&id)?.ok_or("That follow is gone")?;
                    inner.resolve_journal_feed(&s)?
                }
                other => return Err(format!("Unknown choice {other} (openalex or feed)")),
            };
            Ok(json!({ "subscription": inner.store.feed_subscription(&id)?, "found": found.is_some() }))
        })(),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list() -> List {
        validate_list(
            r#"{ "version": 1, "updated": "2026-12-01",
                 "publishers": [
                   { "id": "elsevier", "name": "Elsevier", "match": { "publisher": ["Elsevier BV"], "homepage": ["sciencedirect.com"] },
                     "feed": "https://rss.sciencedirect.com/publication/science/{issn_nodash}", "issn": "print" },
                   { "id": "wiley", "name": "Wiley", "match": { "homepage": ["onlinelibrary.wiley.com"] },
                     "feed": "https://onlinelibrary.wiley.com/feed/{code}/most-recent", "code": { "from": "homepage", "pattern": "journal/([0-9X]+)" } }
                 ],
                 "journals": { "1932-6203": "https://journals.plos.org/plosone/feed/atom" } }"#,
        )
        .unwrap()
    }

    #[test]
    fn the_list_is_validated() {
        assert_eq!(list().publishers.len(), 2);
        assert!(validate_list(r#"{ "version": 2, "updated": "x" }"#).unwrap_err().contains("format 2"));
        assert!(validate_list("not json").is_err());
        let unknown_placeholder = r#"{ "version": 1, "updated": "d", "publishers": [{ "id": "a", "name": "A", "match": { "publisher": ["A"] }, "feed": "https://a.example/{volume}" }] }"#;
        assert!(validate_list(unknown_placeholder).is_err());
        let code_without_pattern = r#"{ "version": 1, "updated": "d", "publishers": [{ "id": "a", "name": "A", "match": { "publisher": ["A"] }, "feed": "https://a.example/{code}" }] }"#;
        assert!(validate_list(code_without_pattern).is_err());
        let bad_override = r#"{ "version": 1, "updated": "d", "journals": { "nope": "https://a.example/feed" } }"#;
        assert!(validate_list(bad_override).is_err());
    }

    #[test]
    fn candidates_come_from_the_override_then_matching_rules() {
        let list = list();
        let config = json!({ "publisher": "Elsevier BV", "homepage": "https://www.journals.elsevier.com/x" }).as_object().cloned().unwrap();
        let c = list_candidates(&list, &config, &["0140-6736".into(), "1474-547X".into()]);
        assert_eq!(c.iter().map(|c| c.0.as_str()).collect::<Vec<_>>(), ["https://rss.sciencedirect.com/publication/science/01406736", "https://rss.sciencedirect.com/publication/science/1474547X"]);
        assert_eq!((c[0].1.as_str(), c[0].2.as_deref()), ("publisher:elsevier", Some("Elsevier")));
        // Matched on the homepage, with the code it carries.
        let config = json!({ "homepage": "https://onlinelibrary.wiley.com/journal/14679868" }).as_object().cloned().unwrap();
        let c = list_candidates(&list, &config, &["1369-7412".into()]);
        assert_eq!(c.iter().map(|c| c.0.as_str()).collect::<Vec<_>>(), ["https://onlinelibrary.wiley.com/feed/14679868/most-recent"]);
        // The per-ISSN override comes first; no rule matches PLOS.
        let config = json!({ "publisher": "Public Library of Science" }).as_object().cloned().unwrap();
        let c = list_candidates(&list, &config, &["1932-6203".into()]);
        assert_eq!(c, vec![("https://journals.plos.org/plosone/feed/atom".to_string(), "journal".to_string(), None)]);
    }

    use crate::net::{Response, Transport};
    use crate::{Web, subscriptions::Subscriptions};
    use std::sync::{Arc, Mutex};

    const LIST: &str = r#"{ "version": 1, "updated": "2026-12-01", "publishers": [
        { "id": "acme", "name": "Acme", "match": { "publisher": ["Acme Press"] }, "feed": "https://feeds.acme.example/{issn}" } ] }"#;

    fn rss(dois: &[&str]) -> String {
        let items: String = dois.iter().map(|d| format!("<item><title>Work {d}</title><link>https://doi.org/{d}</link></item>")).collect();
        format!("<rss><channel><title>Acme Journal</title>{items}<item><title>Editorial without a DOI</title><link>https://acme.example/ed</link></item></channel></rss>")
    }

    /// A feed server (the list, Acme's feed) and OpenAlex, both recorded; `down` makes the feed fail.
    struct Mock {
        feeds: Feeds,
        list: Arc<Mutex<(u16, String)>>,
        down: Arc<Mutex<bool>>,
        seen: Arc<Mutex<Vec<(String, Vec<(String, String)>)>>>,
        openalex: Arc<Mutex<Vec<String>>>,
        _dir: tempfile::TempDir,
    }

    fn mock() -> Mock {
        let dir = tempfile::tempdir().unwrap();
        let store = key_store::Store::open(dir.path()).unwrap();
        let list: Arc<Mutex<(u16, String)>> = Arc::new(Mutex::new((200, LIST.to_string())));
        let down = Arc::new(Mutex::new(false));
        let seen: Arc<Mutex<Vec<(String, Vec<(String, String)>)>>> = Default::default();
        let (l, d, log) = (list.clone(), down.clone(), seen.clone());
        let transport: Box<Transport> = Box::new(move |_base, url, headers, _cancel| {
            log.lock().unwrap().push((url.to_string(), headers.iter().map(|(n, v)| (n.to_string(), v.to_string())).collect()));
            let conditional = headers.iter().any(|(n, v)| *n == "if-none-match" && *v == "\"l1\"");
            let (status, etag, body) = match url.host_str().unwrap_or("") {
                "github.com" if conditional && l.lock().unwrap().0 == 200 && l.lock().unwrap().1 == LIST => (304, None, String::new()),
                "github.com" => {
                    let (status, body) = l.lock().unwrap().clone();
                    (status, Some("\"l1\""), body)
                }
                "feeds.acme.example" if *d.lock().unwrap() => (503, None, String::new()),
                "feeds.acme.example" if url.path() == "/1234-5678" => (200, None, rss(&["10.1234/a1", "10.1234/b1", "10.1234/c1"])),
                _ => (404, None, String::new()),
            };
            Ok(Response { status, headers: etag.map(|e| vec![("ETag".to_string(), e.to_string())]).unwrap_or_default(), body: body.into_bytes() })
        });
        let asked: Arc<Mutex<Vec<String>>> = Default::default();
        let record = asked.clone();
        let service: key_plugin::Service = Arc::new(move |method: &str, args: &Json| match method {
            "fields" => Ok(json!("id,doi,display_name,type,primary_location")),
            "parseWork" => Ok(json!({ "title": args["display_name"], "doi": args["doi"].as_str().map(bare_doi) })),
            "get" => {
                let filter = args["params"].as_array().into_iter().flatten().find(|p| p[0] == "filter").and_then(|p| p[1].as_str()).unwrap_or("").to_string();
                record.lock().unwrap().push(format!("{}?{filter}", args["path"].as_str().unwrap_or("")));
                let work = |doi: &str, kind: &str| json!({ "id": format!("https://openalex.org/W{doi}"), "doi": format!("https://doi.org/{doi}"), "display_name": format!("Work {doi}"), "type": kind, "primary_location": { "source": { "id": "https://openalex.org/S1", "issn": ["1234-5678"] } } });
                if let Some(dois) = filter.strip_prefix("doi:") {
                    Ok(json!({ "results": dois.split('|').map(|d| work(d, if d.ends_with("c1") { "editorial" } else { "article" })).collect::<Vec<_>>() }))
                } else {
                    Ok(json!({ "results": [work("10.9/oa", "article")] }))
                }
            }
            _ => Ok(Json::Null),
        });
        let feeds = Feeds::with(store, Web::new(Some(service)), transport);
        Mock { feeds, list, down, seen, openalex: asked, _dir: dir }
    }

    fn follow(m: &Mock) -> Subscription {
        let config = json!({ "openalexId": "S1", "issn": "1234-5678", "publisher": "Acme Press", "articlesOnly": true });
        m.feeds.store().save_feed_subscription(&SubscriptionInput { kind: "venue".into(), title: Some("Acme Journal".into()), config: config.as_object().cloned(), ..Default::default() }).unwrap()
    }

    #[test]
    fn the_list_is_fetched_conditionally_and_the_last_good_copy_kept() {
        let m = mock();
        let inner = &m.feeds.inner;
        let first = inner.refresh_journal_list().unwrap();
        assert_eq!((first["updated"].as_bool(), first["version"].as_str(), first["rules"].as_u64()), (Some(true), Some("2026-12-01"), Some(1)));
        // Unchanged: asked with its ETag, a 304, not updated.
        let second = inner.refresh_journal_list().unwrap();
        assert_eq!(second["updated"], false);
        assert!(m.seen.lock().unwrap().last().unwrap().1.iter().any(|(n, v)| n == "if-none-match" && v == "\"l1\""));
        // A list that does not validate: an error, and the good copy stays.
        *m.list.lock().unwrap() = (200, r#"{ "version": 2, "updated": "x" }"#.into());
        assert!(inner.refresh_journal_list().unwrap_err().contains("format 2"));
        let status = inner.journal_list_status().unwrap();
        assert_eq!((status["version"].as_str(), status["error"].as_str().is_some()), (Some("2026-12-01"), true));
        // The poll asks again only after a day (after a failure) or a week.
        follow(&m);
        let asked = m.seen.lock().unwrap().len();
        inner.journal_feeds_poll();
        assert_eq!(m.seen.lock().unwrap().iter().skip(asked).filter(|(u, _)| u.contains("github.com")).count(), 0);
    }

    #[test]
    fn a_journal_follow_checks_its_feed_then_falls_back_after_three_failures() {
        let m = mock();
        let inner = &m.feeds.inner;
        inner.refresh_journal_list().unwrap();
        let s = follow(&m);
        let found = inner.resolve_journal_feed(&s).unwrap().unwrap();
        assert_eq!((found.0.as_str(), found.1.as_str()), ("https://feeds.acme.example/1234-5678", "publisher:acme"));
        let s = m.feeds.store().feed_subscription(&s.id).unwrap().unwrap();
        let out = serde_json::to_value(&s).unwrap();
        assert_eq!((out["feedUrl"].as_str(), out["feedSource"].as_str(), out["feedSourceName"].as_str()), (Some("https://feeds.acme.example/1234-5678"), Some("publisher:acme"), Some("Acme")));
        // The check reads the feed: two articles enriched from OpenAlex, the editorial dropped
        // (articles only), the item without a DOI delivered as it is.
        let before = m.openalex.lock().unwrap().len();
        assert_eq!(inner.refresh(&s).unwrap(), 3);
        let asked: Vec<String> = m.openalex.lock().unwrap()[before..].to_vec();
        assert_eq!(asked, ["works?doi:10.1234/a1|10.1234/b1|10.1234/c1"], "one batched lookup, no OpenAlex query");
        // Three failures in a row: back to OpenAlex, with the feed cleared.
        *m.down.lock().unwrap() = true;
        for _ in 0..2 {
            let s = m.feeds.store().feed_subscription(&s.id).unwrap().unwrap();
            assert!(inner.refresh(&s).is_err());
        }
        let s = m.feeds.store().feed_subscription(&s.id).unwrap().unwrap();
        assert_eq!(s.journal_feed.failures, 2);
        assert_eq!(inner.refresh(&s).unwrap(), 1, "the third failure checks OpenAlex instead");
        assert!(m.openalex.lock().unwrap().last().unwrap().starts_with("works?primary_location.source.id:S1"));
        let s = m.feeds.store().feed_subscription(&s.id).unwrap().unwrap();
        assert_eq!((s.journal_feed.feed_url.as_deref(), s.journal_feed.list_version.as_deref()), (None, Some("2026-12-01")));
        // Not looked up again until the list changes; the person can choose OpenAlex for good.
        inner.resolve_pending(10);
        assert!(m.feeds.store().feed_subscription(&s.id).unwrap().unwrap().journal_feed.feed_url.is_none());
        let chosen = dispatch(&m.feeds, "feeds_journal_feed_use", &json!({ "id": s.id, "use": "openalex" })).unwrap().unwrap();
        assert_eq!((chosen["found"].as_bool(), chosen["subscription"]["feedMode"].as_str()), (Some(false), Some("openalex")));
        *m.down.lock().unwrap() = false;
        let again = dispatch(&m.feeds, "feeds_journal_feed_use", &json!({ "id": s.id, "use": "feed" })).unwrap().unwrap();
        assert_eq!((again["found"].as_bool(), again["subscription"]["feedSource"].as_str()), (Some(true), Some("publisher:acme")));
    }

    fn feed_of(text: &str) -> parse::Feed {
        parse::feed(text, None).unwrap()
    }

    /// Elsevier's feeds carry no DOI: the PII in each link names the journal's print ISSN.
    #[test]
    fn elsevier_feeds_are_validated_by_their_piis() {
        let item = |pii: &str| format!("<item><title>Article {pii}</title><link>https://www.sciencedirect.com/science/article/pii/{pii}?dgcid=rss</link></item>");
        let ours = format!("<rss><channel><title>ScienceDirect Publication: Science of The Total Environment</title>{}{}{}{}</channel></rss>", item("S0048969726010958"), item("S0048969726011001"), item("S004896972601234X"), item("S0048969726099999"));
        let feed = feed_of(&ours);
        let issns = vec!["0048-9697".to_string(), "1879-1026".to_string()];
        assert_eq!(feed_identifies("pii", &ours, &feed, &issns, "Science of The Total Environment"), Some(true));
        assert_eq!(feed_identifies("pii", &ours, &feed, &["0301-4797".to_string()], "Journal of Environmental Management"), Some(false));
        let theirs = format!("<rss><channel><title>X</title>{}{}</channel></rss>", item("S0301479726000012"), item("S0048969726010958"));
        assert_eq!(feed_identifies("pii", &theirs, &feed_of(&theirs), &issns, "x"), Some(false), "one of two is another journal's");
        let none = "<rss><channel><title>X</title><item><title>A</title><link>https://a.example/1</link></item></channel></rss>";
        assert_eq!(feed_identifies("pii", none, &feed_of(none), &issns, "x"), None, "no PIIs: says nothing");
    }

    /// IEEE's feeds carry no DOI or ISSN: only the channel title names the journal.
    #[test]
    fn ieee_feeds_are_validated_by_their_title() {
        let text = "<rss><channel><title>IEEE Transactions on Biomedical Engineering - new TOC</title><item><title>A</title><link>https://ieeexplore.ieee.org/document/1</link></item></channel></rss>";
        let feed = feed_of(text);
        assert_eq!(feed_identifies("title", text, &feed, &[], "IEEE Transactions on Biomedical Engineering"), Some(true));
        assert_eq!(feed_identifies("title", text, &feed, &[], "IEEE Transactions on Biomedical Circuits and Systems"), Some(false));
        let amp = "<rss><channel><title>The Journal of Mind &amp; Behavior</title></channel></rss>";
        assert_eq!(feed_identifies("title", amp, &feed_of(amp), &[], "Journal of Mind and Behavior"), Some(true));
        // JMIR's links stand for DOIs.
        let jmir = "<feed><title>JMIR mHealth</title><entry><title>A</title><link href=\"https://mhealth.jmir.org/2026/1/e54321\"/></entry></feed>";
        assert_eq!(link_dois(&feed_of(jmir).items), ["10.2196/54321"]);
    }

    /// The list in the repo (data/journal-feeds) reads with this validator, and every code
    /// pattern compiles here, so the two never drift.
    #[test]
    fn the_repository_list_validates() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../data/journal-feeds/journal-feeds.json");
        let Ok(text) = std::fs::read_to_string(&path) else { return };
        let list = validate_list(&text).unwrap();
        assert!(!list.publishers.is_empty());
        for rule in &list.publishers {
            if let Some(code) = &rule.code {
                assert!(regex::Regex::new(&code.pattern).is_ok(), "rule {}: its code pattern does not compile in Rust", rule.id);
            }
        }
        // Order matters: Cell Press before Elsevier, Nature before Springer.
        let at = |id: &str| list.publishers.iter().position(|r| r.id == id);
        assert!(at("cell-press") < at("elsevier") && at("nature") < at("springer"));
    }

    #[test]
    fn issns_are_read_from_feeds() {
        let text = r#"<rss xmlns:prism="http://prismstandard.org/namespaces/basic/2.0/"><channel><title>J</title><prism:issn>19326203</prism:issn><item><title>A</title></item></channel></rss>"#;
        assert_eq!(parse::feed_issns(text), ["1932-6203"]);
        assert_eq!(parse::issn_in("ISSN 1474-547x").as_deref(), Some("1474-547X"));
    }
}
