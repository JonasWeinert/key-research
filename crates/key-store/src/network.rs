//! The citation network around library sources (L10), and the one OpenAlex graph client the
//! review's citation searching and the network share.
//!
//! - [`GraphWork`] and [`OpenAlexWorks`]: works as OpenAlex lists them (id, DOI, title, year,
//!   authors, venue, abstract, type, citation count, the works they cite), fetched in batches of
//!   [`BATCH`] through whatever request function the caller has (the host's paced, keyed
//!   requests), with answers cached for a day.
//! - [`network`]: from seed sources, the works they cite (backward: the references Key matched,
//!   `source_cites`, else OpenAlex's list) and the works citing them (forward), to `depth`
//!   steps, kept to `limit` works ranked by how many of the others they link to. Each node says
//!   which library source it is, if any, so a view can colour, size and filter by the library's
//!   own fields.
use crate::{Result, Store, e};
use rusqlite::params_from_iter;
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// OpenAlex filters take at most this many ids or DOIs joined with `|`.
pub const BATCH: usize = 50;
/// What is asked of OpenAlex for a work.
pub const FIELDS: &str = "id,doi,display_name,publication_year,authorships,primary_location,type,referenced_works,abstract_inverted_index,cited_by_count";
/// Answers are kept this long: the same look the same day costs nothing.
const CACHE_FOR: Duration = Duration::from_secs(24 * 60 * 60);

/// A work as the scholarly graph lists it.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GraphWork {
    /// The graph's own id ("W123…").
    pub id: String,
    pub doi: String,
    pub title: String,
    pub year: Option<i64>,
    /// "Family, Given".
    pub authors: Vec<String>,
    pub journal: String,
    pub abstract_text: String,
    pub item_type: String,
    /// Ids of the works it cites.
    pub references: Vec<String>,
    /// How often it is cited, as OpenAlex counts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cited_by: Option<i64>,
}

/// "Ana Rivera" → "Rivera, Ana".
pub fn family_first(name: &str) -> String {
    let name = name.trim();
    match name.rsplit_once(' ') {
        Some((given, family)) if !name.contains(',') => format!("{family}, {given}"),
        _ => name.to_string(),
    }
}

/// "https://openalex.org/W123" → "W123".
pub fn short_id(id: &str) -> String {
    id.rsplit('/').next().unwrap_or(id).to_ascii_uppercase()
}

/// A work from OpenAlex's JSON.
pub fn work_of(v: &Json) -> GraphWork {
    GraphWork {
        id: v["id"].as_str().map(short_id).unwrap_or_default(),
        doi: v["doi"].as_str().map(crate::normalize::doi_or_text).unwrap_or_default(),
        title: v["display_name"].as_str().or(v["title"].as_str()).unwrap_or("").to_string(),
        year: v["publication_year"].as_i64(),
        authors: v["authorships"].as_array().into_iter().flatten().filter_map(|a| a["author"]["display_name"].as_str()).map(family_first).collect(),
        journal: v["primary_location"]["source"]["display_name"].as_str().unwrap_or("").to_string(),
        abstract_text: crate::abstract_text(&v["abstract_inverted_index"]).unwrap_or_default(),
        item_type: match v["type"].as_str().unwrap_or("") {
            "article" | "" => "journalArticle".into(),
            "book" => "book".into(),
            "book-chapter" => "bookSection".into(),
            "dissertation" => "thesis".into(),
            "preprint" => "preprint".into(),
            "report" => "report".into(),
            other => other.into(),
        },
        references: v["referenced_works"].as_array().into_iter().flatten().filter_map(Json::as_str).map(short_id).collect(),
        cited_by: v["cited_by_count"].as_i64(),
    }
}

/// The works the graph can be asked for; mocked in tests.
pub trait Works {
    fn by_dois(&self, dois: &[String]) -> Result<Vec<GraphWork>>;
    fn by_ids(&self, ids: &[String]) -> Result<Vec<GraphWork>>;
    /// Candidates for a title (the caller decides which, if any, is the same work).
    fn by_title(&self, title: &str) -> Result<Vec<GraphWork>>;
    /// Works citing any of `ids` (with their reference lists), at most `limit`.
    fn citing(&self, ids: &[String], limit: usize) -> Result<Vec<GraphWork>>;
}

/// One OpenAlex request: a path and its query → the JSON body, None when there is no such record.
pub type Request<'a> = dyn Fn(&str, &[(&str, &str)]) -> Result<Option<Json>> + Send + Sync + 'a;

static CACHE: Mutex<Option<HashMap<String, (Instant, Json)>>> = Mutex::new(None);

/// OpenAlex through the caller's requests, with a day's cache shared by every caller.
pub struct OpenAlexWorks<'a> {
    request: Box<Request<'a>>,
}

impl<'a> OpenAlexWorks<'a> {
    pub fn new(request: impl Fn(&str, &[(&str, &str)]) -> Result<Option<Json>> + Send + Sync + 'a) -> Self {
        Self { request: Box::new(request) }
    }

    /// A cached GET.
    pub fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Json> {
        let key = format!("{path}?{}", query.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join("&"));
        if let Some((at, v)) = CACHE.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).get(&key) {
            if at.elapsed() < CACHE_FOR {
                return Ok(v.clone());
            }
        }
        let value = (self.request)(path, query)?.unwrap_or_else(|| json!({ "results": [] }));
        let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
        let map = cache.get_or_insert_with(HashMap::new);
        if map.len() > 2000 {
            map.retain(|_, (at, _)| at.elapsed() < CACHE_FOR);
        }
        map.insert(key, (Instant::now(), value.clone()));
        Ok(value)
    }

    fn list(&self, filter: &str, per_page: usize) -> Result<Vec<GraphWork>> {
        let per = per_page.to_string();
        let page = self.get("works", &[("filter", filter), ("per-page", &per), ("select", FIELDS)])?;
        Ok(page["results"].as_array().into_iter().flatten().map(work_of).collect())
    }
}

impl Works for OpenAlexWorks<'_> {
    fn by_dois(&self, dois: &[String]) -> Result<Vec<GraphWork>> {
        self.list(&format!("doi:{}", dois.join("|")), BATCH)
    }
    fn by_ids(&self, ids: &[String]) -> Result<Vec<GraphWork>> {
        self.list(&format!("openalex:{}", ids.join("|")), BATCH)
    }
    fn by_title(&self, title: &str) -> Result<Vec<GraphWork>> {
        let clean: String = title.chars().map(|c| if c.is_alphanumeric() || c.is_whitespace() { c } else { ' ' }).collect();
        self.list(&format!("title.search:{}", clean.split_whitespace().collect::<Vec<_>>().join(" ")), 5)
    }
    fn citing(&self, ids: &[String], limit: usize) -> Result<Vec<GraphWork>> {
        // Cursor paging, 200 a page, until `limit`.
        let filter = format!("cites:{}", ids.join("|"));
        let mut cursor = "*".to_string();
        let mut out = Vec::new();
        while out.len() < limit {
            let page = self.get("works", &[("filter", &filter), ("per-page", "200"), ("cursor", &cursor), ("select", FIELDS)])?;
            let rows: Vec<GraphWork> = page["results"].as_array().into_iter().flatten().map(work_of).collect();
            let empty = rows.is_empty();
            out.extend(rows);
            match page["meta"]["next_cursor"].as_str() {
                Some(next) if !empty && next != cursor => cursor = next.to_string(),
                _ => break,
            }
            crate::priority::yield_if_needed();
        }
        out.truncate(limit);
        Ok(out)
    }
}

// ── The network ───────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    /// The works the seeds cite.
    Backward,
    /// The works citing the seeds.
    Forward,
    #[default]
    Both,
}

/// `library.source.network`'s parameters.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkQuery {
    pub seeds: Vec<String>,
    #[serde(default = "one")]
    pub depth: usize,
    #[serde(default)]
    pub direction: Direction,
    #[serde(default = "hundred")]
    pub limit: usize,
}

fn one() -> usize {
    1
}
fn hundred() -> usize {
    100
}

/// At most this many works, and two steps out.
pub const MAX_LIMIT: usize = 500;
pub const MAX_DEPTH: usize = 2;
/// Works citing a step's frontier, at most, per step.
const FORWARD_PER_STEP: usize = 400;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    /// The OpenAlex id, or `source:<id>` for a seed OpenAlex does not know.
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_id: Option<String>,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year: Option<i64>,
    pub authors: Vec<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub doi: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub journal: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cited_by: Option<i64>,
    pub seed: bool,
    /// Steps from the nearest seed.
    pub depth: usize,
    /// Edges to the other nodes kept.
    pub links: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub struct Edge {
    /// `from` cites `to`.
    pub from: String,
    pub to: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Network {
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    /// Seeds with no OpenAlex work and no matched references.
    pub unresolved: Vec<String>,
    /// Works found but left out by `limit`.
    pub dropped: usize,
}

impl Store {
    /// Library sources by OpenAlex id and by DOI (upper-cased id, lower-cased DOI).
    pub fn sources_by_work(&self, ids: &[String], dois: &[String]) -> Result<HashMap<String, String>> {
        let db = self.read()?;
        let mut out = HashMap::new();
        for chunk in ids.chunks(400) {
            let marks = vec!["?"; chunk.len()].join(",");
            let sql = format!("SELECT upper(openalex_id), id FROM sources WHERE trashed_at IS NULL AND upper(openalex_id) IN ({marks})");
            let mut statement = db.prepare(&sql).map_err(e)?;
            let rows = statement.query_map(params_from_iter(chunk.iter().map(|i| i.to_ascii_uppercase())), |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?;
            for row in rows {
                let (k, v) = row.map_err(e)?;
                out.entry(k).or_insert(v);
            }
        }
        for chunk in dois.chunks(400) {
            let marks = vec!["?"; chunk.len()].join(",");
            let sql = format!("SELECT lower(doi), id FROM sources WHERE trashed_at IS NULL AND lower(doi) IN ({marks})");
            let mut statement = db.prepare(&sql).map_err(e)?;
            let rows = statement.query_map(params_from_iter(chunk.iter().map(|d| d.to_ascii_lowercase())), |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?;
            for row in rows {
                let (k, v) = row.map_err(e)?;
                out.entry(k).or_insert(v);
            }
        }
        Ok(out)
    }

    /// The OpenAlex ids a source's matched references name (`source_cites`).
    fn cited_ids(&self, source_id: &str) -> Result<Vec<String>> {
        let db = self.read()?;
        let mut statement = db.prepare("SELECT openalex_id FROM source_cites WHERE source_id = ? AND coalesce(openalex_id, '') <> '' ORDER BY seq").map_err(e)?;
        let rows = statement.query_map([source_id], |r| r.get::<_, String>(0)).map_err(e)?;
        rows.map(|r| r.map(|id| short_id(&id)).map_err(e)).collect()
    }
}

fn same_title(a: &str, b: &str) -> bool {
    let words = |t: &str| t.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect::<Vec<_>>();
    words(a) == words(b)
}

/// The citation network around `query.seeds` (library source ids).
pub fn network(store: &Store, works: &dyn Works, query: &NetworkQuery) -> Result<Network> {
    let depth = query.depth.clamp(1, MAX_DEPTH);
    let limit = query.limit.clamp(1, MAX_LIMIT);
    if query.seeds.is_empty() {
        return Err("Choose the sources to start from".into());
    }
    let mut found: HashMap<String, GraphWork> = HashMap::new();
    let mut steps: HashMap<String, usize> = HashMap::new();
    let mut edges: BTreeSet<Edge> = BTreeSet::new();
    let mut seed_ids: Vec<String> = Vec::new();
    let mut seed_sources: HashMap<String, String> = HashMap::new();
    let mut unresolved = Vec::new();

    // The seeds as works: by their OpenAlex id, else their DOI, else their title.
    let mut by_id: Vec<(String, String)> = Vec::new();
    let mut by_doi: Vec<(String, String)> = Vec::new();
    for source_id in &query.seeds {
        let Some(source) = store.source(source_id)? else { continue };
        let fields = serde_json::to_value(&source).unwrap_or_default();
        let oa = fields["openalexId"].as_str().map(short_id).filter(|s| !s.is_empty());
        let doi = fields["doi"].as_str().map(crate::normalize::doi_or_text).filter(|s| !s.is_empty());
        match (oa, doi) {
            (Some(id), _) => by_id.push((source_id.clone(), id)),
            (None, Some(doi)) => by_doi.push((source_id.clone(), doi)),
            (None, None) => {
                let title = fields["title"].as_str().unwrap_or("").to_string();
                let hit = if title.trim().is_empty() { None } else { works.by_title(&title)?.into_iter().find(|w| same_title(&w.title, &title)) };
                match hit {
                    Some(work) => {
                        seed_sources.insert(work.id.clone(), source_id.clone());
                        seed_ids.push(work.id.clone());
                        found.insert(work.id.clone(), work);
                    }
                    None => {
                        // Still a node, with the references Key matched.
                        let id = format!("source:{source_id}");
                        let references = store.cited_ids(source_id)?;
                        if references.is_empty() {
                            unresolved.push(source_id.clone());
                        }
                        seed_sources.insert(id.clone(), source_id.clone());
                        seed_ids.push(id.clone());
                        found.insert(id.clone(), GraphWork { id, title, references, ..Default::default() });
                    }
                }
            }
        }
    }
    for chunk in by_id.chunks(BATCH) {
        let ids: Vec<String> = chunk.iter().map(|(_, id)| id.clone()).collect();
        let got = works.by_ids(&ids)?;
        for (source_id, id) in chunk {
            let work = got.iter().find(|w| w.id.eq_ignore_ascii_case(id)).cloned().unwrap_or_else(|| GraphWork { id: id.clone(), ..Default::default() });
            seed_sources.insert(work.id.clone(), source_id.clone());
            seed_ids.push(work.id.clone());
            found.insert(work.id.clone(), work);
        }
    }
    for chunk in by_doi.chunks(BATCH) {
        let dois: Vec<String> = chunk.iter().map(|(_, d)| d.clone()).collect();
        let got = works.by_dois(&dois)?;
        for (source_id, doi) in chunk {
            match got.iter().find(|w| w.doi.eq_ignore_ascii_case(doi)) {
                Some(work) => {
                    seed_sources.insert(work.id.clone(), source_id.clone());
                    seed_ids.push(work.id.clone());
                    found.insert(work.id.clone(), work.clone());
                }
                None => unresolved.push(source_id.clone()),
            }
        }
    }
    // A seed whose OpenAlex record has no reference list uses the references Key matched.
    for (id, source_id) in &seed_sources {
        if let Some(work) = found.get_mut(id) {
            if work.references.is_empty() {
                work.references = store.cited_ids(source_id)?;
            }
        }
    }
    seed_ids.dedup();
    for id in &seed_ids {
        steps.insert(id.clone(), 0);
    }

    // Step out from the frontier.
    let mut frontier: Vec<String> = seed_ids.clone();
    for step in 1..=depth {
        let mut next: BTreeSet<String> = BTreeSet::new();
        if query.direction != Direction::Forward {
            let cited: BTreeSet<String> = frontier.iter().filter_map(|id| found.get(id)).flat_map(|w| w.references.iter().map(|r| (w.id.clone(), r.clone()))).map(|(from, to)| {
                edges.insert(Edge { from, to: to.clone() });
                to
            }).collect();
            let missing: Vec<String> = cited.iter().filter(|id| !found.contains_key(*id)).cloned().collect();
            for chunk in missing.chunks(BATCH) {
                for work in works.by_ids(chunk)? {
                    found.entry(work.id.clone()).or_insert(work);
                }
            }
            next.extend(cited);
        }
        if query.direction != Direction::Backward {
            let ids: Vec<String> = frontier.iter().filter(|id| !id.starts_with("source:")).cloned().collect();
            let mut taken = 0;
            for chunk in ids.chunks(BATCH) {
                if taken >= FORWARD_PER_STEP {
                    break;
                }
                for work in works.citing(chunk, FORWARD_PER_STEP - taken)? {
                    taken += 1;
                    for cited in work.references.iter().filter(|r| chunk.contains(r)) {
                        edges.insert(Edge { from: work.id.clone(), to: cited.clone() });
                    }
                    next.insert(work.id.clone());
                    found.entry(work.id.clone()).or_insert(work);
                }
            }
        }
        frontier = next.into_iter().filter(|id| !steps.contains_key(id)).collect();
        for id in &frontier {
            steps.insert(id.clone(), step);
        }
        if frontier.is_empty() {
            break;
        }
    }
    // Links among everything found (beyond the steps' own edges), for co-citation and coupling.
    let all: BTreeSet<String> = steps.keys().cloned().collect();
    for work in found.values().filter(|w| all.contains(&w.id)) {
        for cited in work.references.iter().filter(|r| all.contains(*r)) {
            edges.insert(Edge { from: work.id.clone(), to: cited.clone() });
        }
    }

    // Keep the seeds and the best-linked works, up to `limit`.
    let mut degree: BTreeMap<&str, usize> = BTreeMap::new();
    for edge in &edges {
        *degree.entry(edge.from.as_str()).or_default() += 1;
        *degree.entry(edge.to.as_str()).or_default() += 1;
    }
    let mut ranked: Vec<&String> = all.iter().filter(|id| !seed_ids.contains(id)).collect();
    ranked.sort_by(|a, b| {
        let key = |id: &str| (std::cmp::Reverse(degree.get(id).copied().unwrap_or(0)), steps.get(id).copied().unwrap_or(9), std::cmp::Reverse(found.get(id).and_then(|w| w.cited_by).unwrap_or(0)));
        key(a).cmp(&key(b)).then_with(|| a.cmp(b))
    });
    let room = limit.saturating_sub(seed_ids.len());
    let dropped = ranked.len().saturating_sub(room);
    let kept: BTreeSet<String> = seed_ids.iter().cloned().chain(ranked.into_iter().take(room).cloned()).collect();
    let edges: Vec<Edge> = edges.into_iter().filter(|e| e.from != e.to && kept.contains(&e.from) && kept.contains(&e.to)).collect();
    let mut links: HashMap<&str, usize> = HashMap::new();
    for edge in &edges {
        *links.entry(edge.from.as_str()).or_default() += 1;
        *links.entry(edge.to.as_str()).or_default() += 1;
    }

    // Which kept works the library has.
    let ids: Vec<String> = kept.iter().filter(|id| !id.starts_with("source:")).cloned().collect();
    let dois: Vec<String> = kept.iter().filter_map(|id| found.get(id)).map(|w| w.doi.clone()).filter(|d| !d.is_empty()).collect();
    let library = store.sources_by_work(&ids, &dois)?;
    let mut nodes: Vec<Node> = kept
        .iter()
        .map(|id| {
            let work = found.get(id).cloned().unwrap_or_else(|| GraphWork { id: id.clone(), ..Default::default() });
            let source_id = seed_sources.get(id).cloned().or_else(|| library.get(&id.to_ascii_uppercase()).cloned()).or_else(|| (!work.doi.is_empty()).then(|| library.get(&work.doi.to_ascii_lowercase()).cloned()).flatten());
            Node {
                id: id.clone(),
                source_id,
                title: work.title,
                year: work.year,
                authors: work.authors,
                doi: work.doi,
                journal: work.journal,
                cited_by: work.cited_by,
                seed: seed_ids.contains(id),
                depth: steps.get(id).copied().unwrap_or(0),
                links: links.get(id.as_str()).copied().unwrap_or(0),
            }
        })
        .collect();
    nodes.sort_by(|a, b| b.seed.cmp(&a.seed).then(a.depth.cmp(&b.depth)).then(b.links.cmp(&a.links)).then(a.id.cmp(&b.id)));
    Ok(Network { nodes, edges, unresolved, dropped })
}

#[cfg(test)]
mod tests {
    use super::*;


    struct Mock(Vec<GraphWork>);
    impl Works for Mock {
        fn by_dois(&self, dois: &[String]) -> Result<Vec<GraphWork>> {
            Ok(self.0.iter().filter(|w| dois.iter().any(|d| w.doi.eq_ignore_ascii_case(d))).cloned().collect())
        }
        fn by_ids(&self, ids: &[String]) -> Result<Vec<GraphWork>> {
            assert!(ids.len() <= BATCH);
            Ok(self.0.iter().filter(|w| ids.iter().any(|i| i.eq_ignore_ascii_case(&w.id))).cloned().collect())
        }
        fn by_title(&self, _: &str) -> Result<Vec<GraphWork>> {
            Ok(Vec::new())
        }
        fn citing(&self, ids: &[String], limit: usize) -> Result<Vec<GraphWork>> {
            Ok(self.0.iter().filter(|w| w.references.iter().any(|r| ids.contains(r))).take(limit).cloned().collect())
        }
    }

    fn work(id: &str, doi: &str, refs: &[&str]) -> GraphWork {
        GraphWork { id: id.into(), doi: doi.into(), title: format!("Work {id}"), references: refs.iter().map(|r| r.to_string()).collect(), cited_by: Some(1), ..Default::default() }
    }

    fn source(store: &Store, json: Json) -> String {
        let s: crate::SourceInput = serde_json::from_value(json).unwrap();
        store.insert_source(s).unwrap().id
    }

    #[test]
    fn the_network_steps_out_both_ways_marks_library_works_and_keeps_the_best_linked() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let seed = source(&store, json!({"kind": "reference", "title": "Seed", "doi": "10.1/seed"}));
        let owned = source(&store, json!({"kind": "reference", "title": "Owned", "openalexId": "W2"}));
        let mock = Mock(vec![
            work("W1", "10.1/seed", &["W2", "W3"]),
            work("W2", "", &["W3"]),
            work("W3", "", &[]),
            work("W4", "", &["W1", "W3"]),
            work("W5", "", &["W4"]),
        ]);
        let one = network(&store, &mock, &NetworkQuery { seeds: vec![seed.clone()], depth: 1, direction: Direction::Both, limit: 100 }).unwrap();
        let ids: Vec<&str> = one.nodes.iter().map(|n| n.id.as_str()).collect();
        assert_eq!(ids[0], "W1", "the seed first");
        assert_eq!(ids.iter().copied().collect::<BTreeSet<_>>(), ["W1", "W2", "W3", "W4"].into());
        assert!(one.edges.contains(&Edge { from: "W2".into(), to: "W3".into() }), "links among the found works too");
        assert!(one.edges.contains(&Edge { from: "W4".into(), to: "W1".into() }));
        let node = |id: &str| one.nodes.iter().find(|n| n.id == id).unwrap().clone();
        assert_eq!((node("W1").source_id, node("W2").source_id, node("W3").source_id), (Some(seed.clone()), Some(owned), None));
        assert_eq!((node("W4").depth, node("W3").links), (1, 3));

        let two = network(&store, &mock, &NetworkQuery { seeds: vec![seed.clone()], depth: 2, direction: Direction::Forward, limit: 2 }).unwrap();
        assert_eq!(two.nodes.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), ["W1", "W4"], "W5 is two steps out and less linked");
        assert_eq!(two.dropped, 1);
    }
}
