//! The library's passage search under its older names (`global_search`, `global_search_page`),
//! answered by this package's engine since the native semantic pipeline (key-semantic-search) was
//! retired (plugin-packages.md §29): key-store's keyword and vector passages ranked together
//! (`Store::search`), flattened into the older hit shape: one hit per passage, the passages of the
//! best document first. A document found only by its title, authors or details shows with its
//! first passage. `global_search_page` keeps a search's hits for five minutes and pages them 30 at
//! a time (up to 1,000), as before. Refused while Search is off, like the rest of the package.
use key_store::{ListQuery, SearchQuery, Store};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The older filter (key-library's `Filter`), as the renderer sends it.
#[derive(Clone, Default, Debug, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Filter {
    pub removed: bool,
    pub project_id: Option<String>,
    pub statuses: Option<Vec<String>>,
    pub document_hashes: Option<Vec<String>>,
    pub year_from: Option<i64>,
    pub year_to: Option<i64>,
    pub author: Option<String>,
    pub has_annotations: Option<bool>,
    pub metadata_text: Option<String>,
    pub tag: Option<String>,
    pub collection: Option<String>,
    pub properties: Map<String, Json>,
}

/// One passage found, in the older shape (`SemanticSearchHitDto`) and with its snippet.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    /// The passage: `resolve_search_target` opens it.
    pub id: String,
    pub document_id: String,
    pub document_hash: String,
    pub document_title: String,
    pub page: usize,
    pub text: String,
    pub target_text: String,
    /// The match marked with `[[` `]]` (the keyword index's), else an excerpt.
    pub snippet: String,
    pub score: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub hits: Vec<Hit>,
    pub next_cursor: Option<String>,
    pub capped: bool,
}

const PAGE: usize = 30;
const CAP: usize = 1000;
const KEPT: Duration = Duration::from_secs(300);
/// Documents a search ranks; each brings its best passages.
const DOCUMENTS: usize = 200;
const PASSAGES: usize = 5;

/// The older list's status for a key-store index status (key-desktop-host's legacy_library.rs).
fn status(index_status: &str) -> &'static str {
    match index_status {
        "ready" => "indexed",
        "indexing" => "indexing",
        "failed" => "failed",
        "missing" => "needs_source",
        "no_text" | "metadata" => "no_text",
        _ => "queued",
    }
}

/// The hits for `text` under `filter`, best first, up to `limit` passages. `projects` answers a
/// project's document hashes (the host's `library.search` seam).
pub fn search(store: &Store, text: &str, filter: &Filter, limit: usize, vector: Option<&[f32]>, projects: &dyn Fn(&str) -> Result<Vec<String>, String>) -> Result<Vec<Hit>, String> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(Vec::new());
    }
    // What narrows the search before ranking: ids, the Trash, years, a tag and a collection.
    let mut ids: Option<HashSet<String>> = None;
    let mut narrow = |found: HashSet<String>| ids = Some(match ids.take() { Some(ids) => ids.intersection(&found).cloned().collect(), None => found });
    let by_hash = |hashes: &[String]| -> Result<HashSet<String>, String> {
        let mut found = HashSet::new();
        for hash in hashes {
            if let Some(source) = store.source_by_hash(hash)? {
                found.insert(source.id);
            }
        }
        Ok(found)
    };
    if let Some(hashes) = &filter.document_hashes {
        narrow(by_hash(hashes)?);
    }
    if let Some(project) = &filter.project_id {
        narrow(by_hash(&projects(project)?)?);
    }
    if let Some(details) = filter.metadata_text.as_deref().filter(|t| !t.trim().is_empty()) {
        let page = store.list_sources(&ListQuery { text: Some(details.into()), scope: Some(if filter.removed { "trashed" } else { "all" }.into()), limit: Some(100_000), ..Default::default() })?;
        narrow(page.items.into_iter().map(|s| s.id).collect());
    }
    let collection_id = match filter.collection.as_deref() {
        Some(name) => match store.collections()?.into_iter().find(|c| c.name.eq_ignore_ascii_case(name)) {
            Some(collection) => Some(collection.id),
            None => return Ok(Vec::new()),
        },
        None => None,
    };
    if ids.as_ref().is_some_and(HashSet::is_empty) {
        return Ok(Vec::new());
    }
    let query = SearchQuery {
        text: text.into(),
        mode: None,
        passages_per_source: Some(PASSAGES),
        filter: ListQuery {
            scope: Some(if filter.removed { "trashed" } else { "all" }.into()),
            ids: ids.map(|ids| ids.into_iter().collect()),
            tag: filter.tag.clone(),
            collection_id,
            year_from: filter.year_from,
            year_to: filter.year_to,
            limit: Some(DOCUMENTS),
            ..Default::default()
        },
    };
    let result = store.search(&query, vector)?;
    let mut hits = Vec::new();
    for found in result.hits {
        let Some(source) = found.source.as_ref() else { continue };
        // What key-store's query has no field for: authors, highlights, properties and status.
        if let Some(author) = filter.author.as_deref().map(str::to_lowercase) {
            if !source.creators.iter().any(|c| c.display().to_lowercase() == author || c.family.as_deref().is_some_and(|f| f.to_lowercase() == author)) {
                continue;
            }
        }
        if filter.has_annotations.is_some_and(|wanted| (source.annotation_count > 0) != wanted) {
            continue;
        }
        if !filter.properties.iter().all(|(name, value)| source.properties.get(name) == Some(value)) {
            continue;
        }
        if filter.statuses.as_ref().is_some_and(|s| !s.iter().any(|s| s == status(&source.index_status))) {
            continue;
        }
        let hash = if found.document_hash.is_empty() { source.file_hash().unwrap_or(&source.id).to_string() } else { found.document_hash.clone() };
        let mut passages: Vec<(String, usize, String, String, f32)> = found
            .passages
            .iter()
            // A note's passage is the note's; the older search found the document's text.
            .filter(|p| p.note_id.is_none())
            .map(|p| (p.id.clone(), p.page.unwrap_or(0).max(0) as usize, p.text.clone(), p.snippet.clone(), (found.score + p.score) as f32))
            .collect();
        // Found by its title, authors or details only: its first passage stands for it.
        if passages.is_empty() {
            let field = found.fields.first().map(|f| f.snippet.clone());
            let first = match store.page_chunk(&source.id, 0)? {
                Some(chunk) => Some(chunk),
                None => store.page_chunk(&source.id, 1)?,
            };
            if let Some(passage) = first.map(|chunk| store.passage(chunk)).transpose()?.flatten() {
                let snippet = field.unwrap_or_else(|| passage.text.chars().take(220).collect());
                passages.push((passage.id.clone(), passage.page.max(0) as usize, passage.text.clone(), snippet, found.score as f32));
            }
        }
        for (id, page, text, snippet, score) in passages {
            hits.push(Hit { id, document_id: source.id.clone(), document_hash: hash.clone(), document_title: found.title.clone(), page, target_text: text.clone(), text, snippet, score });
            if hits.len() == limit {
                return Ok(hits);
            }
        }
    }
    Ok(hits)
}

struct Snapshot {
    created: Instant,
    hits: Vec<Hit>,
}

/// Searches kept for paging.
#[derive(Default)]
pub struct Sessions {
    state: Mutex<(u64, HashMap<u64, Snapshot>)>,
}

impl Sessions {
    /// The first page of a new search (`cursor` none), or the next page of a kept one.
    pub fn page(&self, cursor: Option<&str>, search: impl FnOnce() -> Result<Vec<Hit>, String>) -> Result<Page, String> {
        let (token, offset) = match cursor {
            Some(cursor) => {
                let (token, offset) = cursor.split_once(':').ok_or("Invalid search cursor")?;
                (token.parse::<u64>().map_err(|_| "Invalid search cursor")?, offset.parse::<usize>().map_err(|_| "Invalid search cursor")?)
            }
            None => {
                let hits = search()?;
                let mut state = self.state.lock().map_err(|_| "Search snapshot lock poisoned")?;
                state.1.retain(|_, s| s.created.elapsed() < KEPT);
                if state.1.len() >= 4 {
                    if let Some(oldest) = state.1.iter().min_by_key(|(_, s)| s.created).map(|(k, _)| *k) {
                        state.1.remove(&oldest);
                    }
                }
                state.0 = state.0.wrapping_add(1);
                let token = state.0;
                state.1.insert(token, Snapshot { created: Instant::now(), hits });
                (token, 0)
            }
        };
        let state = self.state.lock().map_err(|_| "Search snapshot lock poisoned")?;
        let snapshot = state.1.get(&token).filter(|s| s.created.elapsed() < KEPT).ok_or("Search expired; search again to refresh results")?;
        if offset > snapshot.hits.len() {
            return Err("Invalid search cursor offset".into());
        }
        let end = offset.saturating_add(PAGE).min(snapshot.hits.len());
        Ok(Page {
            hits: snapshot.hits[offset..end].to_vec(),
            next_cursor: (end < snapshot.hits.len()).then(|| format!("{token}:{end}")),
            capped: snapshot.hits.len() == CAP,
        })
    }
}

pub const PAGED_LIMIT: usize = CAP;
