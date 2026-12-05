// Hybrid search: FTS5 keyword ranks and sqlite-vec nearest neighbours are fused
// with reciprocal-rank fusion, then grouped into one hit per source. Each hit carries
// the source itself, the metadata fields that matched and its best passages, including
// those of its notes. Standalone notes are ranked the same way and returned beside them.
use crate::{ListQuery, Result, Source, e, fts_any, fts_any_prefix, fts_phrases, read_source, select_sources, vector_blob, where_clause};
use rusqlite::{Connection, OptionalExtension, params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const CANDIDATES: usize = 300;
const RRF_K: f64 = 60.0;
/// Passages found only by meaning must be at least this close (cosine distance). Measured on
/// a 4,400-item library: relevant passages sit below 0.26, unrelated queries never reach 0.30.
const MAX_SEMANTIC_DISTANCE: f64 = 0.27;
/// What a passage with a quoted phrase as written gains: more than any fused rank gives.
const PHRASE_LIFT: f64 = 0.05;
/// The stem list's weight beside the words as written (both reciprocal ranks).
const STEM_WEIGHT: f64 = 0.5;
/// How many of a hit's passages count towards its breadth credit.
const BREADTH_PASSAGES: usize = 10;
/// sources_fts columns shown as field matches, by index. The title is always on screen.
const FIELDS: [(usize, &str); 7] = [(1, "creators"), (2, "container"), (3, "abstract"), (4, "tags"), (5, "notes"), (6, "identifiers"), (7, "plugins")];

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub text: String,
    /// hybrid (default) | keyword | semantic
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(flatten)]
    pub filter: ListQuery,
    #[serde(default)]
    pub passages_per_source: Option<usize>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPassage {
    pub id: String,
    pub page: Option<i64>,
    pub start_seconds: Option<f64>,
    /// Snippet with matches wrapped in `[[` `]]` when the keyword index found them.
    pub snippet: String,
    pub text: String,
    pub score: f64,
    /// Found by meaning only: no query word occurs in it.
    pub related: bool,
    /// Set when the passage is from a note rather than the document.
    pub note_id: Option<String>,
    /// Where in a linked document it is: the heading's anchor (`heading:<slug>`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
    /// That heading's text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub heading: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldMatch {
    /// creators | container | abstract | tags | notes | identifiers | plugins (searchable plugin fields)
    pub field: String,
    /// The matching stretch with matches wrapped in `[[` `]]`.
    pub snippet: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub source_id: String,
    pub document_hash: String,
    pub title: String,
    pub score: f64,
    pub metadata_match: bool,
    pub source: Option<Source>,
    pub fields: Vec<FieldMatch>,
    pub passages: Vec<SearchPassage>,
}

/// A note that belongs to no source.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteHit {
    pub note_id: String,
    /// Its title, or else its first line.
    pub title: String,
    pub score: f64,
    pub passages: Vec<SearchPassage>,
}

/// A file in an indexed linked folder.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHit {
    pub file_id: String,
    pub name: String,
    /// Where it is: the folder's name and the path inside it.
    pub path: String,
    pub score: f64,
    /// Its name matched.
    pub name_match: bool,
    pub passages: Vec<SearchPassage>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub hits: Vec<SearchHit>,
    /// Standalone notes, only when nothing narrows the search to part of the library.
    pub notes: Vec<NoteHit>,
    /// Files of indexed linked folders, likewise only for the whole workspace.
    #[serde(default)]
    pub files: Vec<FileHit>,
    pub semantic: bool,
    pub keyword_passages: usize,
    pub semantic_passages: usize,
}

/// What a passage is ranked under: its source (also for a source's note), a standalone note,
/// or a linked file.
#[derive(Clone, PartialEq, Eq, Hash)]
enum Owner {
    Source(String),
    Note(String),
    File(String),
}

struct Candidate {
    owner: Owner,
    score: f64,
    snippet: Snippet,
    /// A keyword passage whose embedding isn't computed yet (a just-added source).
    unembedded: bool,
}

/// How a passage's snippet is made, once it is known to be shown: the snippets of a few
/// shown passages cost far less than one for every passage a common word matches.
#[derive(Clone, Copy, PartialEq)]
enum Snippet {
    /// Matched the quoted phrases: marked by them.
    Phrase,
    /// Matched the words as written: marked by them, or by stems when that marks nothing.
    Words,
    /// Matched by its stems only: marked from its text.
    Stems,
    /// Found by meaning only: an excerpt.
    Related,
}

fn owner(source_id: Option<String>, note_id: Option<String>, file_id: Option<String>) -> Owner {
    match (source_id, file_id) {
        (Some(id), _) => Owner::Source(id),
        (None, Some(id)) => Owner::File(id),
        (None, None) => Owner::Note(note_id.unwrap_or_default()),
    }
}

/// Files whose passages count: present, in an indexed folder.
const INDEXED_FILES: &str =
    "SELECT f.id FROM linked_files f JOIN linked_folders d ON d.id = f.folder_id WHERE f.missing_at IS NULL AND d.indexed = 1 AND d.tracked = 1";

/// Standalone notes belong to no collection, kind or tag, so they only match when nothing
/// narrows the search.
fn whole_library(filter: &ListQuery) -> bool {
    filter.collection_id.is_none()
        && filter.tag.is_none()
        && filter.kind.is_none()
        && filter.item_type.is_none()
        && filter.ids.is_none()
        && filter.filters.is_empty()
        && filter.year_from.is_none()
        && filter.year_to.is_none()
        && matches!(filter.scope.as_deref(), None | Some("all"))
}

pub(crate) fn run(db: &Connection, query: &SearchQuery, vector: Option<&[f32]>) -> Result<SearchResult> {
    let mode = query.mode.as_deref().unwrap_or("hybrid");
    let mut filter = query.filter.clone();
    filter.text = None;
    let (clause, values) = where_clause(&filter);
    // Passages of eligible sources and their notes, and of standalone notes when they count. A
    // passage's source is checked by its id (a lookup each), never by listing every eligible one.
    let whole = whole_library(&filter);
    let standalone = if whole { format!("OR (c.note_id IS NOT NULL AND n.source_id IS NULL) OR c.file_id IN ({INDEXED_FILES})") } else { String::new() };
    let owned = format!("(EXISTS (SELECT 1 FROM sources s {clause} AND s.id = coalesce(c.source_id, n.source_id)) {standalone})");
    let limit = filter.limit.unwrap_or(50).min(500);
    // A keyword list's passages, given the index's ranked matches as `m` (id, rank).
    let passages_from = |m: &str| {
        format!(
            "SELECT c.id, coalesce(c.source_id, n.source_id), c.note_id, c.file_id, c.embedded
             FROM {m} m JOIN chunks c ON c.id = m.id LEFT JOIN notes n ON n.id = c.note_id
             WHERE {owned} ORDER BY m.rank LIMIT {CANDIDATES}"
        )
    };
    let mut chunks: HashMap<i64, Candidate> = HashMap::new();
    let mut keyword_passages = 0;
    let mut semantic_passages = 0;
    // Quoted phrases rank the passages that have them as written first; the words still find
    // the rest (a phrase broken across a line or a hyphen, or said another way).
    let phrases = fts_phrases(&query.text);

    // The keyword lists: quoted phrases, the words as written and their stems.
    let passages = |table: &str, fts: Option<String>| -> Result<Vec<(i64, Owner, bool)>> {
        let Some(fts) = fts.filter(|_| mode != "semantic") else { return Ok(Vec::new()) };
        let mut args: Vec<Value> = vec![Value::Text(fts)];
        args.extend(values.iter().cloned());
        top_matches(db, table, &format!("bm25({table})"), &passages_from, &args, |r| {
            Ok((r.get::<_, i64>(0)?, owner(r.get(1)?, r.get(2)?, r.get(3)?), r.get::<_, bool>(4)?))
        })
    };
    let phrase_rows = passages("chunks_fts", phrases.clone())?;
    let word_rows = passages("chunks_fts", fts_any(&query.text))?;
    let stem_rows = passages("chunks_stem", crate::stem::query(&query.text))?;
    // Title, author, journal, tag and note matches lift a source even without passages: the
    // fields as written (the last word a prefix from two letters, so results follow typing)
    // and as stems. A source's fields come as one text, for how much of the query they have.
    let metadata_phrase = fts_any_prefix(&query.text, 2);
    let sources = |table: &str, fts: Option<String>| -> Result<Vec<(String, String, Option<String>, String)>> {
        let Some(fts) = fts else { return Ok(Vec::new()) };
        let mut args: Vec<Value> = vec![Value::Text(fts)];
        args.extend(values.iter().cloned());
        let sources_from = |m: &str| {
            format!(
                "SELECT s.id, s.title, s.short_title, coalesce(concat_ws(' ', f.title, f.creators, f.container, f.abstract, f.tags, f.notes, f.identifiers, f.plugins), '')
                 FROM {m} m JOIN sources s ON s.rowid = m.id LEFT JOIN sources_fts f ON f.rowid = s.rowid {clause} ORDER BY m.rank LIMIT {CANDIDATES}"
            )
        };
        let rank = format!("bm25({table}, 10.0, 6.0, 3.0, 2.0, 4.0, 1.0, 8.0, 3.0)");
        top_matches(db, table, &rank, &sources_from, &args, |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
    };
    let word_sources = sources("sources_fts", metadata_phrase.clone())?;
    let stem_sources = sources("sources_stem", crate::stem::query(&query.text))?;

    for (rank, (id, owner, embedded)) in phrase_rows.into_iter().enumerate() {
        // Above any passage that has the words only.
        chunks.insert(id, Candidate { owner, score: PHRASE_LIFT + 1.0 / (RRF_K + rank as f64 + 1.0), snippet: Snippet::Phrase, unembedded: !embedded });
    }
    // Two keyword lists fused: the words as written (which also takes the last word as a
    // prefix while typing) and their stems ("predicting" finds "prediction"). A passage with
    // the words as written has both credits, so a stem shared by other words ("medics",
    // "medical") does not outrank the word itself.
    let mut found: HashMap<i64, (f64, Owner, Snippet, bool)> = HashMap::new();
    for (rank, (id, owner, embedded)) in word_rows.into_iter().enumerate() {
        found.insert(id, (1.0 / (RRF_K + rank as f64 + 1.0), owner, Snippet::Words, embedded));
    }
    for (rank, (id, owner, embedded)) in stem_rows.into_iter().enumerate() {
        let score = STEM_WEIGHT / (RRF_K + rank as f64 + 1.0);
        found.entry(id).and_modify(|f| f.0 += score).or_insert((score, owner, Snippet::Stems, embedded));
    }
    for (id, (score, owner, snippet, embedded)) in found {
        keyword_passages += 1;
        chunks.entry(id).and_modify(|c| c.score += score).or_insert(Candidate { owner, score, snippet, unembedded: !embedded });
    }

    if mode != "keyword" {
        if let Some(vector) = vector {
            let mut statement = db
                .prepare(&format!(
                    "SELECT knn.rowid, coalesce(c.source_id, n.source_id), c.note_id, c.file_id
                     FROM (SELECT rowid, distance FROM chunk_vectors WHERE embedding MATCH ?1 AND k = {CANDIDATES}) knn
                     JOIN chunks c ON c.id = knn.rowid LEFT JOIN notes n ON n.id = c.note_id
                     WHERE (knn.distance <= {MAX_SEMANTIC_DISTANCE} OR knn.rowid IN (SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?2)
                            OR knn.rowid IN (SELECT rowid FROM chunks_stem WHERE chunks_stem MATCH ?3))
                       AND {owned}
                     ORDER BY knn.distance"
                ))
                .map_err(e)?;
            // Keyword passages keep their semantic credit at any distance; the rest must be close.
            // ?2 and ?3 must appear before the filter's unnumbered placeholders, which SQLite
            // numbers after the highest index seen so far.
            let keyword = fts_any(&query.text).unwrap_or_else(|| "\"\"".into());
            let stems = crate::stem::query(&query.text).unwrap_or_else(|| "\"\"".into());
            let mut args: Vec<Value> = vec![Value::Blob(vector_blob(vector)?), Value::Text(keyword), Value::Text(stems)];
            args.extend(values.iter().cloned());
            let rows = statement
                .query_map(params_from_iter(args.iter()), |r| Ok((r.get::<_, i64>(0)?, owner(r.get(1)?, r.get(2)?, r.get(3)?))))
                .map_err(e)?;
            for (rank, row) in rows.enumerate() {
                let (id, owner) = row.map_err(e)?;
                semantic_passages += 1;
                let rrf = 1.0 / (RRF_K + rank as f64 + 1.0);
                chunks
                    .entry(id)
                    .and_modify(|c| c.score += rrf)
                    .or_insert(Candidate { owner, score: rrf, snippet: Snippet::Related, unembedded: false });
            }
            // A passage with no embedding yet can't be found by meaning; rather than lose to
            // passages that get both credits, it counts its keyword rank for meaning too.
            for candidate in chunks.values_mut().filter(|c| c.unembedded) {
                candidate.score *= 2.0;
            }
        }
    }

    crate::cancel::check()?;
    let mut metadata: HashMap<String, f64> = HashMap::new();
    // Titles that are the query, or nearly: these rank above everything else.
    let mut title_matches: HashMap<String, f64> = HashMap::new();
    let wanted = normalized(&query.text);
    // The fields as written (with the typing prefix) and as stems; a source keeps its better rank.
    for rows in [word_sources, stem_sources] {
        for (rank, (id, title, short_title, fields)) in rows.into_iter().enumerate() {
            let closeness = std::iter::once(title).chain(short_title).map(|t| title_closeness(&wanted, &normalized(&t))).fold(0.0, f64::max);
            if closeness > 0.0 {
                title_matches.insert(id.clone(), closeness);
            }
            // Scaled by how much of the query the fields have (squared): a title or an author
            // that is the query lifts fully, an abstract sharing one word of a sentence barely.
            let lift = 2.0 / (RRF_K + rank as f64 + 1.0) * crate::stem::coverage(&fields, &query.text).powi(2);
            metadata.entry(id).and_modify(|m| *m = f64::max(*m, lift)).or_insert(lift);
        }
    }

    // File names lift files the way titles lift sources.
    let mut file_names: HashMap<String, f64> = HashMap::new();
    let words: Vec<String> = query.text.split_whitespace().filter(|w| w.chars().count() >= 2).map(|w| w.to_lowercase()).collect();
    if whole && !words.is_empty() {
        let like = words.iter().map(|_| "lower(f.name) LIKE ? ESCAPE '\\'").collect::<Vec<_>>().join(" AND ");
        let mut statement = db
            .prepare(&format!("SELECT f.id FROM linked_files f WHERE f.id IN ({INDEXED_FILES}) AND {like} ORDER BY length(f.name) LIMIT 50"))
            .map_err(e)?;
        let args: Vec<Value> = words.iter().map(|w| Value::Text(format!("%{}%", w.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")))).collect();
        let rows = statement.query_map(params_from_iter(args.iter()), |r| r.get::<_, String>(0)).map_err(e)?;
        for (rank, row) in rows.enumerate() {
            file_names.insert(row.map_err(e)?, 2.0 / (RRF_K + rank as f64 + 1.0));
        }
    }

    crate::cancel::check()?;
    let mut by_owner: HashMap<Owner, Vec<(i64, Candidate)>> = HashMap::new();
    for (id, candidate) in chunks {
        by_owner.entry(candidate.owner.clone()).or_default().push((id, candidate));
    }
    let mut ranked: Vec<(Owner, f64)> = by_owner
        .iter()
        .map(|(owner, list)| {
            let best = list.iter().map(|(_, c)| c.score).fold(0.0, f64::max);
            // A little credit for several matching passages, without letting long documents dominate.
            // Its best ten only, so a long document's many weak matches do not add up past a
            // passage that answers the query.
            let mut scores: Vec<f64> = list.iter().map(|(_, c)| c.score).collect();
            scores.sort_by(|a, b| b.total_cmp(a));
            let breadth = scores.iter().take(BREADTH_PASSAGES).sum::<f64>() * 0.15;
            let lift = match owner {
                Owner::Source(id) => metadata.get(id).copied().unwrap_or(0.0) + title_matches.get(id).copied().unwrap_or(0.0),
                Owner::File(id) => file_names.get(id).copied().unwrap_or(0.0),
                Owner::Note(_) => 0.0,
            };
            (owner.clone(), best + breadth + lift)
        })
        .collect();
    for (id, score) in &metadata {
        if !by_owner.contains_key(&Owner::Source(id.clone())) {
            ranked.push((Owner::Source(id.clone()), *score + title_matches.get(id).copied().unwrap_or(0.0)));
        }
    }
    for (id, score) in &file_names {
        if !by_owner.contains_key(&Owner::File(id.clone())) {
            ranked.push((Owner::File(id.clone()), *score));
        }
    }
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1));
    let (mut sources, rest): (Vec<_>, Vec<_>) = ranked.into_iter().partition(|(owner, _)| matches!(owner, Owner::Source(_)));
    let (mut files, mut notes): (Vec<_>, Vec<_>) = rest.into_iter().partition(|(owner, _)| matches!(owner, Owner::File(_)));
    sources.truncate(limit);
    notes.truncate(limit.min(10));
    files.truncate(limit.min(10));

    let per_source = query.passages_per_source.unwrap_or(3).min(20);
    let mut text_of = db
        // A document's passage (a linked folder's or the library's) is under a heading, a deck's on a slide: its anchor and text.
        .prepare("SELECT c.page, c.start_seconds, c.text, c.note_id, CASE WHEN c.kind = 'media-annotation' THEN c.section WHEN c.kind = 'caption' THEN 't=' || c.start_seconds WHEN (c.section LIKE 'heading:%' OR c.section LIKE 'slide:%') AND (c.file_id IS NOT NULL OR c.kind IN ('heading', 'paragraph')) THEN c.section END,
                  CASE WHEN (c.section LIKE 'heading:%' OR c.section LIKE 'slide:%') AND (c.file_id IS NOT NULL OR c.kind IN ('heading', 'paragraph')) THEN (SELECT h.text FROM chunks h WHERE h.kind = 'heading' AND h.section = c.section
                    AND ((c.file_id IS NOT NULL AND h.file_id = c.file_id) OR (c.file_id IS NULL AND h.source_id = c.source_id)) LIMIT 1) END, c.kind
                  FROM chunks c WHERE c.id = ?")
        .map_err(e)?;
    // Snippets marked by the keyword index, made for shown passages only.
    let mut marked = db.prepare("SELECT snippet(chunks_fts, 0, '[[', ']]', '…', 28) FROM chunks_fts WHERE chunks_fts MATCH ?1 AND rowid = ?2").map_err(e)?;
    let words = if mode != "semantic" { fts_any(&query.text) } else { None };
    let mut snippet_of = |id: i64, how: Snippet, text: &str| -> Result<String> {
        let fts = match how {
            Snippet::Phrase => phrases.as_deref(),
            Snippet::Words => words.as_deref(),
            Snippet::Stems => None,
            Snippet::Related => return Ok(excerpt(text, 220)),
        };
        if let Some(fts) = fts {
            let snippet: Option<String> = marked.query_row(rusqlite::params![fts, id], |r| r.get(0)).optional().map_err(e)?;
            if let Some(snippet) = snippet.filter(|s| how == Snippet::Phrase || s.contains("[[")) {
                return Ok(snippet);
            }
        }
        // Found by its stems only (or the words marked nothing): marked here, from its text.
        Ok(crate::stem::snippet(text, &query.text))
    };
    // The best passages of one hit; `skip_abstract` when the abstract already shows as a field.
    let mut passages_of = |owner: &Owner, skip_abstract: bool| -> Result<Vec<SearchPassage>> {
        let mut list = by_owner.remove(owner).unwrap_or_default();
        list.sort_by(|a, b| b.1.score.total_cmp(&a.1.score));
        let mut passages = Vec::new();
        for (id, candidate) in list {
            if passages.len() == per_source {
                break;
            }
            #[allow(clippy::type_complexity)]
            let (page, start_seconds, text, note_id, anchor, heading, kind): (Option<i64>, Option<f64>, String, Option<String>, Option<String>, Option<String>, Option<String>) = text_of
                .query_row([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))
                .map_err(e)?;
            // The abstract is the only passage with no place at all (a document's have a kind).
            if skip_abstract && note_id.is_none() && page.is_none() && start_seconds.is_none() && kind.is_none() {
                continue;
            }
            let related = candidate.snippet == Snippet::Related;
            let snippet = snippet_of(id, candidate.snippet, &text)?;
            passages.push(SearchPassage { id: id.to_string(), page, start_seconds, snippet, text, score: candidate.score, related, note_id, anchor, heading });
        }
        Ok(passages)
    };

    let mut hits = Vec::with_capacity(sources.len());
    let mut source_of = db.prepare(&format!("{} WHERE s.id = ?", select_sources())).map_err(e)?;
    let snippets = FIELDS
        .iter()
        .map(|(column, _)| {
            let tokens = if matches!(column, 3 | 5) { 28 } else { 16 };
            format!("snippet(sources_fts, {column}, '[[', ']]', '…', {tokens})")
        })
        .collect::<Vec<_>>()
        .join(", ");
    let mut fields_of = db
        .prepare(&format!(
            "SELECT {snippets} FROM sources_fts WHERE sources_fts MATCH ?1 AND rowid = (SELECT rowid FROM sources WHERE id = ?2)"
        ))
        .map_err(e)?;
    for (owner, score) in sources {
        let Owner::Source(source_id) = &owner else { continue };
        crate::cancel::check()?;
        let Some(source) = source_of.query_row([source_id], read_source).optional().map_err(e)? else { continue };
        let mut fields = Vec::new();
        if let (Some(phrase), true) = (&metadata_phrase, metadata.contains_key(source_id)) {
            let found = fields_of
                .query_row([phrase.as_str(), source_id.as_str()], |r| {
                    (0..FIELDS.len()).map(|i| r.get::<_, Option<String>>(i)).collect::<rusqlite::Result<Vec<_>>>()
                })
                .optional()
                .map_err(e)?
                .unwrap_or_default();
            for ((_, field), snippet) in FIELDS.iter().zip(found) {
                if let Some(snippet) = snippet.filter(|s| s.contains("[[")) {
                    fields.push(FieldMatch { field: (*field).into(), snippet });
                }
            }
        }
        // The abstract is also indexed as a passage, and notes are too; show each once.
        let abstract_shown = fields.iter().any(|f| f.field == "abstract");
        let passages = passages_of(&owner, abstract_shown)?;
        if passages.iter().any(|p| p.note_id.is_some()) {
            fields.retain(|f| f.field != "notes");
        }
        hits.push(SearchHit {
            metadata_match: metadata.contains_key(source_id),
            document_hash: source.file_hash().unwrap_or(source_id).to_string(),
            title: source.title().to_string(),
            source_id: source_id.clone(),
            score,
            source: Some(source),
            fields,
            passages,
        });
    }

    let mut title_of = db
        .prepare("SELECT title, (SELECT text FROM chunks WHERE note_id = notes.id ORDER BY seq LIMIT 1) FROM notes WHERE id = ?")
        .map_err(e)?;
    let mut note_hits = Vec::with_capacity(notes.len());
    for (owner, score) in notes {
        let Owner::Note(note_id) = &owner else { continue };
        let Some((title, first)) = title_of
            .query_row([note_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)))
            .optional()
            .map_err(e)?
        else {
            continue;
        };
        let title = if title.trim().is_empty() { excerpt(first.as_deref().unwrap_or("").lines().next().unwrap_or(""), 80) } else { title };
        note_hits.push(NoteHit { note_id: note_id.clone(), title, score, passages: passages_of(&owner, false)? });
    }
    let mut file_of = db
        .prepare("SELECT f.name, d.name || '/' || f.path FROM linked_files f JOIN linked_folders d ON d.id = f.folder_id WHERE f.id = ?")
        .map_err(e)?;
    let mut file_hits = Vec::with_capacity(files.len());
    for (owner, score) in files {
        let Owner::File(file_id) = &owner else { continue };
        let Some((name, path)) = file_of.query_row([file_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).optional().map_err(e)? else {
            continue;
        };
        file_hits.push(FileHit { file_id: file_id.clone(), name, path, score, name_match: file_names.contains_key(file_id), passages: passages_of(&owner, false)? });
    }
    Ok(SearchResult { hits, notes: note_hits, files: file_hits, semantic: vector.is_some() && mode != "keyword", keyword_passages, semantic_passages })
}

/// How far down a full-text index's own ranking a keyword list looks before it filters the
/// matches by scope. A common word matches a large part of a big library; ranking them in the
/// index alone and filtering only its best ones costs a fraction of filtering every match.
const WINDOW: usize = CANDIDATES * 4;
/// The `CANDIDATES` best matches of `table` for `args[0]` (its MATCH, `?1`) that `select`
/// keeps, best first. `select` is given the index's ranked matches as a table expression with
/// `id` and `rank` (`rank_sql` ascending, as bm25) and filters and orders them by `m.rank`.
/// It first takes the index's best `WINDOW`; when fewer than `CANDIDATES` of those pass and
/// the index has more, it filters every match, so the result is the same either way.
fn top_matches<T>(
    db: &Connection,
    table: &str,
    rank_sql: &str,
    select: &dyn Fn(&str) -> String,
    args: &[Value],
    map: impl Fn(&rusqlite::Row) -> rusqlite::Result<T>,
) -> Result<Vec<T>> {
    let matches = format!("FROM {table} WHERE {table} MATCH ?1");
    let ranked = format!("SELECT rowid AS id, {rank_sql} AS rank {matches}");
    let run = |from: String| -> Result<Vec<T>> {
        let mut statement = db.prepare(&select(&from)).map_err(e)?;
        let rows = statement.query_map(params_from_iter(args.iter()), &map).map_err(e)?;
        rows.collect::<rusqlite::Result<Vec<T>>>().map_err(e)
    };
    let found = run(format!("({ranked} ORDER BY rank LIMIT {WINDOW})"))?;
    if found.len() >= CANDIDATES {
        return Ok(found);
    }
    let more: bool = db
        .query_row(&format!("SELECT count(*) > {WINDOW} FROM (SELECT 1 {matches} LIMIT {})", WINDOW + 1), [&args[0]], |r| r.get(0))
        .map_err(e)?;
    if more { run(format!("({ranked})")) } else { Ok(found) }
}

/// Lowercase words, without punctuation or diacritics' marks, joined by single spaces.
fn normalized(text: &str) -> String {
    text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect::<Vec<_>>().join(" ")
}

/// How closely a title answers a query that names it: 1 for the same words, 0.5 when one
/// starts with the other at a word boundary ("Attention is all you need" for "Attention Is
/// All You Need: …"), 0.25 when the title contains the query as a phrase of three or more
/// words; 0 otherwise. Any of these outranks every passage score (at most a few hundredths).
fn title_closeness(query: &str, title: &str) -> f64 {
    if query.is_empty() || title.is_empty() {
        return 0.0;
    }
    if query == title {
        return 1.0;
    }
    let words = query.split(' ').count();
    let starts = |long: &str, short: &str| long.starts_with(short) && long.as_bytes().get(short.len()) == Some(&b' ');
    if words >= 2 && (starts(title, query) || (title.split(' ').count() >= 2 && starts(query, title))) {
        return 0.5;
    }
    if words >= 3 && format!(" {title} ").contains(&format!(" {query} ")) {
        return 0.25;
    }
    0.0
}

fn excerpt(text: &str, limit: usize) -> String {
    let clean: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() <= limit {
        return clean;
    }
    let cut: String = clean.chars().take(limit).collect();
    format!("{}…", cut.rsplit_once(' ').map(|(a, _)| a).unwrap_or(&cut))
}

#[cfg(test)]
pub(crate) mod tests_support {
    pub fn normalized(text: &str) -> String {
        super::normalized(text)
    }
    pub fn closeness(query: &str, title: &str) -> f64 {
        super::title_closeness(query, title)
    }
}
