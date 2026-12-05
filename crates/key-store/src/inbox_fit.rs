// "Fits your library": how an Inbox item relates to what the library already holds, from
// local data only (no AI). The signals are the library sources the item cites (its OpenAlex
// referenced works against the sources' OpenAlex ids), the people it shares with the library
// (OpenAlex author ids, or the same name when the item has none), the topics it shares (topics
// with at least two library sources) and whether a library source cites the item itself.
//
// What an item cites, its author ids and topics come with it when a feed delivers it
// (`signals` on the delivered work, kept in `inbox_item_signals`); an item without them (an RSS
// item, one saved by hand) fits by its authors' names and by being cited.
use crate::graph::name_key;
use crate::matching::bare_openalex;
use crate::{Result, e};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde_json::{Value as Json, json};
use std::collections::{HashMap, HashSet};

/// The `signals` a feed puts on a work it delivers (taken off before the work is stored).
pub const SIGNALS_KEY: &str = "signals";

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct FitCite {
    /// The library source it cites.
    pub id: String,
    pub title: String,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Fit {
    /// 0..1: how strongly it fits.
    pub score: f64,
    /// Library sources it cites (at most five).
    pub cites: Vec<FitCite>,
    /// People it shares with the library, by the library's names (at most five).
    pub authors: Vec<String>,
    /// Topics it shares with the library (at most three).
    pub topics: Vec<String>,
}

/// What an item brings to the comparison.
#[derive(Clone, Debug, Default)]
pub struct Signals {
    pub refs: Vec<String>,
    pub author_ids: Vec<String>,
    /// (topic id as the library keys it, name)
    pub topics: Vec<(String, String)>,
}

fn short(id: &str) -> String {
    id.trim().trim_end_matches('/').rsplit('/').next().unwrap_or("").to_uppercase()
}

/// Takes the signals off a delivered work: `{refs: [W…], authorIds: [A…], topics: [{id, name}]}`
/// (OpenAlex ids, long or short).
pub fn take_signals(work: &Json) -> (Json, Option<Signals>) {
    let Some(raw) = work.get(SIGNALS_KEY) else { return (work.clone(), None) };
    let mut clean = work.clone();
    if let Some(o) = clean.as_object_mut() {
        o.remove(SIGNALS_KEY);
    }
    let list = |key: &str| -> Vec<String> { raw.get(key).and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str).map(short).filter(|s| !s.is_empty()).collect() };
    let refs: Vec<String> = list("refs").into_iter().filter_map(|r| bare_openalex(&r)).take(400).collect();
    let author_ids: Vec<String> = list("authorIds").into_iter().filter(|a| a.starts_with('A')).take(100).collect();
    let topics: Vec<(String, String)> = raw
        .get("topics")
        .and_then(Json::as_array)
        .into_iter()
        .flatten()
        .filter_map(|t| {
            let id = t.get("id").and_then(Json::as_str)?;
            let id = if id.contains('/') { crate::openalex::topic_id(id) } else { id.to_uppercase() };
            Some((id, t.get("name").and_then(Json::as_str).unwrap_or("").to_string()))
        })
        .take(10)
        .collect();
    let signals = Signals { refs, author_ids, topics };
    let empty = signals.refs.is_empty() && signals.author_ids.is_empty() && signals.topics.is_empty();
    (clean, (!empty).then_some(signals))
}

pub(crate) fn store_signals(db: &Connection, item_id: &str, signals: &Signals) -> Result<()> {
    let topics: Vec<Json> = signals.topics.iter().map(|(id, name)| json!([id, name])).collect();
    db.execute(
        "INSERT OR REPLACE INTO inbox_item_signals(item_id, refs, authors, topics) VALUES (?1, ?2, ?3, ?4)",
        params![item_id, json!(signals.refs).to_string(), json!(signals.author_ids).to_string(), Json::Array(topics).to_string()],
    )
    .map_err(e)?;
    Ok(())
}

pub(crate) fn load_signals(db: &Connection, item_id: &str) -> Result<Option<Signals>> {
    let row: Option<(Option<String>, Option<String>, Option<String>)> =
        db.query_row("SELECT refs, authors, topics FROM inbox_item_signals WHERE item_id = ?1", [item_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(e)?;
    Ok(row.map(|(refs, authors, topics)| {
        let strings = |v: Option<String>| v.and_then(|v| serde_json::from_str::<Vec<String>>(&v).ok()).unwrap_or_default();
        let topics: Vec<(String, String)> = topics
            .and_then(|t| serde_json::from_str::<Vec<(String, String)>>(&t).ok())
            .unwrap_or_default();
        Signals { refs: strings(refs), author_ids: strings(authors), topics }
    }))
}

/// What the library holds, read once per listing.
pub struct Library {
    /// OpenAlex work id → (source id, title), live sources.
    works: HashMap<String, (String, String)>,
    /// OpenAlex work ids live sources cite.
    cited: HashSet<String>,
    /// OpenAlex author id → name, people with a live source.
    people: HashMap<String, String>,
    /// Name key → name, people with a live source.
    names: HashMap<String, String>,
    /// Topic id → name, topics with at least two live sources.
    topics: HashMap<String, String>,
}

impl Library {
    pub fn read(db: &Connection) -> Result<Self> {
        let mut works = HashMap::new();
        {
            let mut s = db.prepare("SELECT openalex_id, id, coalesce(title, '') FROM sources WHERE trashed_at IS NULL AND merged_into IS NULL AND openalex_id IS NOT NULL").map_err(e)?;
            let rows = s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))).map_err(e)?;
            for row in rows {
                let (oa, id, title) = row.map_err(e)?;
                if let Some(oa) = bare_openalex(&oa) {
                    works.entry(oa).or_insert((id, title));
                }
            }
        }
        let mut cited = HashSet::new();
        {
            let mut s = db.prepare("SELECT DISTINCT c.openalex_id FROM source_cites c JOIN sources s ON s.id = c.source_id WHERE s.trashed_at IS NULL").map_err(e)?;
            for row in s.query_map([], |r| r.get::<_, String>(0)).map_err(e)? {
                if let Some(oa) = bare_openalex(&row.map_err(e)?) {
                    cited.insert(oa);
                }
            }
        }
        let (mut people, mut names) = (HashMap::new(), HashMap::new());
        {
            let mut s = db
                .prepare(
                    "SELECT p.openalex_id, p.name, p.name_key FROM people p
                     WHERE EXISTS (SELECT 1 FROM source_people sp JOIN sources s ON s.id = sp.source_id WHERE sp.person_id = p.id AND s.trashed_at IS NULL)",
                )
                .map_err(e)?;
            let rows = s.query_map([], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))).map_err(e)?;
            for row in rows {
                let (oa, name, key) = row.map_err(e)?;
                if let Some(oa) = oa {
                    people.insert(short(&oa), name.clone());
                }
                // Initials alone ("j smith") match too many people.
                if key.split(' ').count() >= 2 && key.split(' ').next().is_some_and(|g| g.chars().count() > 1) {
                    names.entry(key).or_insert(name);
                }
            }
        }
        let mut topics = HashMap::new();
        {
            let mut s = db
                .prepare(
                    "SELECT t.id, t.name FROM source_topics st JOIN topics t ON t.id = st.topic_id JOIN sources s ON s.id = st.source_id
                     WHERE s.trashed_at IS NULL AND t.level IN ('topic', 'subfield') GROUP BY t.id HAVING count(DISTINCT st.source_id) >= 2",
                )
                .map_err(e)?;
            for row in s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)? {
                let (id, name) = row.map_err(e)?;
                topics.insert(id, name);
            }
        }
        Ok(Self { works, cited, people, names, topics })
    }

    pub fn is_empty(&self) -> bool {
        self.works.is_empty() && self.people.is_empty() && self.names.is_empty() && self.topics.is_empty()
    }

    /// How a work (as the Inbox keeps it) fits, with its signals; `None` when nothing does.
    pub fn fit(&self, work: &Json, signals: Option<&Signals>) -> Option<Fit> {
        let empty = Signals::default();
        let signals = signals.unwrap_or(&empty);
        let mut cites = Vec::new();
        let mut seen = HashSet::new();
        for r in &signals.refs {
            if let Some((id, title)) = self.works.get(r) {
                if seen.insert(id.clone()) {
                    cites.push(FitCite { id: id.clone(), title: title.clone() });
                }
            }
        }
        let mut authors: Vec<String> = Vec::new();
        for a in &signals.author_ids {
            if let Some(name) = self.people.get(a) {
                if !authors.contains(name) {
                    authors.push(name.clone());
                }
            }
        }
        if signals.author_ids.is_empty() {
            for name in work.get("authors").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str) {
                let name = match name.split_once(',') {
                    Some((family, given)) => format!("{} {}", given.trim(), family.trim()),
                    None => name.to_string(),
                };
                if let Some(found) = self.names.get(&name_key(&name)) {
                    if !authors.contains(found) {
                        authors.push(found.clone());
                    }
                }
            }
        }
        let mut topics: Vec<String> = Vec::new();
        for (id, name) in &signals.topics {
            if let Some(known) = self.topics.get(id) {
                let name = if known.is_empty() { name.clone() } else { known.clone() };
                if !topics.contains(&name) {
                    topics.push(name);
                }
            }
        }
        let own = work.get("ids").and_then(|i| i.get("openalex")).and_then(Json::as_str).and_then(bare_openalex);
        let cited_by_library = own.is_some_and(|id| self.cited.contains(&id));
        let miss = 0.65f64.powi(cites.len() as i32) * 0.7f64.powi(authors.len().min(5) as i32) * 0.88f64.powi(topics.len().min(3) as i32) * if cited_by_library { 0.6 } else { 1.0 };
        let score = ((1.0 - miss) * 100.0).round() / 100.0;
        if score <= 0.0 {
            return None;
        }
        cites.truncate(5);
        authors.truncate(5);
        topics.truncate(3);
        Some(Fit { score, cites, authors, topics })
    }
}

/// Every item's signals, for many items at once.
pub(crate) fn signals_for(db: &Connection, ids: &[String]) -> Result<HashMap<String, Signals>> {
    let mut out = HashMap::new();
    for id in ids {
        if let Some(s) = load_signals(db, id)? {
            out.insert(id.clone(), s);
        }
    }
    Ok(out)
}


impl Library {
    /// How a work as a feed delivers it (with its `signals`) fits.
    pub fn fit_delivered(&self, work: &Json) -> Option<Fit> {
        let (work, signals) = take_signals(work);
        self.fit(&work, signals.as_ref())
    }
}

/// The source changes (changes.rs) that can change what `Library` reads: sources' titles and
/// OpenAlex ids, their people, what they cite, and sources coming and going.
const LIBRARY_CHANGES: &[&str] = &["title", "openalexId", "creators", "cited", "references", "trashed", "merged", "added", "removed"];

/// What the change log does not record but `Library` reads: the people and topics tables the
/// enrichment fills (rows added, ids learned).
fn graph_fingerprint(db: &Connection) -> Result<[i64; 5]> {
    db.query_row(
        "SELECT (SELECT coalesce(max(rowid), 0) FROM people), (SELECT count(*) FROM people WHERE openalex_id IS NOT NULL),
                (SELECT count(*) FROM source_people), (SELECT coalesce(max(rowid), 0) FROM source_topics), (SELECT count(*) FROM source_topics)",
        [],
        |r| Ok([r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?]),
    )
    .map_err(e)
}

impl crate::Store {
    /// What the library holds, for scoring Inbox items and works that are not in the Inbox yet
    /// (a follow's preview, a feed's "only what fits"). Kept per workspace store and read again
    /// only when the library changed in a way that matters (the source change log, plus the
    /// people and topics the enrichment fills), not on every listing.
    pub fn fit_library(&self) -> Result<std::sync::Arc<Library>> {
        const KEY: &str = "inbox-fit-library";
        let db = self.read()?;
        let now = graph_fingerprint(&db)?;
        let read = || Ok((now, std::sync::Arc::new(Library::read(&db)?)));
        let (seen, library) = self.unchanged.get_following(KEY, LIBRARY_CHANGES, read)?;
        if seen == now {
            return Ok(library);
        }
        self.unchanged.forget(KEY)?;
        Ok(self.unchanged.get_following(KEY, LIBRARY_CHANGES, read)?.1)
    }
}
