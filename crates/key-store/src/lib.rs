// Workspace library database. One SQLite file holds sources (fixed bibliographic
// columns plus user JSON properties), collections, notes, annotations and the
// chunked text of documents and notes that full-text and vector search run over.
mod analysis;
pub mod databases;
pub mod cancel;
pub mod citation_keys;
mod filters;
mod graph;
mod identify;
mod linked;
pub use linked::hash_file as file_hash;
mod links;
pub mod note_links;
pub mod matching;
pub mod normalize;
pub mod changes;
pub mod formula;
pub mod formula_catalog;
mod formula_scope;
mod formula_values;
pub mod find;
mod openalex;
pub use openalex::item_type_of_work;
mod properties;
mod relations;
mod search;
pub mod stem;
mod tag_ops;
mod unchanged;
pub mod duplicates;
pub mod cleanup;
pub mod journal;
mod stamps;
pub mod refresh;
mod retractions;
pub mod tag_analysis;
pub mod tag_plan;
pub mod smart_query;
pub mod field_query;
pub mod web_references;
pub mod web_pages;
pub mod web_meta;
pub mod icons;
pub mod media;
pub mod pdf;
pub mod html_dom;
pub mod inbox;
pub mod inbox_fit;
pub mod reading;
pub mod ideas;
pub mod priority;
pub mod selection;
pub mod inbox_selection;
pub mod ingest;
pub mod structure;
pub mod ocr;
pub mod extracted;
pub mod full_text;
pub mod plugin_data;
pub mod plugin_store;
pub mod folder_import;
pub mod item_types;
pub mod parts;
pub mod rules;
pub mod annotations;
pub mod reanchor;
pub mod network;
pub mod automations;
pub use rusqlite;
pub use analysis::{CarriedAnalysis, CitationInput, DetectedSection, ReferenceInput, SourceAnalysis, SourceCitation, SourceReference};
pub use filters::{Filter, Suggestion};
pub use graph::{
    CitingSource, Grant, Institution, Keyword, MergeSuggestion, NamedCount, Person, PersonPage, Publisher, SourceGraph, SourcePerson, SourceTopic, Topic,
    TopicPage, TopicRef, Venue, VenuePage, WorkReference, name_key,
};
pub use identify::{
    ARXIV_DOI, BACKFILL_VERSION, BackfillStatus, DoiHit, Evidence, EvidenceLine, EvidencePage, FoundDoi, Identification, TitleCandidate, TitleContext, accept_title, arxiv_watermark, document_doi,
    find_dois, normalize_doi, plausible_title, push_title, tagged_values, title_candidates, title_similarity,
};
pub use openalex::{EnrichJob, abstract_text};
pub use properties::PropertyOption;
pub mod item_view;
pub use item_view::{ItemFact, cell_text};
pub use relations::{MapLink, MapNode, RelationMap, TagPage};
pub use linked::{LinkedDir, LinkedEntries, LinkedFile, LinkedFolder, MAX_PDF_BYTES, MAX_TEXT_BYTES, SyncReport, file_kind};
pub use links::{Canvas, CanvasSummary, HighlightUse, ItemLinks, ItemRef, Link, LinkEnd, LinkInput, LinkTarget, note_title};
pub use journal::{BatchEdit, JournalEntry, JournalState, Operation, journal_row_table, unjournaled};
pub use retractions::{Notice, notice_for};
pub use tag_ops::{SourceTags, TagOperation, TagProperty, TagReplace, TagResult, TagSnapshot};
pub use search::{FileHit, NoteHit, SearchHit, SearchPassage, SearchQuery, SearchResult};

use rusqlite::{Connection, OptionalExtension, Row, params, params_from_iter, types::Value};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, Once},
    time::{SystemTime, UNIX_EPOCH},
};

pub type Result<T> = std::result::Result<T, String>;
pub const EMBEDDING_DIMENSIONS: usize = 768;
/// A note's new passages get their vectors once it has been left alone this long, so
/// typing does not re-embed a paragraph every few seconds. Keyword search is immediate.
pub const NOTE_SETTLE_MS: i64 = 30_000;
/// Passages without a vector that are ready for one (`?1`: notes edited before this time).
/// Sources still in the pipeline are embedded there instead.
const AWAITING_VECTOR: &str = "FROM chunks c
     LEFT JOIN sources s ON s.id = c.source_id
     LEFT JOIN notes n ON n.id = c.note_id
     LEFT JOIN sources ns ON ns.id = n.source_id
     LEFT JOIN linked_files lf ON lf.id = c.file_id
     WHERE c.embedded = 0 AND (s.index_status IN ('ready', 'no_text', 'missing') OR n.updated_at <= ?1 OR c.file_id IS NOT NULL)";
const MIGRATIONS: &[&str] = &[
    include_str!("migrations/001_initial.sql"),
    include_str!("migrations/002_properties.sql"),
    include_str!("migrations/003_embedded.sql"),
    include_str!("migrations/004_analysis.sql"),
    include_str!("migrations/005_citations.sql"),
    include_str!("migrations/006_note_passages.sql"),
    include_str!("migrations/007_links_canvases.sql"),
    include_str!("migrations/008_pages.sql"),
    include_str!("migrations/009_linked_folders.sql"),
    include_str!("migrations/010_metadata_graph.sql"),
    include_str!("migrations/011_library_hygiene.sql"),
    include_str!("migrations/012_match_keys.sql"),
    include_str!("migrations/013_documents.sql"),
    include_str!("migrations/014_library_documents.sql"),
    include_str!("migrations/015_databases.sql"),
    include_str!("migrations/016_database_link_columns.sql"),
    include_str!("migrations/017_database_row_search.sql"),
    include_str!("migrations/018_database_row_parents.sql"),
    include_str!("migrations/019_database_bound_title_search.sql"),
    include_str!("migrations/020_database_parent_fk_index.sql"),
    include_str!("migrations/021_database_auto_add.sql"),
    include_str!("migrations/022_plugin_data.sql"),
    include_str!("migrations/023_database_cell_history.sql"),
    include_str!("migrations/024_stemmed_search.sql"),
    include_str!("migrations/025_section_version.sql"),
    include_str!("migrations/026_journal_actor.sql"),
    include_str!("migrations/027_annotation_columns.sql"),
    include_str!("migrations/028_original_title.sql"),
    include_str!("migrations/029_history.sql"),
    include_str!("migrations/030_annotation_color_trim.sql"),
];
/// A migration's SQL without its `ALTER TABLE t ADD COLUMN c` lines whose column is already
/// there (SQLite has no `IF NOT EXISTS` for columns): a library whose version was set back
/// (an older build's, or a test's) runs the later migrations again.
fn without_added_columns(db: &Connection, sql: &str) -> Result<String> {
    let mut out = String::with_capacity(sql.len());
    for line in sql.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        if let ["ALTER", "TABLE", table, "ADD", "COLUMN", column, ..] = words.as_slice() {
            let exists: bool = db
                .query_row("SELECT count(*) > 0 FROM pragma_table_info(?1) WHERE name = ?2", params![table, column], |r| r.get(0))
                .map_err(e)?;
            if exists {
                continue;
            }
        }
        out.push_str(line);
        out.push('\n');
    }
    Ok(out)
}
/// The migration after which existing sources are linked to the new people and venue tables.
const GRAPH_MIGRATION: usize = 10;

/// Bibliographic columns accepted by `SourceInput` and returned on `Source`, in the
/// order of the table. Kept in one list so inserts, patches and reads cannot drift.
const TEXT_FIELDS: &[(&str, &str)] = &[
    ("itemType", "item_type"),
    ("title", "title"),
    ("shortTitle", "short_title"),
    ("originalTitle", "original_title"),
    ("date", "date"),
    ("containerTitle", "container_title"),
    ("containerShort", "container_short"),
    ("volume", "volume"),
    ("issue", "issue"),
    ("pages", "pages"),
    ("edition", "edition"),
    ("series", "series"),
    ("publisher", "publisher"),
    ("place", "place"),
    ("institution", "institution"),
    ("genre", "genre"),
    ("doi", "doi"),
    ("isbn", "isbn"),
    ("issn", "issn"),
    ("pmid", "pmid"),
    ("pmcid", "pmcid"),
    ("arxivId", "arxiv_id"),
    ("url", "url"),
    ("accessed", "accessed"),
    ("abstract", "abstract"),
    ("language", "language"),
    ("rights", "rights"),
    ("citationKey", "citation_key"),
    ("extra", "extra"),
    ("readState", "read_state"),
    ("filePath", "file_path"),
    ("fileHash", "file_hash"),
    ("mime", "mime"),
    // From OpenAlex (see openalex.rs); `venueId` and `publisherId` link to their tables.
    ("openalexId", "openalex_id"),
    ("workType", "work_type"),
    ("oaStatus", "oa_status"),
    ("oaUrl", "oa_url"),
    ("enrichStatus", "enrich_status"),
    ("enrichError", "enrich_error"),
    ("venueId", "venue_id"),
    ("publisherId", "publisher_id"),
    // Retraction and correction notices (retractions.rs) and hand-edited fields (journal.rs).
    ("retractionKind", "retraction_kind"),
    ("retractionNotice", "retraction_notice"),
    ("retractionDate", "retraction_date"),
    ("editedFields", "edited_fields"),
    // A newspaper article's section; a program's or dataset's version (migration 025).
    ("section", "section"),
    ("version", "version"),
];
const NUMBER_FIELDS: &[(&str, &str)] = &[
    ("year", "year"),
    ("durationSeconds", "duration_seconds"),
    ("fileSize", "file_size"),
    ("pageCount", "page_count"),
    ("retracted", "retracted"),
    ("citedByCount", "cited_by_count"),
    ("fwci", "fwci"),
    ("metricsAt", "metrics_at"),
    ("enrichedAt", "enriched_at"),
    ("retractionCheckedAt", "retraction_checked_at"),
    ("retractionFlaggedAt", "retraction_flagged_at"),
    ("retractionDismissed", "retraction_dismissed"),
];
/// Fields only the store writes: a patch naming them is ignored.
const DERIVED_FIELDS: &[&str] = &[
    "venueId", "publisherId", "enrichStatus", "enrichError", "enrichedAt", "metricsAt", "retractionKind", "retractionNotice", "retractionDate", "editedFields",
    "retractionCheckedAt", "retractionFlaggedAt", "retractionDismissed",
];
/// A source that can only be looked up by its title: no identifier, a title long enough to
/// search for, and at least one creator to hold a match against.
const TITLE_LOOKUP: &str = "trashed_at IS NULL AND coalesce(nullif(doi, ''), nullif(pmid, ''), nullif(openalex_id, '')) IS NULL
     AND length(trim(coalesce(title, ''))) >= 12 AND coalesce(creators, '[]') NOT IN ('[]', '')";
const QUEUE_TITLE_LOOKUP: &str = "UPDATE sources SET enrich_status = 'pending' WHERE id = ? AND enrich_status IS NULL AND trashed_at IS NULL
     AND coalesce(nullif(doi, ''), nullif(pmid, ''), nullif(openalex_id, '')) IS NULL
     AND length(trim(coalesce(title, ''))) >= 12 AND coalesce(creators, '[]') NOT IN ('[]', '')";
/// Identifiers a source can be looked up by; a new one queues the lookup.
const LOOKUP_FIELDS: &[&str] = &["doi", "pmid", "openalexId"];

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Creator {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub family: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub given: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub literal: Option<String>,
    #[serde(default = "author_role")]
    pub role: String,
    /// The person this creator is (see graph.rs); filled when read, never stored in the JSON.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub person_id: Option<String>,
}
fn author_role() -> String {
    "author".into()
}
impl Creator {
    pub fn display(&self) -> String {
        match (&self.family, &self.given, &self.literal) {
            (_, _, Some(literal)) => literal.clone(),
            (Some(family), Some(given), _) => format!("{family}, {given}"),
            (Some(family), None, _) => family.clone(),
            (None, Some(given), _) => given.clone(),
            _ => String::new(),
        }
    }
}

/// A full source row. Bibliographic fields are flattened into `fields` so the
/// renderer receives one flat camelCase object.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    pub kind: String,
    pub creators: Vec<Creator>,
    pub tags: Vec<String>,
    pub properties: Map<String, Json>,
    pub collections: Vec<String>,
    pub starred: bool,
    pub index_status: String,
    pub index_error: Option<String>,
    pub indexed_chunks: i64,
    pub index_total: i64,
    pub origin: Option<String>,
    pub origin_key: Option<String>,
    pub added_at: i64,
    pub updated_at: i64,
    pub trashed_at: Option<i64>,
    pub note_count: i64,
    pub annotation_count: i64,
    /// The page header: `icon`, `cover`.
    #[serde(default)]
    pub appearance: Map<String, Json>,
    #[serde(flatten)]
    pub fields: Map<String, Json>,
}
impl Source {
    pub fn field(&self, name: &str) -> Option<&str> {
        self.fields.get(name).and_then(Json::as_str)
    }
    pub fn title(&self) -> &str {
        self.field("title").unwrap_or("")
    }
    pub fn file_path(&self) -> Option<PathBuf> {
        self.field("filePath").map(PathBuf::from)
    }
    pub fn file_hash(&self) -> Option<&str> {
        self.field("fileHash")
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInput {
    pub kind: String,
    #[serde(default)]
    pub creators: Vec<Creator>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub properties: Map<String, Json>,
    #[serde(default)]
    pub collections: Vec<String>,
    #[serde(default)]
    pub origin: Option<String>,
    #[serde(default)]
    pub origin_key: Option<String>,
    #[serde(default)]
    pub added_at: Option<i64>,
    #[serde(default)]
    pub index_status: Option<String>,
    #[serde(flatten)]
    pub fields: Map<String, Json>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListQuery {
    #[serde(default)]
    pub collection_id: Option<String>,
    #[serde(default)]
    pub tag: Option<String>,
    /// Only `tag` itself, not the tags under it in the tag tree.
    #[serde(default)]
    pub tag_exact: bool,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub item_type: Option<String>,
    /// all | trashed | starred | unfiled | attention | indexing | ready | open
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub ids: Option<Vec<String>>,
    /// Matches title, creators, container, abstract, tags, notes and identifiers.
    #[serde(default)]
    pub text: Option<String>,
    /// Filters picked from search suggestions; all must match.
    #[serde(default)]
    pub filters: Vec<Filter>,
    /// Filters typed as in the search field (`journal:lancet`, `author:smith`, `year:2015..2020`,
    /// `-tag:draft`, `has:pdf`, `oa:gold OR oa:green`): added to `filters`; the words that are
    /// not a filter are searched as `text`.
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub year_from: Option<i64>,
    #[serde(default)]
    pub year_to: Option<i64>,
    /// title | year | added | updated | creator | container
    #[serde(default)]
    pub sort: Option<String>,
    #[serde(default)]
    pub descending: bool,
    /// Sort levels, first one wins; replaces `sort`/`descending` when given.
    #[serde(default)]
    pub sorts: Vec<SortKey>,
    /// A sort field (`property:<name>`, `year`, `type` …) to group rows by: they come
    /// ordered by it first, and the page lists the groups.
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub offset: usize,
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SortKey {
    pub field: String,
    #[serde(default)]
    pub descending: bool,
}

fn sort_expression(field: &str) -> String {
    // `property:<name>` sorts by a typed property; the name is quoted into a JSON path.
    if let Some(name) = field.strip_prefix("property:") {
        return formula::property_sql(name);
    }
    // `plugin:<plugin id>#<field>` sorts by a queryable plugin field.
    if let Some(key) = field.strip_prefix("plugin:") {
        return plugin_data::query::field_sql(key);
    }
    match field {
        "title" => "s.title COLLATE NOCASE",
        "year" => "s.year",
        "updated" => "s.updated_at",
        "creator" => "json_extract(s.creators, '$[0].family') COLLATE NOCASE",
        "container" => "s.container_title COLLATE NOCASE",
        "type" => "s.item_type",
        "citations" => "s.cited_by_count",
        "kind" => "s.kind",
        "pages" => "s.page_count",
        "citationKey" => "s.citation_key COLLATE NOCASE",
        "status" => "CASE coalesce(nullif(s.read_state, ''), 'unread') WHEN 'unread' THEN 0 WHEN 'reading' THEN 1 ELSE 2 END",
        "lastRead" => reading::LAST_READ_SQL,
        "progress" => reading::PROGRESS_SQL,
        _ => "s.added_at",
    }
    .into()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourcePage {
    pub items: Vec<Source>,
    pub total: usize,
    pub next_offset: Option<usize>,
    pub counts: Counts,
    /// With `group`: the view's groups in order, with their sizes (rows carry `groupValue`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<Group>,
}

/// One group of a grouped list: the value its rows share, and how many there are.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Group {
    pub value: Json,
    pub count: usize,
}

/// A SQL value as JSON (a group's value).
fn sql_json(value: rusqlite::types::ValueRef<'_>) -> Json {
    use rusqlite::types::ValueRef;
    match value {
        ValueRef::Null => Json::Null,
        ValueRef::Integer(n) => Json::from(n),
        ValueRef::Real(f) => serde_json::Number::from_f64(f).map_or(Json::Null, Json::Number),
        ValueRef::Text(t) => Json::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(_) => Json::Null,
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub all: i64,
    pub trashed: i64,
    pub starred: i64,
    pub unfiled: i64,
    pub ready: i64,
    pub indexing: i64,
    pub attention: i64,
    /// Flagged as retracted and not dismissed.
    #[serde(default)]
    pub retracted: i64,
    /// Queued to read, and read at some point (reading.rs).
    #[serde(default)]
    pub to_read: i64,
    #[serde(default)]
    pub recent: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub parent_id: Option<String>,
    pub name: String,
    pub position: i64,
    pub source_count: i64,
    pub origin_key: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub source_id: Option<String>,
    pub title: String,
    pub body: String,
    pub origin_key: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    /// Standard fields under a source's camelCase keys (`creators`, `year`, `url` ...).
    #[serde(default)]
    pub fields: Map<String, Json>,
    /// The user's own properties, as on a source.
    #[serde(default)]
    pub properties: Map<String, Json>,
    /// The page header: `icon`, `cover` (`{ kind: color|gradient|image, value }`).
    #[serde(default)]
    pub appearance: Map<String, Json>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Facet {
    pub value: String,
    pub count: i64,
    /// The item it names, where it has one (a journal's venue, an author's person).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Facets {
    pub tags: Vec<Facet>,
    pub item_types: Vec<Facet>,
    pub kinds: Vec<Facet>,
    pub years: Vec<Facet>,
    /// Journals, books and conferences (container titles), most sources first.
    #[serde(default)]
    pub journals: Vec<Facet>,
    /// Authors (identified people), most sources first.
    #[serde(default)]
    pub authors: Vec<Facet>,
}

/// A chunk of extracted text. `embedding` is optional so text can be searchable
/// by keyword before the embedding model is available.
#[derive(Clone, Debug, Default)]
pub struct ChunkInput {
    pub page: Option<i64>,
    pub start_seconds: Option<f64>,
    pub text: String,
    pub rects: Vec<[u16; 4]>,
    pub embedding: Option<Vec<f32>>,
    /// The layout block it came from (paragraph, list, table …) and the heading above it.
    pub kind: Option<String>,
    pub section: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Passage {
    pub id: String,
    pub source_id: String,
    pub document_hash: String,
    pub page: i64,
    pub text: String,
    pub target_text: String,
    pub rects: Vec<[u16; 4]>,
}

#[derive(Clone)]
pub struct Store {
    root: PathBuf,
    /// The one writer, handed out by class (priority.rs): a user's edit goes before the
    /// indexer's next transaction.
    conn: Arc<priority::PriorityPool<Connection>>,
    /// Read-only connections for lists and search, so they never wait behind the
    /// indexer's writes on `conn` (WAL lets readers run alongside a writer), nor behind
    /// one another's long queries (a duplicate recount).
    reader: Arc<priority::PriorityPool<Connection>>,
    /// The duplicate matcher's index of the library (duplicates.rs), rebuilt when it changed.
    duplicates: Arc<Mutex<duplicates::Cache>>,
    /// Sources a read worked out because their stored formula values were stale: the
    /// formula worker stores these first (formula_values.rs).
    formula_first: Arc<Mutex<Vec<String>>>,
    /// What the last tag analysis found, so the next one redoes only what changed.
    tag_analysis: Arc<Mutex<tag_analysis::AnalysisCache>>,
    /// Status answers kept until the database changes (unchanged.rs).
    unchanged: Arc<unchanged::Unchanged>,
}

/// Read-only connections: a user's list or search never waits for one background query.
const READERS: usize = 3;
/// Rows a bulk write commits at once before it lets a waiting user action have the writer
/// (a few milliseconds of work each).
pub(crate) const WRITE_BATCH: usize = 200;

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn new_id() -> String {
    use sha2::{Digest, Sha256};
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let seed = format!("{}:{}:{n}:{:?}", now_ms(), std::process::id(), std::thread::current().id());
    let digest = Sha256::digest(seed.as_bytes());
    digest[..12].iter().map(|b| format!("{b:02x}")).collect()
}

fn register_vector_extension() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // sqlite-vec registers itself on every connection opened after this call.
        #[allow(clippy::missing_transmute_annotations)]
        unsafe {
            rusqlite::ffi::sqlite3_auto_extension(Some(std::mem::transmute(
                sqlite_vec::sqlite3_vec_init as *const (),
            )));
        }
    });
}

fn e<E: std::fmt::Display>(error: E) -> String {
    error.to_string()
}

/// Operations in one write from which it counts as a bulk write (`bulk_write_begin`).
pub(crate) const BULK_OPS: usize = 100;
/// The writer's page cache during a bulk write (KiB): its pages stay in memory instead of
/// spilling to the WAL mid-transaction and being read back.
const BULK_CACHE_KIB: i64 = 32 * 1024;
/// The writer's usual page cache (SQLite's default, 2 MiB) and WAL checkpoint threshold.
const USUAL_CACHE_KIB: i64 = 2000;
const USUAL_AUTOCHECKPOINT: i64 = 1000;

/// Inside a bulk write's transaction, on the writer: a larger page cache, and no checkpoint
/// when it commits (`Store::bulk_write_end` runs one in the background instead).
pub(crate) fn bulk_write_begin(db: &Connection) -> Result<()> {
    db.execute_batch(&format!("PRAGMA cache_size=-{BULK_CACHE_KIB}; PRAGMA wal_autocheckpoint=0;")).map_err(e)
}

impl Store {
    /// After a bulk write (committed or not): the writer's usual settings again, and a passive
    /// WAL checkpoint on a connection of its own at background priority, so the next write does
    /// not wait for it and readers and writers are never blocked by it.
    pub(crate) fn bulk_write_end(&self) {
        if let Ok(db) = self.db() {
            let _ = db.execute_batch(&format!("PRAGMA cache_size=-{USUAL_CACHE_KIB}; PRAGMA wal_autocheckpoint={USUAL_AUTOCHECKPOINT};"));
        }
        checkpoint_later(self.root.join("key.db"));
    }
}

/// One background checkpointer per process; a request while it runs makes it go once more.
fn checkpoint_later(path: PathBuf) {
    use std::sync::atomic::{AtomicU8, Ordering};
    // 0 idle, 1 running, 2 running and asked again.
    static STATE: AtomicU8 = AtomicU8::new(0);
    loop {
        match STATE.load(Ordering::Acquire) {
            0 if STATE.compare_exchange(0, 1, Ordering::AcqRel, Ordering::Acquire).is_ok() => break,
            1 if STATE.compare_exchange(1, 2, Ordering::AcqRel, Ordering::Acquire).is_ok() => return,
            2 => return,
            _ => continue,
        }
    }
    let spawned = std::thread::Builder::new().name("key-wal-checkpoint".into()).spawn(move || {
        priority::set_thread_class(priority::Class::Background);
        loop {
            // A moment's pause: a paste in batches commits the next one first.
            std::thread::sleep(std::time::Duration::from_millis(250));
            if let Ok(conn) = Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX) {
                let _ = conn.execute_batch("PRAGMA busy_timeout=1000;");
                let _ = conn.query_row("PRAGMA wal_checkpoint(PASSIVE)", [], |_| Ok(()));
            }
            if STATE.compare_exchange(1, 0, Ordering::AcqRel, Ordering::Acquire).is_ok() {
                return;
            }
            STATE.store(1, Ordering::Release);
        }
    });
    if spawned.is_err() {
        STATE.store(0, Ordering::Release);
    }
}

impl Store {
    /// Opens (and creates or migrates) `<dir>/key.db`.
    pub fn open(dir: impl AsRef<Path>) -> Result<Self> {
        register_vector_extension();
        let root = dir.as_ref().to_path_buf();
        std::fs::create_dir_all(&root).map_err(e)?;
        // SQLite's own message names no file: say which one could not be opened.
        let conn = Connection::open(root.join("key.db")).map_err(|error| format!("{error}: {}", root.join("key.db").display()))?;
        // temp_store=MEMORY: the writer's statement journals (each write statement with
        // triggers inside a transaction keeps one) stay in memory instead of a temp file; a
        // database paste spent about a quarter of its time writing them out.
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA temp_store=MEMORY;",
        )
        .map_err(e)?;
        // Big batches (a database paste, an import) reuse each statement instead of parsing it
        // again per row; the default 16 is too few for one database apply's statements.
        conn.set_prepared_statement_cache_capacity(128);
        duplicates::register(&conn)?;
        find::register_database_subject_titles(&conn)?;
        let version = conn
            .query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
            .map_err(e)? as usize;
        for (index, sql) in MIGRATIONS.iter().enumerate().skip(version) {
            let tx = conn.unchecked_transaction().map_err(e)?;
            tx.execute_batch(&without_added_columns(&tx, sql)?).map_err(|error| format!("migration {}: {error}", index + 1))?;
            if index + 1 == GRAPH_MIGRATION {
                graph::backfill(&tx)
                    .and_then(|()| properties::backfill_choices(&tx))
                    .map_err(|error| format!("migration {}: {error}", index + 1))?;
            }
            tx.execute_batch(&format!("PRAGMA user_version = {}", index + 1)).map_err(e)?;
            tx.commit().map_err(e)?;
        }
        citation_keys::ensure_schema(&conn)?;
        inbox::ensure_schema(&conn)?;
        reading::ensure_schema(&conn)?;
        structure::ensure_schema(&conn)?;
        ocr::ensure_schema(&conn)?;
        extracted::ensure_schema(&conn)?;
        // The indexing queue's order (`pending_sources`) read from an index alone: without it
        // every pick of the next source read every waiting row of a large library.
        conn.execute_batch("CREATE INDEX IF NOT EXISTS sources_index_queue ON sources(index_status, trashed_at, file_size, added_at, file_path, id)").map_err(e)?;
        // The lookup queue's order (`next_enrichment`) the same way, newest first per status,
        // with what it filters on: sources waiting to retry are passed over in the index alone.
        conn.execute_batch("CREATE INDEX IF NOT EXISTS sources_enrich_waiting ON sources(enrich_status, added_at, trashed_at, enrich_after)").map_err(e)?;
        // The library fingerprint's latest edit and trashed count (`library_fingerprint`, which
        // the key and export watchers read after each write) from indexes, where they read
        // every source: at 50,000 sources and a backfill writing every few seconds, over 1 % of
        // a core.
        conn.execute_batch(
            "CREATE INDEX IF NOT EXISTS sources_updated ON sources(updated_at);
             CREATE INDEX IF NOT EXISTS sources_trashed ON sources(trashed_at) WHERE trashed_at IS NOT NULL;",
        )
        .map_err(e)?;
        // The identification backfill's pick and count from a partial index of what is left.
        identify::ensure_schema(&conn)?;
        full_text::ensure_schema(&conn)?;
        plugin_data::searchable::ensure_schema(&conn)?;
        databases::ensure_row_search_trigger(&conn)?;
        graph::ensure_people_index(&conn)?;
        changes::ensure_schema(&conn)?;
        ingest::ensure_schema(&conn)?;
        formula::register(&conn)?;
        formula_values::ensure_schema(&conn)?;
        icons::ensure_schema(&conn)?;
        plugin_data::on_open(&conn)?;
        // Once: sources the library already has with a title and authors but no identifier
        // join the lookups, behind everything else. Only which sources those are is noted
        // here (the last row id now); marking them is `maintain_after_open`'s, in batches, so
        // a large library's window answers at once. A new library has none.
        if conn.query_row("SELECT 1 FROM meta WHERE key IN ('titleLookupBackfill', 'titleLookupBackfillUpTo')", [], |_| Ok(())).optional().map_err(e)?.is_none() {
            let last: Option<i64> = conn.query_row("SELECT max(rowid) FROM sources", [], |r| r.get(0)).map_err(e)?;
            match last {
                Some(last) => conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('titleLookupBackfillUpTo', ?1)", [last.to_string()]).map_err(e)?,
                None => conn.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('titleLookupBackfill', '1')", []).map_err(e)?,
            };
        }
        let readers = (0..READERS)
            .map(|_| {
                let reader = Connection::open(root.join("key.db")).map_err(|error| format!("{error}: {}", root.join("key.db").display()))?;
                reader.set_prepared_statement_cache_capacity(128);
                formula::register(&reader)?;
                duplicates::register(&reader)?;
                find::register_database_subject_titles(&reader)?;
                cancel::install(&reader);
                reader.execute_batch("PRAGMA query_only=1; PRAGMA busy_timeout=5000;").map_err(e)?;
                Ok(reader)
            })
            .collect::<Result<Vec<_>>>()?;
        let unchanged = Arc::new(unchanged::Unchanged::open(&root.join("key.db"))?);
        Ok(Self { root, conn: Arc::new(priority::PriorityPool::single(conn)), reader: Arc::new(priority::PriorityPool::new(readers)), duplicates: Default::default(), formula_first: Default::default(), tag_analysis: Default::default(), unchanged })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn db(&self) -> Result<priority::Guard<'_, Connection>> {
        self.conn.lock()
    }

    fn read(&self) -> Result<priority::Guard<'_, Connection>> {
        self.reader.lock()
    }

    /// A plugin crate's own tables in the workspace database (docs/architecture/plugin-packages.md,
    /// "Data"): the crate creates them with its own `ensure_schema` and keeps its rows through
    /// this; it never reads or writes the library's tables here, only through the store's API.
    pub fn plugin_tables<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let db = self.db()?;
        f(&db)
    }

    /// A stored setting: a pure read, so on a reader (the sidebar's layout must not wait
    /// behind an import holding the writer). Writes commit before they answer, so a reader
    /// sees every `set_meta` that returned.
    pub fn meta(&self, key: &str) -> Result<Option<String>> {
        self.read()?
            .query_row("SELECT value FROM meta WHERE key = ?", [key], |r| r.get(0))
            .optional()
            .map_err(e)
    }
    pub fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        self.db()?
            .execute(
                "INSERT INTO meta(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, value],
            )
            .map(|_| ())
            .map_err(e)
    }

    /// One-time and routine upkeep that `open` leaves for later, so the host answers before it
    /// ran: the title-lookup backfill's marking, and trimming the duplicate index's change log.
    /// Run once after open, on a background thread: each step is a short write with a pause
    /// for user actions between (`yield_if_needed`), and a step cut short is redone next time.
    /// Answers how many sources joined the lookups (the lookup worker wakes for them).
    pub fn maintain_after_open(&self) -> Result<usize> {
        const ROWS: i64 = 2000;
        let mut marked = 0;
        if let Some(last) = self.meta("titleLookupBackfillUpTo")?.and_then(|v| v.parse::<i64>().ok()) {
            let mut after = 0;
            while after < last {
                let to = (after + ROWS).min(last);
                marked += self
                    .db()?
                    .execute(&format!("UPDATE sources SET enrich_status = 'backfill' WHERE rowid > ?1 AND rowid <= ?2 AND enrich_status IS NULL AND {TITLE_LOOKUP}"), params![after, to])
                    .map_err(e)?;
                after = to;
                priority::yield_if_needed();
            }
            let db = self.db()?;
            let tx = db.unchecked_transaction().map_err(e)?;
            tx.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('titleLookupBackfill', '1')", []).map_err(e)?;
            tx.execute("DELETE FROM meta WHERE key = 'titleLookupBackfillUpTo'", []).map_err(e)?;
            tx.commit().map_err(e)?;
        }
        // The change log only serves the duplicate index (duplicates.rs), which rebuilds when
        // it lags further: the oldest rows past the last 20,000 go, a batch at a time.
        let keep_from: Option<i64> = self.read()?.query_row("SELECT max(seq) - 20000 FROM source_key_changes", [], |r| r.get(0)).map_err(e)?;
        if let Some(keep_from) = keep_from {
            loop {
                let gone = self
                    .db()?
                    .execute("DELETE FROM source_key_changes WHERE seq IN (SELECT seq FROM source_key_changes WHERE seq <= ?1 ORDER BY seq LIMIT ?2)", params![keep_from, ROWS * 5])
                    .map_err(e)?;
                if gone == 0 {
                    break;
                }
                priority::yield_if_needed();
            }
        }
        Ok(marked)
    }

    // ── Sources ─────────────────────────────────────────────

    pub fn insert_source(&self, input: SourceInput) -> Result<Source> {
        let id = new_id();
        let now = now_ms();
        {
            let db = self.db()?;
            let tx = db.unchecked_transaction().map_err(e)?;
            insert_source_row(&tx, &id, &input, now)?;
            for collection in &input.collections {
                tx.execute(
                    "INSERT OR IGNORE INTO source_collections(source_id, collection_id) VALUES (?1, ?2)",
                    params![id, collection],
                )
                .map_err(e)?;
            }
            sync_graph(&tx, &id, None)?;
            refresh_fts(&tx, &id)?;
            tx.commit().map_err(e)?;
        }
        self.source(&id)?.ok_or_else(|| "Source was not saved".into())
    }

    /// Inserts or updates many sources (importers, Inbox adds). Returns ids in input order.
    ///
    /// Written `WRITE_BATCH` at a time, each batch its own transaction with a pause for user
    /// actions between (`yield_if_needed`), so a click never waits for a whole import. An
    /// input with an `origin` and `originKey` updates the source that has them, including one
    /// an earlier batch of the same call wrote (committed by then), so the call stays
    /// idempotent. A call cut short (a crash) keeps the batches it committed: importers redo
    /// by origin key (EndNote, Zotero) or by their duplicate check (BibTeX, the Inbox), and an
    /// import's journal entry is written after its last batch.
    pub fn insert_sources(&self, inputs: Vec<SourceInput>) -> Result<Vec<String>> {
        let mut ids = Vec::with_capacity(inputs.len());
        for (batch, list) in inputs.chunks(WRITE_BATCH).enumerate() {
            if batch > 0 {
                priority::yield_if_needed();
            }
            ids.extend(self.insert_sources_batch(list)?);
        }
        Ok(ids)
    }

    fn insert_sources_batch(&self, inputs: &[SourceInput]) -> Result<Vec<String>> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let now = now_ms();
        // People new to the library get their merge suggestions once per batch, at its end.
        let ids = graph::with_batched_suggestions(&tx, || {
        let mut ids = Vec::with_capacity(inputs.len());
        for input in inputs {
            let existing: Option<String> = match (&input.origin, &input.origin_key) {
                (Some(origin), Some(key)) => tx
                    .query_row(
                        "SELECT id FROM sources WHERE origin = ?1 AND origin_key = ?2",
                        params![origin, key],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(e)?,
                _ => None,
            };
            let id = match existing {
                Some(id) => {
                    let mut patch = input_patch(input);
                    patch_source_row(&tx, &id, &patch, now)?;
                    let keys: Vec<String> = patch.keys().cloned().collect();
                    patch.extend(rules::run(&tx, &id, Some(&keys), None)?);
                    sync_graph(&tx, &id, Some(&patch))?;
                    id
                }
                None => {
                    let id = new_id();
                    insert_source_row(&tx, &id, input, now)?;
                    sync_graph(&tx, &id, None)?;
                    id
                }
            };
            for collection in &input.collections {
                tx.execute(
                    "INSERT OR IGNORE INTO source_collections(source_id, collection_id) VALUES (?1, ?2)",
                    params![id, collection],
                )
                .map_err(e)?;
            }
            refresh_fts(&tx, &id)?;
            ids.push(id);
        }
        Ok(ids)
        })?;
        tx.commit().map_err(e)?;
        Ok(ids)
    }

    /// Applies a camelCase JSON patch: bibliographic fields, `creators`, `tags`,
    /// `properties` (merged; null removes a key), `starred`, `kind`.
    pub fn update_source(&self, id: &str, patch: &Map<String, Json>) -> Result<Source> {
        {
            let db = self.db()?;
            let tx = db.unchecked_transaction().map_err(e)?;
            patch_source_row(&tx, id, patch, now_ms())?;
            sync_graph(&tx, id, Some(patch))?;
            refresh_fts(&tx, id)?;
            tx.commit().map_err(e)?;
        }
        self.source(id)?.ok_or_else(|| "Source not found".into())
    }

    pub fn source(&self, id: &str) -> Result<Option<Source>> {
        let db = self.read()?;
        let mut source = db.query_row(&format!("{} WHERE s.id = ?", select_sources()), [id], read_source).optional().map_err(e)?;
        if let Some(source) = source.as_mut() {
            identify::decorate(&db, source)?;
            citation_keys::decorate(&db, source)?;
            let worked_out = formula::decorate(&db, std::slice::from_mut(source))?;
            self.formula_ask_first(worked_out);
        }
        Ok(source)
    }

    /// The library source whose file is at `path` (its primary file, else one of its other full
    /// texts), not in the Trash: a document opened from the library, or from Finder, is that
    /// source's file.
    pub fn source_for_file(&self, path: &Path) -> Result<Option<Source>> {
        let given = path.to_string_lossy().to_string();
        let real = std::fs::canonicalize(path).map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|_| given.clone());
        let id: Option<String> = {
            let db = self.read()?;
            let primary = db
                .query_row("SELECT id FROM sources WHERE file_path IN (?1, ?2) AND trashed_at IS NULL ORDER BY added_at LIMIT 1", params![given, real], |r| r.get(0))
                .optional()
                .map_err(e)?;
            match primary {
                Some(id) => Some(id),
                None => db
                    .query_row(
                        "SELECT f.source_id FROM source_full_texts f JOIN sources s ON s.id = f.source_id WHERE f.path IN (?1, ?2) AND s.trashed_at IS NULL LIMIT 1",
                        params![given, real],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(e)?,
            }
        };
        match id {
            Some(id) => self.source(&id),
            None => Ok(None),
        }
    }

    pub fn source_by_hash(&self, hash: &str) -> Result<Option<Source>> {
        let db = self.read()?;
        db.query_row(
            &format!("{} WHERE s.file_hash = ?1 OR s.id = ?1 ORDER BY s.trashed_at IS NOT NULL LIMIT 1", select_sources()),
            [hash],
            read_source,
        )
        .optional()
        .map_err(e)
    }

    /// `query` with its typed filters read (`query.query`) and added to its filters.
    fn typed<'q>(&self, query: &'q ListQuery) -> Result<std::borrow::Cow<'q, ListQuery>> {
        let Some(typed) = query.query.as_deref().map(str::trim).filter(|q| !q.is_empty()) else { return Ok(std::borrow::Cow::Borrowed(query)) };
        let known = self.known_names()?;
        let today = known.today.unwrap_or_else(crate::field_query::today);
        let mut out = query.clone();
        out.query = None;
        let rest = match crate::field_query::read(typed, Some(&known), today) {
            Some(read) => {
                out.filters.extend(read.filters.iter().map(filters::from_query));
                let mut rest = String::new();
                let mut at = 0;
                for &(a, b) in &read.spans {
                    rest.push_str(&typed[at..a]);
                    at = b;
                }
                rest.push_str(&typed[at..]);
                rest.split_whitespace().filter(|w| !matches!(w.to_ascii_uppercase().as_str(), "AND" | "OR")).collect::<Vec<_>>().join(" ")
            }
            None => typed.to_string(),
        };
        if !rest.is_empty() {
            out.text = Some(match out.text.as_deref().map(str::trim).filter(|t| !t.is_empty()) { Some(t) => format!("{t} {rest}"), None => rest });
        }
        Ok(std::borrow::Cow::Owned(out))
    }

    pub fn list_sources(&self, query: &ListQuery) -> Result<SourcePage> {
        let query = &*self.typed(query)?;
        // Sorting, filtering or grouping by a formula reads stored values: a small backlog
        // (an edit just made) is stored first, a large refill is not waited for.
        if query.group.iter().chain(query.sorts.iter().map(|k| &k.field)).chain(query.sort.iter()).any(|f| f.starts_with("property:"))
            || query.filters.iter().any(|f| f.field == "property")
        {
            self.formula_settle()?;
        }
        let db = self.read()?;
        let (clause, values) = where_clause(query);
        let levels = if query.sorts.is_empty() {
            vec![SortKey { field: query.sort.clone().unwrap_or_else(|| "added".into()), descending: query.descending }]
        } else {
            query.sorts.clone()
        };
        let group = query.group.as_deref().filter(|g| !g.is_empty()).map(sort_expression);
        let order = group
            .iter()
            .map(|g| format!("{g} ASC NULLS LAST"))
            .chain(levels.iter().map(|k| format!("{} {} NULLS LAST", sort_expression(&k.field), if k.descending { "DESC" } else { "ASC" })))
            .collect::<Vec<_>>()
            .join(", ");
        let direction = if levels[0].descending { "DESC" } else { "ASC" };
        let limit = query.limit.unwrap_or(200).min(2000);
        let total = db
            .query_row(
                &format!("SELECT count(*) FROM sources s {clause}"),
                params_from_iter(values.iter()),
                |r| r.get::<_, i64>(0),
            )
            .map_err(e)? as usize;
        let sql = format!(
            "{} {clause} ORDER BY {order}, s.rowid {direction} LIMIT {limit} OFFSET {}",
            select_sources(),
            query.offset
        );
        let mut statement = db.prepare(&sql).map_err(e)?;
        let mut items = statement
            .query_map(params_from_iter(values.iter()), read_source)
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)?;
        let worked_out = formula::decorate(&db, &mut items)?;
        self.formula_ask_first(worked_out);
        let groups = match &group {
            Some(g) => {
                // Each row's group, and every group of the whole view with its size.
                let list = serde_json::to_string(&items.iter().map(|s| &s.id).collect::<Vec<_>>()).map_err(e)?;
                let mut statement = db.prepare(&format!("SELECT s.id, {g} FROM sources s WHERE s.id IN (SELECT value FROM json_each(?1))")).map_err(e)?;
                let keys: HashMap<String, Json> = statement.query_map([list], |r| Ok((r.get::<_, String>(0)?, sql_json(r.get_ref(1)?)))).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?;
                for item in &mut items {
                    item.fields.insert("groupValue".into(), keys.get(&item.id).cloned().unwrap_or(Json::Null));
                }
                let mut statement = db.prepare(&format!("SELECT g, count(*) FROM (SELECT {g} AS g FROM sources s {clause}) GROUP BY g ORDER BY g ASC NULLS LAST LIMIT 1000")).map_err(e)?;
                let rows = statement.query_map(params_from_iter(values.iter()), |r| Ok(Group { value: sql_json(r.get_ref(0)?), count: r.get::<_, i64>(1)? as usize })).map_err(e)?;
                rows.collect::<std::result::Result<Vec<_>, _>>().map_err(e)?
            }
            None => Vec::new(),
        };
        let next = query.offset + items.len();
        // The whole library's counts (what the status bar polls) are kept until a change they count.
        let counts = if counts_whole_library(query) { self.unchanged.get_following("counts", COUNTED_CHANGES, || counts(&db, query))? } else { counts(&db, query)? };
        Ok(SourcePage {
            items,
            total,
            next_offset: (next < total).then_some(next),
            counts,
            groups,
        })
    }

    pub fn trash(&self, ids: &[String], trashed: bool) -> Result<usize> {
        let db = self.db()?;
        let now = now_ms();
        let mut changed = 0;
        for id in ids {
            changed += db
                .execute(
                    "UPDATE sources SET trashed_at = ?2, updated_at = ?3 WHERE id = ?1",
                    params![id, trashed.then_some(now), now],
                )
                .map_err(e)?;
        }
        Ok(changed)
    }

    /// Permanently removes sources and everything derived from them. Linked files stay on disk.
    pub fn delete(&self, ids: &[String]) -> Result<usize> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let mut removed = 0;
        // Sources merged into a deleted one go with it.
        let ids = journal::with_merged(&tx, ids)?;
        for id in &ids {
            stem::delete_source(&tx, id)?;
            tx.execute(
                "DELETE FROM sources_fts WHERE rowid = (SELECT rowid FROM sources WHERE id = ?)",
                [id],
            )
            .map_err(e)?;
            // Its notes go with it (cascade); so do the links they wrote.
            let notes: Vec<String> = {
                let mut statement = tx.prepare("SELECT id FROM notes WHERE source_id = ?").map_err(e)?;
                let rows = statement.query_map([id], |r| r.get(0)).map_err(e)?;
                rows.collect::<std::result::Result<_, _>>().map_err(e)?
            };
            for note in notes {
                links::forget_item(&tx, links::NOTE, &note)?;
            }
            links::forget_item(&tx, links::SOURCE, id)?;
            plugin_data::forget_item(&tx, id)?;
            removed += tx.execute("DELETE FROM sources WHERE id = ?", [id]).map_err(e)?;
        }
        graph::prune_orphans(&tx)?;
        tx.commit().map_err(e)?;
        Ok(removed)
    }

    pub fn set_tags(&self, id: &str, tags: &[String]) -> Result<()> {
        let mut patch = Map::new();
        patch.insert("tags".into(), Json::from(normalize_tags(tags)));
        self.update_source(id, &patch).map(|_| ())
    }

    /// Adds or removes tags across many sources.
    pub fn bulk_tag(&self, ids: &[String], add: &[String], remove: &[String]) -> Result<usize> {
        let mut changed = 0;
        for id in ids {
            let Some(source) = self.source(id)? else { continue };
            let mut tags: Vec<String> = source.tags.into_iter().filter(|t| !remove.contains(t)).collect();
            tags.extend(add.iter().cloned());
            self.set_tags(id, &tags)?;
            changed += 1;
        }
        Ok(changed)
    }

    /// Renames or merges tags workspace-wide. Returns the number of sources touched.
    pub fn retag(&self, from: &[String], to: &str) -> Result<usize> {
        let ids: Vec<String> = {
            let db = self.db()?;
            let mut statement = db
                .prepare("SELECT DISTINCT s.id FROM sources s, json_each(s.tags) t WHERE t.value = ?")
                .map_err(e)?;
            let mut ids = Vec::new();
            for tag in from {
                for id in statement.query_map([tag], |r| r.get::<_, String>(0)).map_err(e)? {
                    ids.push(id.map_err(e)?);
                }
            }
            ids.sort();
            ids.dedup();
            ids
        };
        let add = if to.trim().is_empty() { vec![] } else { vec![to.trim().to_string()] };
        self.bulk_tag(&ids, &add, from)
    }

    pub fn facets(&self, query: &ListQuery) -> Result<Facets> {
        let query = &*self.typed(query)?;
        let db = self.read()?;
        let (clause, values) = where_clause(query);
        // The view is evaluated once; every facet is counted from it in a single pass.
        let mut statement = db
            .prepare(&format!(
                "WITH v AS MATERIALIZED (SELECT s.tags, s.item_type, s.kind, s.year FROM sources s {clause})
                 SELECT 'tag', t.value, count(*) FROM v, json_each(v.tags) t GROUP BY t.value
                 UNION ALL SELECT 'type', item_type, count(*) FROM v GROUP BY item_type
                 UNION ALL SELECT 'kind', kind, count(*) FROM v GROUP BY kind
                 UNION ALL SELECT 'year', CAST(year AS TEXT), count(*) FROM v WHERE year IS NOT NULL GROUP BY year"
            ))
            .map_err(e)?;
        let rows = statement
            .query_map(params_from_iter(values.iter()), |r| {
                Ok((r.get::<_, String>(0)?, Facet { value: r.get::<_, Option<String>>(1)?.unwrap_or_default(), count: r.get(2)?, id: None }))
            })
            .map_err(e)?;
        let mut facets = Facets { tags: Vec::new(), item_types: Vec::new(), kinds: Vec::new(), years: Vec::new(), journals: Vec::new(), authors: Vec::new() };
        for row in rows {
            let (group, facet) = row.map_err(e)?;
            match group.as_str() {
                "tag" => facets.tags.push(facet),
                "type" => facets.item_types.push(facet),
                "kind" => facets.kinds.push(facet),
                _ => facets.years.push(facet),
            }
        }
        let by_count = |a: &Facet, b: &Facet| b.count.cmp(&a.count).then_with(|| a.value.cmp(&b.value));
        facets.tags.sort_by(by_count);
        facets.tags.truncate(500);
        facets.item_types.sort_by(by_count);
        facets.kinds.sort_by(by_count);
        facets.years.sort_by(|a, b| b.value.cmp(&a.value));
        // Journals by their title as written (with the venue's id when it is known), and authors
        // as identified people: the filters `journal:` / `venue` and `person` take them.
        let named = |sql: &str| -> Result<Vec<Facet>> {
            let mut st = db.prepare(&sql.replace("{clause}", &clause)).map_err(e)?;
            let rows = st
                .query_map(params_from_iter(values.iter()), |r| Ok(Facet { value: r.get(0)?, count: r.get(1)?, id: r.get(2)? }))
                .map_err(e)?;
            rows.collect::<std::result::Result<Vec<_>, _>>().map_err(e)
        };
        facets.journals = named(
            "SELECT s.container_title, count(*), max(s.venue_id) FROM sources s {clause} AND coalesce(s.container_title, '') <> ''
             GROUP BY lower(s.container_title) ORDER BY count(*) DESC, s.container_title LIMIT 500",
        )?;
        facets.authors = named(
            "SELECT p.name, count(DISTINCT s.id), p.id FROM sources s JOIN source_people sp ON sp.source_id = s.id JOIN people p ON p.id = sp.person_id {clause}
             GROUP BY p.id ORDER BY count(DISTINCT s.id) DESC, p.name LIMIT 500",
        )?;
        Ok(facets)
    }

    // ── Collections ─────────────────────────────────────────

    pub fn collections(&self) -> Result<Vec<Collection>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(
                "SELECT c.id, c.parent_id, c.name, c.position, c.origin_key,
                        (SELECT count(*) FROM source_collections sc JOIN sources s ON s.id = sc.source_id
                          WHERE sc.collection_id = c.id AND s.trashed_at IS NULL)
                 FROM collections c ORDER BY c.position, c.name COLLATE NOCASE",
            )
            .map_err(e)?;
        statement
            .query_map([], |r| {
                Ok(Collection {
                    id: r.get(0)?,
                    parent_id: r.get(1)?,
                    name: r.get(2)?,
                    position: r.get(3)?,
                    origin_key: r.get(4)?,
                    source_count: r.get(5)?,
                })
            })
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)
    }

    pub fn create_collection(&self, name: &str, parent_id: Option<&str>, origin_key: Option<&str>) -> Result<Collection> {
        let id = create_collection_in(&*self.db()?, &new_id(), name, parent_id, origin_key)?;
        self.collections()?.into_iter().find(|c| c.id == id).ok_or_else(|| "Collection missing".into())
    }

    pub fn update_collection(&self, id: &str, name: Option<&str>, parent_id: Option<Option<&str>>) -> Result<()> {
        update_collection_in(&*self.db()?, id, name, parent_id)
    }

    /// Puts `ids` under `parent_id` in this order; other siblings keep their relative order after them.
    pub fn reorder_collections(&self, parent_id: Option<&str>, ids: &[String]) -> Result<()> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        reorder_collections_in(&tx, parent_id, ids)?;
        tx.commit().map_err(e)
    }

    pub fn delete_collection(&self, id: &str) -> Result<()> {
        self.db()?.execute("DELETE FROM collections WHERE id = ?", [id]).map(|_| ()).map_err(e)
    }

    pub fn set_membership(&self, collection_id: &str, ids: &[String], present: bool) -> Result<usize> {
        let db = self.db()?;
        let mut changed = 0;
        for id in ids {
            changed += if present {
                db.execute(
                    "INSERT OR IGNORE INTO source_collections(source_id, collection_id) VALUES (?1, ?2)",
                    params![id, collection_id],
                )
            } else {
                db.execute(
                    "DELETE FROM source_collections WHERE source_id = ?1 AND collection_id = ?2",
                    params![id, collection_id],
                )
            }
            .map_err(e)?;
        }
        Ok(changed)
    }

    // ── Notes & annotations ─────────────────────────────────

    pub fn notes(&self, source_id: &str) -> Result<Vec<Note>> {
        let db = self.db()?;
        let mut statement = db
            .prepare("SELECT id, source_id, title, body, origin_key, created_at, updated_at, fields, properties, appearance FROM notes WHERE source_id = ? ORDER BY created_at")
            .map_err(e)?;
        statement
            .query_map([source_id], read_note)
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)
    }

    /// Notes that belong to no source, most recently edited first.
    pub fn standalone_notes(&self) -> Result<Vec<Note>> {
        let db = self.read()?;
        let mut statement = db
            .prepare("SELECT id, source_id, title, body, origin_key, created_at, updated_at, fields, properties, appearance FROM notes WHERE source_id IS NULL ORDER BY updated_at DESC")
            .map_err(e)?;
        statement
            .query_map([], read_note)
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)
    }

    /// A source's text page by page from its stored passages, for pages `from..=to` (0-based),
    /// and how many pages its passages reach. Pages with no passage are left out.
    pub fn page_texts(&self, source_id: &str, from: i64, to: i64) -> Result<(Vec<(i64, String)>, i64)> {
        let db = self.read()?;
        let pages: i64 = db
            .query_row("SELECT COALESCE(MAX(page) + 1, 0) FROM chunks WHERE source_id = ? AND page IS NOT NULL", [source_id], |r| r.get(0))
            .map_err(e)?;
        let mut statement = db
            .prepare_cached("SELECT page, text FROM chunks WHERE source_id = ?1 AND page BETWEEN ?2 AND ?3 ORDER BY page, seq")
            .map_err(e)?;
        let rows = statement
            .query_map(rusqlite::params![source_id, from, to], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
            .map_err(e)?;
        let mut out: Vec<(i64, String)> = Vec::new();
        for row in rows {
            let (page, text) = row.map_err(e)?;
            match out.last_mut() {
                Some((last, joined)) if *last == page => {
                    joined.push_str("\n\n");
                    joined.push_str(&text);
                }
                _ => out.push((page, text)),
            }
        }
        Ok((out, pages))
    }

    /// V8: a source's passages in reading order, for finding what a citation's locator names
    /// (a figure or table by its caption, the n-th paragraph): page, layout kind, where it
    /// starts on the page (0..1) and the start of its text.
    pub fn locator_passages(&self, source_id: &str) -> Result<Vec<(i64, Option<String>, f64, String)>> {
        let db = self.read()?;
        let mut statement = db
            .prepare_cached("SELECT page, kind, rects, substr(text, 1, 120) FROM chunks WHERE source_id = ? AND page IS NOT NULL ORDER BY seq")
            .map_err(e)?;
        let rows = statement
            .query_map([source_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, String>(3)?)))
            .map_err(e)?;
        let mut out = Vec::new();
        for row in rows {
            let (page, kind, rects, text) = row.map_err(e)?;
            let top = rects
                .and_then(|r| serde_json::from_str::<Vec<[u16; 4]>>(&r).ok())
                .and_then(|r| r.first().map(|rect| f64::from(rect[1]) / 65535.0))
                .unwrap_or(0.0);
            out.push((page, kind, top, text));
        }
        Ok(out)
    }

    /// The first passage on a page, so a quote or link can open the reader there.
    pub fn page_chunk(&self, source_id: &str, page: i64) -> Result<Option<i64>> {
        self.read()?
            .query_row("SELECT id FROM chunks WHERE source_id = ? AND page = ? ORDER BY seq LIMIT 1", params![source_id, page], |r| r.get(0))
            .optional()
            .map_err(e)
    }

    pub fn note(&self, id: &str) -> Result<Option<Note>> {
        self.read()?
            .query_row("SELECT id, source_id, title, body, origin_key, created_at, updated_at, fields, properties, appearance FROM notes WHERE id = ?", [id], read_note)
            .optional()
            .map_err(e)
    }

    pub fn save_note(&self, id: Option<&str>, source_id: Option<&str>, title: &str, body: &str, origin_key: Option<&str>) -> Result<Note> {
        let now = now_ms();
        let db = self.db()?;
        let existing = match (id, origin_key) {
            (Some(id), _) => Some(id.to_string()),
            (None, Some(key)) => db
                .query_row("SELECT id FROM notes WHERE origin_key = ?", [key], |r| r.get(0))
                .optional()
                .map_err(e)?,
            _ => None,
        };
        let id = existing.unwrap_or_else(new_id);
        db.execute(
            "INSERT INTO notes(id, source_id, title, body, origin_key, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, body = excluded.body, updated_at = excluded.updated_at",
            params![id, source_id, title, body, origin_key, now],
        )
        .map_err(e)?;
        let note = db
            .query_row(
                "SELECT id, source_id, title, body, origin_key, created_at, updated_at, fields, properties, appearance FROM notes WHERE id = ?",
                [&id],
                read_note,
            )
            .map_err(e)?;
        // An edit from anywhere (a note tab passes no source) keeps the source's note text searchable.
        if let Some(source) = &note.source_id {
            refresh_fts(&db, source)?;
        }
        Ok(note)
    }

    /// Replaces a note's passages as cut from the version saved at `version` (its updated_at).
    /// Passages whose text is unchanged keep their row, so their vector is kept and only new
    /// or edited ones wait for embedding. A newer save wins: its own indexing writes instead.
    pub fn replace_note_chunks(&self, note_id: &str, version: i64, chunks: &[ChunkInput]) -> Result<()> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let current: Option<i64> = tx
            .query_row("SELECT updated_at FROM notes WHERE id = ?", [note_id], |r| r.get(0))
            .optional()
            .map_err(e)?;
        if current != Some(version) {
            return Ok(());
        }
        let mut existing: HashMap<String, Vec<i64>> = HashMap::new();
        {
            let mut rows = tx.prepare("SELECT id, text FROM chunks WHERE note_id = ? ORDER BY seq DESC").map_err(e)?;
            for row in rows.query_map([note_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))).map_err(e)? {
                let (id, text) = row.map_err(e)?;
                existing.entry(text).or_default().push(id);
            }
            let mut keep = tx.prepare("UPDATE chunks SET seq = ?2, kind = ?3, section = ?4 WHERE id = ?1").map_err(e)?;
            let mut insert = tx
                .prepare("INSERT INTO chunks(note_id, seq, text, kind, section) VALUES (?1, ?2, ?3, ?4, ?5)")
                .map_err(e)?;
            let sample: String = chunks.iter().take(8).map(|c| c.text.as_str()).collect::<Vec<_>>().join(" ");
            let language = stem::detect(&sample);
            for (seq, chunk) in chunks.iter().enumerate() {
                match existing.get_mut(&chunk.text).and_then(Vec::pop) {
                    Some(id) => keep.execute(params![id, seq as i64, chunk.kind, chunk.section]).map_err(e)?,
                    None => {
                        insert.execute(params![note_id, seq as i64, chunk.text, chunk.kind, chunk.section]).map_err(e)?;
                        stem::index_chunk(&tx, tx.last_insert_rowid(), &chunk.text, language)?;
                        1
                    }
                };
            }
            let mut delete = tx.prepare("DELETE FROM chunks WHERE id = ?").map_err(e)?;
            for id in existing.into_values().flatten() {
                delete.execute([id]).map_err(e)?;
            }
        }
        tx.execute("UPDATE notes SET indexed_at = ?2 WHERE id = ?1", params![note_id, version]).map_err(e)?;
        tx.commit().map_err(e)
    }

    /// Fills the keyword index's stems for sources and passages written before them (or under
    /// another stemmer version), up to `batch` rows per call (stem.rs); true once all have them.
    ///
    /// Rows are read on a reader and stemmed (language detection included) outside any write;
    /// only the finished stems are written, `WRITE_BATCH` rows per transaction with a pause
    /// for user actions between (`yield_if_needed`). The cursor is stored with each write, so
    /// a rebuild cut short (the app quits) goes on where it stopped.
    pub fn backfill_stems(&self, batch: usize) -> Result<bool> {
        let mut left = batch.max(1);
        let mut first = true;
        loop {
            if !first {
                priority::yield_if_needed();
            }
            first = false;
            let phase = stem::phase(&*self.read()?)?;
            match phase {
                stem::Phase::Done => return Ok(true),
                stem::Phase::Start => stem::start(&*self.db()?)?,
                stem::Phase::Sources(after) | stem::Phase::SourcesOnly(after) => {
                    let only = matches!(phase, stem::Phase::SourcesOnly(_));
                    let rows = stem::stem_sources(&*self.read()?, after, WRITE_BATCH)?;
                    let done = rows.len() < WRITE_BATCH;
                    stem::write_sources(&*self.db()?, &rows, done, after, only)?;
                    if done && only {
                        return Ok(true);
                    }
                    left = left.saturating_sub(rows.len().max(1));
                }
                stem::Phase::Chunks(after) => {
                    let take = WRITE_BATCH.min(left);
                    let rows = stem::stem_chunks(&*self.read()?, after, take)?;
                    let done = rows.len() < take;
                    stem::write_chunks(&*self.db()?, &rows, done, after)?;
                    if done {
                        return Ok(true);
                    }
                    left = left.saturating_sub(rows.len());
                }
            }
            if left == 0 {
                return Ok(false);
            }
        }
    }

    /// Notes edited since their passages were cut (or never cut, like imported ones).
    pub fn stale_notes(&self, limit: usize) -> Result<Vec<Note>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(
                "SELECT id, source_id, title, body, origin_key, created_at, updated_at, fields, properties, appearance FROM notes
                 WHERE indexed_at IS NULL OR indexed_at < updated_at ORDER BY updated_at DESC LIMIT ?",
            )
            .map_err(e)?;
        statement
            .query_map([limit as i64], read_note)
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)
    }

    pub fn delete_note(&self, id: &str) -> Result<()> {
        let db = self.db()?;
        let source: Option<String> = db
            .query_row("SELECT source_id FROM notes WHERE id = ?", [id], |r| r.get(0))
            .optional()
            .map_err(e)?
            .flatten();
        db.execute("DELETE FROM notes WHERE id = ?", [id]).map_err(e)?;
        links::forget_item(&db, links::NOTE, id)?;
        if let Some(source) = source {
            refresh_fts(&db, &source)?;
        }
        Ok(())
    }

    /// Merges a note's page metadata: `fields`, `properties` and `appearance`, each a
    /// patch where null removes a key. The body and title are left alone, so this never
    /// races a save of the text.
    pub fn update_note_meta(&self, id: &str, patch: &Map<String, Json>) -> Result<Note> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let (fields, properties, appearance): (String, String, String) = tx
            .query_row("SELECT fields, properties, appearance FROM notes WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()
            .map_err(e)?
            .ok_or("Note not found")?;
        let merged = |current: &str, key: &str| -> String {
            let base: Map<String, Json> = serde_json::from_str(current).unwrap_or_default();
            match patch.get(key) {
                Some(Json::Object(p)) => Json::Object(merge_json(base, p)).to_string(),
                _ => Json::Object(base).to_string(),
            }
        };
        tx.execute(
            "UPDATE notes SET fields = ?2, properties = ?3, appearance = ?4, updated_at = ?5 WHERE id = ?1",
            params![id, merged(&fields, "fields"), merged(&properties, "properties"), merged(&appearance, "appearance"), now_ms()],
        )
        .map_err(e)?;
        let note = tx
            .query_row("SELECT id, source_id, title, body, origin_key, created_at, updated_at, fields, properties, appearance FROM notes WHERE id = ?", [id], read_note)
            .map_err(e)?;
        tx.commit().map_err(e)?;
        Ok(note)
    }

    /// The note an importer created under `origin_key`.
    pub fn note_by_origin(&self, origin_key: &str) -> Result<Option<Note>> {
        self.read()?
            .query_row("SELECT id, source_id, title, body, origin_key, created_at, updated_at, fields, properties, appearance FROM notes WHERE origin_key = ?", [origin_key], read_note)
            .optional()
            .map_err(e)
    }

    /// Moves a note to another source (or makes it standalone), keeping its id and text.
    pub fn set_note_source(&self, id: &str, source_id: Option<&str>) -> Result<()> {
        let db = self.db()?;
        let before: Option<String> = db
            .query_row("SELECT source_id FROM notes WHERE id = ?", [id], |r| r.get(0))
            .optional()
            .map_err(e)?
            .ok_or("Note not found")?;
        db.execute("UPDATE notes SET source_id = ?2 WHERE id = ?1", params![id, source_id]).map_err(e)?;
        for source in before.iter().map(String::as_str).chain(source_id) {
            refresh_fts(&db, source)?;
        }
        Ok(())
    }

    /// Marks a source the workspace had already as the one an importer's record is (Zotero's
    /// item joining it), unless it came from somewhere already.
    pub fn adopt_origin(&self, id: &str, origin: &str, key: &str) -> Result<bool> {
        self.db()?
            .execute("UPDATE sources SET origin = ?2, origin_key = ?3 WHERE id = ?1 AND origin IS NULL", params![id, origin, key])
            .map(|n| n > 0)
            .map_err(e)
    }

    /// Every source an importer brought in from `origin`: its origin key, id and last change.
    pub fn origin_index(&self, origin: &str) -> Result<HashMap<String, (String, i64)>> {
        let db = self.read()?;
        let mut statement = db
            .prepare("SELECT origin_key, id, updated_at FROM sources WHERE origin = ? AND origin_key IS NOT NULL")
            .map_err(e)?;
        statement
            .query_map([origin], |r| Ok((r.get::<_, String>(0)?, (r.get::<_, String>(1)?, r.get::<_, i64>(2)?))))
            .map_err(e)?
            .collect::<std::result::Result<HashMap<_, _>, _>>()
            .map_err(e)
    }

    /// The collections each source from `origin` is filed in (filing does not touch a
    /// source's last change, so an importer that writes back reads it here).
    pub fn origin_collections(&self, origin: &str) -> Result<HashMap<String, Vec<String>>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(
                "SELECT sc.source_id, sc.collection_id FROM source_collections sc JOIN sources s ON s.id = sc.source_id
                 WHERE s.origin = ? ORDER BY sc.source_id, sc.collection_id",
            )
            .map_err(e)?;
        let mut filed: HashMap<String, Vec<String>> = HashMap::new();
        let rows = statement.query_map([origin], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?;
        for row in rows {
            let (source, collection) = row.map_err(e)?;
            filed.entry(source).or_default().push(collection);
        }
        Ok(filed)
    }

    /// A source's annotations as v2 payloads (annotations.rs; v1 ones are upgraded as read).
    pub fn annotations(&self, source_id: &str) -> Result<Vec<Json>> {
        let db = self.db()?;
        let mut statement = db
            .prepare("SELECT payload FROM annotations WHERE source_id = ? ORDER BY updated_at")
            .map_err(e)?;
        statement
            .query_map([source_id], |r| r.get::<_, String>(0))
            .map_err(e)?
            .map(|row| row.map_err(e).and_then(|text| serde_json::from_str(&text).map_err(e)).map(annotations::upgrade))
            .collect()
    }

    /// Writes annotations as checked v2 payloads, their kind and colour columns with them.
    pub fn apply_annotations(&self, source_id: &str, upserts: &[Json], deleted: &[String]) -> Result<()> {
        let checked = upserts.iter().map(|a| annotations::validate(a.clone())).collect::<Result<Vec<_>>>()?;
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let now = now_ms();
        for annotation in &checked {
            tx.execute(
                "INSERT INTO annotations(id, source_id, payload, updated_at, kind, color) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at, kind = excluded.kind, color = excluded.color",
                params![annotation.id, source_id, annotation.to_json().to_string(), now, annotation.kind, annotation.color],
            )
            .map_err(e)?;
        }
        for id in deleted {
            tx.execute("DELETE FROM annotations WHERE id = ?1 AND source_id = ?2", params![id, source_id])
                .map_err(e)?;
        }
        links::sync_highlight_links(&tx, source_id)?;
        tx.commit().map_err(e)
    }

    pub fn replace_annotations(&self, source_id: &str, annotations: &[Json]) -> Result<()> {
        self.db()?
            .execute("DELETE FROM annotations WHERE source_id = ?", [source_id])
            .map_err(e)?;
        self.apply_annotations(source_id, annotations, &[])
    }

    // ── Indexing ────────────────────────────────────────────

    pub fn set_index_status(&self, id: &str, status: &str, error: Option<&str>, done: i64, total: i64) -> Result<()> {
        self.db()?
            .execute(
                "UPDATE sources SET index_status = ?2, index_error = ?3, indexed_chunks = ?4, index_total = ?5 WHERE id = ?1",
                params![id, status, error, done, total],
            )
            .map(|_| ())
            .map_err(e)
    }

    /// Queues every failed source for another attempt. Returns how many.
    pub fn retry_failed(&self) -> Result<usize> {
        self.db()?
            .execute("UPDATE sources SET index_status = 'pending', index_error = NULL WHERE index_status = 'failed' AND trashed_at IS NULL", [])
            .map_err(e)
    }

    /// A small overview for the workspace launcher: live sources and notes.
    pub fn summary(&self) -> Result<(i64, i64)> {
        let db = self.read()?;
        let sources = db
            .query_row("SELECT count(*) FROM sources WHERE trashed_at IS NULL AND merged_into IS NULL", [], |r| r.get(0))
            .map_err(e)?;
        let notes = db.query_row("SELECT count(*) FROM notes", [], |r| r.get(0)).map_err(e)?;
        Ok((sources, notes))
    }

    /// How many sources wait for (or are in) indexing.
    pub fn index_queue_len(&self) -> Result<i64> {
        self.read()?
            .query_row("SELECT count(*) FROM sources WHERE trashed_at IS NULL AND index_status IN ('pending','indexing')", [], |r| r.get(0))
            .map_err(e)
    }

    /// Passages waiting for their vector (see `AWAITING_VECTOR`).
    pub fn unembedded_chunks(&self) -> Result<i64> {
        self.read()?
            .query_row(&format!("SELECT count(*) {AWAITING_VECTOR}"), [now_ms() - NOTE_SETTLE_MS], |r| r.get(0))
            .map_err(e)
    }

    /// Ids waiting for indexing. Files first, smallest first (a book or a scan never holds up
    /// the articles behind it), then by when they were added, newest first. A source cut off
    /// mid-way (`indexing`) goes before others of its size. `include_failed` also retries failures.
    pub fn pending_sources(&self, limit: usize, include_failed: bool) -> Result<Vec<String>> {
        let db = self.db()?;
        let statuses = if include_failed { "('pending','indexing','failed')" } else { "('pending','indexing')" };
        let mut statement = db
            .prepare(&format!(
                "SELECT id FROM sources WHERE trashed_at IS NULL AND index_status IN {statuses}
                 ORDER BY file_path IS NULL, file_size IS NULL, file_size, index_status = 'indexing' DESC, added_at DESC LIMIT ?"
            ))
            .map_err(e)?;
        statement
            .query_map([limit as i64], |r| r.get(0))
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)
    }

    /// Indexes up to `limit` waiting sources without a file (references: their abstract is their
    /// one passage) in one transaction, in the queue's order, `skip` aside; answers how many.
    /// The same passages and status as indexing them one by one, for a fraction of the writes:
    /// a library of thousands of references is through in seconds. Their vectors come from the
    /// back-fill, like any passage indexed before the search model was there.
    pub fn index_metadata_only(&self, limit: usize, skip: &[String]) -> Result<usize> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let rows: Vec<(String, Option<String>)> = {
            let mut statement = tx
                .prepare(
                    "SELECT id, abstract FROM sources WHERE trashed_at IS NULL AND index_status IN ('pending','indexing') AND file_path IS NULL
                     ORDER BY file_size IS NULL, file_size, index_status = 'indexing' DESC, added_at DESC LIMIT ?",
                )
                .map_err(e)?;
            statement
                .query_map([(limit + skip.len()) as i64], |r| Ok((r.get(0)?, r.get(1)?)))
                .map_err(e)?
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(e)?
        };
        let mut done = 0;
        {
            let mut delete = tx.prepare_cached("DELETE FROM chunks WHERE source_id = ?").map_err(e)?;
            let mut insert = tx.prepare_cached("INSERT INTO chunks(source_id, seq, text, embedded) VALUES (?1, 0, ?2, 0)").map_err(e)?;
            let mut status = tx
                .prepare_cached("UPDATE sources SET index_status = 'ready', index_error = NULL, indexed_chunks = ?2, index_total = ?2 WHERE id = ?1")
                .map_err(e)?;
            for (id, text) in rows.iter().filter(|(id, _)| !skip.contains(id)).take(limit) {
                delete.execute([id]).map_err(e)?;
                let text = text.as_deref().map(str::trim).unwrap_or_default();
                let count = if text.is_empty() {
                    0
                } else {
                    insert.execute(params![id, text]).map_err(e)?;
                    let language = stem::source_language(&tx, id)?;
                    stem::index_chunk(&tx, tx.last_insert_rowid(), text, language)?;
                    1
                };
                status.execute(params![id, count]).map_err(e)?;
                done += 1;
            }
        }
        tx.commit().map_err(e)?;
        Ok(done)
    }

    /// PDFs the fast layout pass read (structure engine `layout`, no layout model) and the
    /// layout model has not refined yet: fewest pages first, PDFs without text last.
    pub fn sources_to_refine(&self, limit: usize) -> Result<Vec<String>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(
                "SELECT s.id FROM sources s JOIN source_structure t ON t.source_id = s.id
                 WHERE s.kind = 'pdf' AND s.trashed_at IS NULL AND s.index_status IN ('ready','no_text') AND t.engine = 'layout'
                 ORDER BY s.index_status = 'no_text', coalesce(s.page_count, 1000000), s.added_at DESC LIMIT ?",
            )
            .map_err(e)?;
        statement
            .query_map([limit as i64], |r| r.get(0))
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)
    }

    /// Whether `id` waits for the layout model's refinement (see `sources_to_refine`).
    pub fn needs_refinement(&self, id: &str) -> Result<bool> {
        self.read()?
            .query_row(
                "SELECT count(*) FROM sources s JOIN source_structure t ON t.source_id = s.id
                 WHERE s.id = ? AND s.kind = 'pdf' AND s.trashed_at IS NULL AND s.index_status IN ('ready','no_text') AND t.engine = 'layout'",
                [id],
                |r| r.get::<_, i64>(0),
            )
            .map(|n| n > 0)
            .map_err(e)
    }

    /// A source's passage vectors by passage text, so passages a new reading keeps word for
    /// word keep their vector (`replace_chunks` with `embedding` set) and only changed ones
    /// are embedded again.
    pub fn chunk_vectors_by_text(&self, source_id: &str) -> Result<HashMap<String, Vec<f32>>> {
        let db = self.read()?;
        let mut statement = db
            .prepare("SELECT c.text, v.embedding FROM chunks c JOIN chunk_vectors v ON v.rowid = c.id WHERE c.source_id = ? AND c.embedded = 1")
            .map_err(e)?;
        let rows = statement
            .query_map([source_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)?;
        Ok(rows
            .into_iter()
            .filter(|(_, blob)| blob.len() == EMBEDDING_DIMENSIONS * 4)
            .map(|(text, blob)| (text, blob.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect()))
            .collect())
    }

    /// Replaces a source's chunks (text, rects and optional embeddings). A long document is
    /// written in batches, each its own transaction with a pause for user actions between
    /// (`yield_if_needed`), so an edit never waits for a whole book. Its source stays
    /// `indexing` meanwhile, so an interrupted write is redone from the start.
    pub fn replace_chunks(&self, source_id: &str, chunks: &[ChunkInput]) -> Result<()> {
        let mut batches = chunks.chunks(WRITE_BATCH).enumerate().peekable();
        if batches.peek().is_none() {
            return self.db()?.execute("DELETE FROM chunks WHERE source_id = ?", [source_id]).map(|_| ()).map_err(e);
        }
        for (batch, list) in batches {
            if batch > 0 {
                priority::yield_if_needed();
            }
            let db = self.db()?;
            let tx = db.unchecked_transaction().map_err(e)?;
            if batch == 0 {
                tx.execute("DELETE FROM chunks WHERE source_id = ?", [source_id]).map_err(e)?;
            }
            let language = stem::source_language(&tx, source_id)?;
            {
                let mut insert = tx
                    .prepare_cached("INSERT INTO chunks(source_id, seq, page, start_seconds, text, rects, embedded, kind, section) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
                    .map_err(e)?;
                let mut vector = tx.prepare_cached("INSERT INTO chunk_vectors(rowid, embedding) VALUES (?1, ?2)").map_err(e)?;
                for (at, chunk) in list.iter().enumerate() {
                    let seq = batch * WRITE_BATCH + at;
                    let rects = (!chunk.rects.is_empty()).then(|| serde_json::to_string(&chunk.rects).unwrap_or_default());
                    insert
                        .execute(params![source_id, seq as i64, chunk.page, chunk.start_seconds, chunk.text, rects, chunk.embedding.is_some(), chunk.kind, chunk.section])
                        .map_err(e)?;
                    stem::index_chunk(&tx, tx.last_insert_rowid(), &chunk.text, language)?;
                    if let Some(embedding) = &chunk.embedding {
                        vector.execute(params![tx.last_insert_rowid(), vector_blob(embedding)?]).map_err(e)?;
                    }
                }
            }
            tx.commit().map_err(e)?;
        }
        Ok(())
    }

    /// Passages waiting for their vector, with the title they are embedded under: the
    /// source's, or for a note its own title, else its source's.
    pub fn chunks_without_vectors(&self, limit: usize) -> Result<Vec<(i64, String, String)>> {
        self.chunks_without_vectors_after(0, limit)
    }

    /// The same, from past passage `after` on: the vector lane reads the next batch while the
    /// one before is still being embedded, so it never reads a passage twice. On a reader, so
    /// the lane's reads never wait behind its own writes or the indexer's.
    pub fn chunks_without_vectors_after(&self, after: i64, limit: usize) -> Result<Vec<(i64, String, String)>> {
        let db = self.read()?;
        let mut statement = db
            .prepare_cached(&format!(
                "SELECT c.id, coalesce(s.title, nullif(n.title, ''), ns.title, lf.name, ''), c.text {AWAITING_VECTOR} AND c.id > ?3 ORDER BY c.id LIMIT ?2"
            ))
            .map_err(e)?;
        statement
            .query_map(params![now_ms() - NOTE_SETTLE_MS, limit as i64, after], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)
    }

    /// One source's passages still without vectors (id, text), in order.
    pub fn source_chunks_without_vectors(&self, source_id: &str, limit: usize) -> Result<Vec<(i64, String)>> {
        let db = self.db()?;
        let mut statement = db
            .prepare_cached("SELECT id, text FROM chunks WHERE source_id = ?1 AND embedded = 0 ORDER BY seq LIMIT ?2")
            .map_err(e)?;
        statement
            .query_map(params![source_id, limit as i64], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)
    }

    /// Stores passages' vectors, in batches with a pause for user actions between.
    pub fn set_chunk_vectors(&self, vectors: &[(i64, Vec<f32>)]) -> Result<()> {
        for (batch, list) in vectors.chunks(WRITE_BATCH).enumerate() {
            if batch > 0 {
                priority::yield_if_needed();
            }
            let db = self.db()?;
            let tx = db.unchecked_transaction().map_err(e)?;
            {
                let mut statement = tx.prepare_cached("INSERT OR REPLACE INTO chunk_vectors(rowid, embedding) VALUES (?1, ?2)").map_err(e)?;
                let mut mark = tx.prepare_cached("UPDATE chunks SET embedded = 1 WHERE id = ?").map_err(e)?;
                for (id, vector) in list {
                    statement.execute(params![id, vector_blob(vector)?]).map_err(e)?;
                    mark.execute([id]).map_err(e)?;
                }
            }
            tx.commit().map_err(e)?;
        }
        Ok(())
    }

    pub fn vector_count(&self) -> Result<i64> {
        // All passages less those waiting (`embedded` is 0 or 1): both counted in an index,
        // where counting the embedded ones read every passage's row.
        self.unchanged.get("vector_count", || {
            self.read()?
                .query_row("SELECT (SELECT count(*) FROM chunks) - (SELECT count(*) FROM chunks WHERE embedded = 0)", [], |r| r.get(0))
                .map_err(e)
        })
    }

    pub fn passage(&self, chunk_id: i64) -> Result<Option<Passage>> {
        let db = self.read()?;
        db.query_row(
            "SELECT c.id, c.source_id, coalesce(s.file_hash, s.id), coalesce(c.page, 0), c.text, c.rects
             FROM chunks c JOIN sources s ON s.id = c.source_id WHERE c.id = ?",
            [chunk_id],
            |r| {
                let rects: Option<String> = r.get(5)?;
                let text: String = r.get(4)?;
                Ok(Passage {
                    id: r.get::<_, i64>(0)?.to_string(),
                    source_id: r.get(1)?,
                    document_hash: r.get(2)?,
                    page: r.get(3)?,
                    target_text: text.clone(),
                    text,
                    rects: rects.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default(),
                })
            },
        )
        .optional()
        .map_err(e)
    }

    pub fn search(&self, query: &SearchQuery, query_vector: Option<&[f32]>) -> Result<SearchResult> {
        let db = self.read()?;
        search::run(&db, query, query_vector)
    }
}

// ── Row helpers ─────────────────────────────────────────────

/// Creates a collection (or, for an `origin_key` seen before, renames and moves that one); its id.
pub(crate) fn create_collection_in(db: &Connection, id: &str, name: &str, parent_id: Option<&str>, origin_key: Option<&str>) -> Result<String> {
    if let Some(key) = origin_key {
        if let Some(existing) = db.query_row("SELECT id FROM collections WHERE origin_key = ?", [key], |r| r.get::<_, String>(0)).optional().map_err(e)? {
            db.execute("UPDATE collections SET name = ?2, parent_id = ?3 WHERE id = ?1", params![existing, name, parent_id]).map_err(e)?;
            return Ok(existing);
        }
    }
    db.execute(
        "INSERT INTO collections(id, parent_id, name, position, origin_key)
         VALUES (?1, ?2, ?3, (SELECT coalesce(max(position), 0) + 1 FROM collections), ?4)",
        params![id, parent_id, name.trim(), origin_key],
    )
    .map_err(e)?;
    Ok(id.to_string())
}

pub(crate) fn update_collection_in(db: &Connection, id: &str, name: Option<&str>, parent_id: Option<Option<&str>>) -> Result<()> {
    if let Some(name) = name {
        db.execute("UPDATE collections SET name = ?2 WHERE id = ?1", params![id, name.trim()]).map_err(e)?;
    }
    if let Some(parent) = parent_id {
        if let Some(parent) = parent {
            let inside: bool = db
                .query_row(
                    "WITH RECURSIVE up(id) AS (SELECT ?1 UNION SELECT c.parent_id FROM collections c JOIN up ON c.id = up.id WHERE c.parent_id IS NOT NULL)
                     SELECT EXISTS(SELECT 1 FROM up WHERE id = ?2)",
                    params![parent, id],
                    |r| r.get(0),
                )
                .map_err(e)?;
            if inside {
                return Err("A collection cannot contain itself".into());
            }
        }
        db.execute("UPDATE collections SET parent_id = ?2 WHERE id = ?1", params![id, parent]).map_err(e)?;
    }
    Ok(())
}

pub(crate) fn reorder_collections_in(db: &Connection, parent_id: Option<&str>, ids: &[String]) -> Result<()> {
    for id in ids {
        update_collection_in(db, id, None, Some(parent_id))?;
    }
    let siblings: Vec<String> = {
        let mut statement = db.prepare("SELECT id FROM collections WHERE parent_id IS ?1 ORDER BY position, name COLLATE NOCASE").map_err(e)?;
        let rows = statement.query_map([parent_id], |r| r.get::<_, String>(0)).map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)?
    };
    let order = ids.iter().cloned().chain(siblings.into_iter().filter(|s| !ids.contains(s)));
    for (position, id) in order.enumerate() {
        db.execute("UPDATE collections SET position = ?2 WHERE id = ?1", params![id, position as i64]).map_err(e)?;
    }
    Ok(())
}

/// A collection and the collections under it, parents first.
pub(crate) fn collection_subtree(db: &Connection, id: &str) -> Result<Vec<String>> {
    let mut statement = db
        .prepare("WITH RECURSIVE down(id, depth) AS (SELECT ?1, 0 UNION ALL SELECT c.id, down.depth + 1 FROM collections c JOIN down ON c.parent_id = down.id) SELECT id FROM down ORDER BY depth")
        .map_err(e)?;
    let rows = statement.query_map([id], |r| r.get::<_, String>(0)).map_err(e)?;
    rows.collect::<std::result::Result<_, _>>().map_err(e)
}

fn select_sources() -> String {
    let mut columns: Vec<String> = TEXT_FIELDS.iter().chain(NUMBER_FIELDS).map(|(_, c)| format!("s.{c}")).collect();
    columns.extend(
        [
            "s.id", "s.kind", "s.creators", "s.tags", "s.properties", "s.starred", "s.index_status", "s.index_error",
            "s.indexed_chunks", "s.index_total", "s.origin", "s.origin_key", "s.added_at", "s.updated_at", "s.trashed_at",
            "(SELECT group_concat(collection_id, char(31)) FROM source_collections WHERE source_id = s.id)",
            "(SELECT count(*) FROM notes WHERE source_id = s.id)",
            "(SELECT count(*) FROM annotations WHERE source_id = s.id)",
            "s.appearance",
            "(SELECT json_group_object(position, person_id) FROM source_people WHERE source_id = s.id)",
        ]
        .map(String::from),
    );
    columns.extend(Store::reading_columns().map(String::from));
    columns.extend(icons::COLUMNS.map(String::from));
    format!("SELECT {} FROM sources s", columns.join(", "))
}

fn read_source(row: &Row) -> rusqlite::Result<Source> {
    let mut fields = Map::new();
    let mut index = 0;
    for (name, _) in TEXT_FIELDS {
        if let Some(value) = row.get::<_, Option<String>>(index)? {
            fields.insert((*name).into(), Json::String(value));
        }
        index += 1;
    }
    if let Some(Json::String(edited)) = fields.get("editedFields") {
        let edited: Vec<String> = serde_json::from_str(edited).unwrap_or_default();
        if edited.is_empty() {
            fields.remove("editedFields");
        } else {
            fields.insert("editedFields".into(), Json::from(edited));
        }
    }
    for (name, _) in NUMBER_FIELDS {
        if let Some(value) = row.get::<_, Option<f64>>(index)? {
            let number = if value.fract() == 0.0 { Json::from(value as i64) } else { Json::from(value) };
            fields.insert((*name).into(), number);
        }
        index += 1;
    }
    let text = |i: usize| row.get::<_, String>(i);
    let collections: Option<String> = row.get(index + 15)?;
    let mut creators: Vec<Creator> = serde_json::from_str(&text(index + 2)?).unwrap_or_default();
    let people: Map<String, Json> = row.get::<_, Option<String>>(index + 19)?.and_then(|p| serde_json::from_str(&p).ok()).unwrap_or_default();
    for (position, creator) in creators.iter_mut().enumerate() {
        creator.person_id = people.get(&position.to_string()).and_then(Json::as_str).map(String::from);
    }
    Ok(Source {
        id: text(index)?,
        kind: text(index + 1)?,
        creators,
        tags: serde_json::from_str(&text(index + 3)?).unwrap_or_default(),
        properties: serde_json::from_str(&text(index + 4)?).unwrap_or_default(),
        starred: row.get::<_, i64>(index + 5)? != 0,
        index_status: text(index + 6)?,
        index_error: row.get(index + 7)?,
        indexed_chunks: row.get(index + 8)?,
        index_total: row.get(index + 9)?,
        origin: row.get(index + 10)?,
        origin_key: row.get(index + 11)?,
        added_at: row.get(index + 12)?,
        updated_at: row.get(index + 13)?,
        trashed_at: row.get(index + 14)?,
        collections: collections
            .map(|value| value.split('\u{1f}').map(String::from).collect())
            .unwrap_or_default(),
        note_count: row.get(index + 16)?,
        annotation_count: row.get(index + 17)?,
        appearance: serde_json::from_str(&text(index + 18)?).unwrap_or_default(),
        fields: {
            let mut fields = fields;
            reading::decorate(&mut fields, row.get(index + 20)?, row.get(index + 21)?, row.get(index + 22)?);
            icons::decorate(&mut fields, [row.get(index + 23)?, row.get(index + 24)?, row.get(index + 25)?]);
            fields
        },
    })
}

fn read_note(r: &Row) -> rusqlite::Result<Note> {
    Ok(Note {
        id: r.get(0)?,
        source_id: r.get(1)?,
        title: r.get(2)?,
        body: r.get(3)?,
        origin_key: r.get(4)?,
        created_at: r.get(5)?,
        updated_at: r.get(6)?,
        fields: serde_json::from_str(&r.get::<_, String>(7)?).unwrap_or_default(),
        properties: serde_json::from_str(&r.get::<_, String>(8)?).unwrap_or_default(),
        appearance: serde_json::from_str(&r.get::<_, String>(9)?).unwrap_or_default(),
    })
}

/// Shallow merge: each key of `patch` replaces the one in `base`; null removes it.
fn merge_json(mut base: Map<String, Json>, patch: &Map<String, Json>) -> Map<String, Json> {
    for (key, value) in patch {
        if value.is_null() {
            base.remove(key);
        } else {
            base.insert(key.clone(), value.clone());
        }
    }
    base
}

fn json_to_sql(value: &Json) -> Value {
    match value {
        Json::Null => Value::Null,
        Json::Bool(b) => Value::Integer(*b as i64),
        Json::Number(n) => n.as_i64().map(Value::Integer).unwrap_or_else(|| Value::Real(n.as_f64().unwrap_or(0.0))),
        Json::String(s) if s.trim().is_empty() => Value::Null,
        Json::String(s) => Value::Text(s.trim().to_string()),
        other => Value::Text(other.to_string()),
    }
}

fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tag in tags {
        let tag = tag.trim();
        if !tag.is_empty() && !out.iter().any(|t| t.eq_ignore_ascii_case(tag)) {
            out.push(tag.to_string());
        }
    }
    out
}

fn input_patch(input: &SourceInput) -> Map<String, Json> {
    let mut patch = input.fields.clone();
    patch.insert("kind".into(), Json::from(input.kind.clone()));
    patch.insert("creators".into(), serde_json::to_value(&input.creators).unwrap_or_default());
    patch.insert("tags".into(), Json::from(input.tags.clone()));
    patch.insert("replaceProperties".into(), Json::Object(input.properties.clone()));
    patch
}

pub(crate) fn insert_source_row(db: &Connection, id: &str, input: &SourceInput, now: i64) -> Result<()> {
    let mut columns = vec!["id", "kind", "creators", "tags", "properties", "origin", "origin_key", "added_at", "updated_at", "index_status"];
    let mut values: Vec<Value> = vec![
        Value::Text(id.into()),
        Value::Text(input.kind.clone()),
        Value::Text(creators_json(&input.creators)?),
        Value::Text(serde_json::to_string(&normalize_tags(&input.tags)).map_err(e)?),
        Value::Text(Json::Object(input.properties.clone()).to_string()),
        input.origin.clone().map(Value::Text).unwrap_or(Value::Null),
        input.origin_key.clone().map(Value::Text).unwrap_or(Value::Null),
        Value::Integer(input.added_at.unwrap_or(now)),
        Value::Integer(now),
        Value::Text(input.index_status.clone().unwrap_or_else(|| "pending".into())),
    ];
    for (name, column) in TEXT_FIELDS.iter().chain(NUMBER_FIELDS) {
        if DERIVED_FIELDS.contains(name) {
            continue;
        }
        if let Some(value) = input.fields.get(*name) {
            columns.push(column);
            values.push(json_to_sql(value));
        }
    }
    if !input.fields.contains_key("title") {
        columns.push("title");
        values.push(Value::Text(String::new()));
    }
    let placeholders = vec!["?"; columns.len()].join(", ");
    db.execute(
        &format!("INSERT INTO sources({}) VALUES ({placeholders})", columns.join(", ")),
        params_from_iter(values.iter()),
    )
    .map_err(e)?;
    // The workspace's metadata rules fix every new source (the callers sync and index it next).
    rules::run(db, id, None, None).map(|_| ())
}

fn patch_source_row(db: &Connection, id: &str, patch: &Map<String, Json>, now: i64) -> Result<()> {
    let mut sets = vec!["updated_at = ?".to_string()];
    let mut values: Vec<Value> = vec![Value::Integer(now)];
    let lookup_before = lookup_ids(db, id, patch)?;
    for (name, column) in TEXT_FIELDS.iter().chain(NUMBER_FIELDS) {
        if DERIVED_FIELDS.contains(name) {
            continue;
        }
        if let Some(value) = patch.get(*name) {
            sets.push(format!("{column} = ?"));
            values.push(if *column == "title" && value.is_null() { Value::Text(String::new()) } else { json_to_sql(value) });
        }
    }
    if let Some(kind) = patch.get("kind").and_then(Json::as_str) {
        sets.push("kind = ?".into());
        values.push(Value::Text(kind.into()));
    }
    if let Some(creators) = patch.get("creators") {
        let creators: Vec<Creator> = serde_json::from_value(creators.clone()).map_err(e)?;
        sets.push("creators = ?".into());
        values.push(Value::Text(creators_json(&creators)?));
    }
    if let Some(tags) = patch.get("tags") {
        let tags: Vec<String> = serde_json::from_value(tags.clone()).map_err(e)?;
        sets.push("tags = ?".into());
        values.push(Value::Text(serde_json::to_string(&normalize_tags(&tags)).map_err(e)?));
    }
    if let Some(starred) = patch.get("starred").and_then(Json::as_bool) {
        sets.push("starred = ?".into());
        values.push(Value::Integer(starred as i64));
    }
    if let Some(Json::Object(appearance)) = patch.get("appearance") {
        let current: String = db
            .query_row("SELECT appearance FROM sources WHERE id = ?", [id], |r| r.get(0))
            .optional()
            .map_err(e)?
            .ok_or("Source not found")?;
        sets.push("appearance = ?".into());
        values.push(Value::Text(Json::Object(merge_json(serde_json::from_str(&current).unwrap_or_default(), appearance)).to_string()));
    }
    if let Some(Json::Object(replace)) = patch.get("replaceProperties") {
        sets.push("properties = ?".into());
        values.push(Value::Text(Json::Object(replace.clone()).to_string()));
    } else if let Some(Json::Object(properties)) = patch.get("properties") {
        let current: String = db
            .query_row("SELECT properties FROM sources WHERE id = ?", [id], |r| r.get(0))
            .optional()
            .map_err(e)?
            .ok_or("Source not found")?;
        let merged = merge_json(serde_json::from_str(&current).unwrap_or_default(), properties);
        sets.push("properties = ?".into());
        values.push(Value::Text(Json::Object(merged).to_string()));
    }
    // A different file invalidates the text index; the right-hand side sees the old row.
    if let Some(path) = patch.get("filePath") {
        sets.push("index_status = CASE WHEN coalesce(file_path, '') <> coalesce(?, '') THEN 'pending' ELSE index_status END".into());
        values.push(json_to_sql(path));
    }
    values.push(Value::Text(id.into()));
    let changed = db
        .execute(&format!("UPDATE sources SET {} WHERE id = ?", sets.join(", ")), params_from_iter(values.iter()))
        .map_err(e)?;
    if changed == 0 {
        return Err("Source not found".into());
    }
    // A new identifier means a new lookup.
    if lookup_before.is_some() && lookup_ids(db, id, patch)? != lookup_before {
        db.execute(
            "UPDATE sources SET enrich_status = CASE WHEN coalesce(nullif(doi, ''), nullif(pmid, ''), nullif(openalex_id, '')) IS NULL THEN NULL ELSE 'pending' END,
               enrich_error = NULL, enrich_attempts = 0, enrich_after = NULL WHERE id = ?",
            [id],
        )
        .map_err(e)?;
    }
    Ok(())
}

/// The identifiers a source is looked up by, when `patch` touches any of them.
fn lookup_ids(db: &Connection, id: &str, patch: &Map<String, Json>) -> Result<Option<(Option<String>, Option<String>, Option<String>)>> {
    if !LOOKUP_FIELDS.iter().any(|f| patch.contains_key(*f)) {
        return Ok(None);
    }
    db.query_row("SELECT nullif(doi, ''), nullif(pmid, ''), nullif(openalex_id, '') FROM sources WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()
        .map_err(e)
}

/// Creators as stored: without the person ids that are only added when reading.
fn creators_json(creators: &[Creator]) -> Result<String> {
    let bare: Vec<Creator> = creators.iter().cloned().map(|c| Creator { person_id: None, ..c }).collect();
    serde_json::to_string(&bare).map_err(e)
}

/// Keeps the tables around a source in step with what a write changed (`None`: a new source).
fn sync_graph(db: &Connection, id: &str, patch: Option<&Map<String, Json>>) -> Result<()> {
    let has = |key: &str| patch.is_none_or(|p| p.contains_key(key));
    if has("creators") {
        graph::sync_people(db, id, true)?;
    }
    if has("containerTitle") || has("issn") || has("publisher") {
        graph::sync_venue(db, id)?;
    }
    if patch.is_none() {
        db.execute(
            "UPDATE sources SET enrich_status = 'pending' WHERE id = ? AND enrich_status IS NULL
               AND coalesce(nullif(doi, ''), nullif(pmid, ''), nullif(openalex_id, '')) IS NOT NULL",
            [id],
        )
        .map_err(e)?;
    }
    // No identifier, but a title and an author to go by: looked up by title (OpenAlex, then
    // Crossref, then Semantic Scholar), which must agree on the year or an author.
    if patch.is_none() || has("title") || has("creators") {
        // Prepared once: this runs for every source of a bulk import.
        db.prepare_cached(QUEUE_TITLE_LOOKUP).map_err(e)?.execute([id]).map_err(e)?;
    }
    if LOOKUP_FIELDS.iter().any(|f| has(f)) {
        graph::relink_citations(db, id)?;
    }
    if has("properties") || has("replaceProperties") {
        properties::sync_choices(db, id)?;
    }
    Ok(())
}

/// Rewrites the metadata FTS row for one source (title, creators, notes, identifiers...,
/// and the text of plugin fields declared `searchable`).
pub(crate) fn refresh_fts(db: &Connection, id: &str) -> Result<()> {
    stem::delete_source(db, id)?;
    db.execute("DELETE FROM sources_fts WHERE rowid = (SELECT rowid FROM sources WHERE id = ?)", [id])
        .map_err(e)?;
    db.execute(
        "INSERT INTO sources_fts(rowid, title, creators, container, abstract, tags, notes, identifiers, plugins)
         SELECT s.rowid, s.title || ' ' || coalesce(s.short_title, ''),
           (SELECT group_concat(coalesce(json_extract(c.value, '$.family'), '') || ' ' ||
                                coalesce(json_extract(c.value, '$.given'), '') || ' ' ||
                                coalesce(json_extract(c.value, '$.literal'), ''), ' ')
              FROM json_each(s.creators) c),
           coalesce(s.container_title, '') || ' ' || coalesce(s.container_short, '') || ' ' || coalesce(s.publisher, ''),
           coalesce(s.abstract, ''),
           (SELECT group_concat(t.value, ' ') FROM json_each(s.tags) t),
           (SELECT group_concat(n.title || ' ' || n.body, ' ') FROM notes n WHERE n.source_id = s.id),
           concat_ws(' ', s.doi, s.isbn, s.issn, s.pmid, s.pmcid, s.arxiv_id, s.citation_key, s.url, s.extra, s.year),
           coalesce((SELECT group_concat(t.atom, ' ') FROM plugin_fields pf
              JOIN plugin_data_plugins p ON p.plugin_id = pf.plugin_id AND p.state = 'active'
              JOIN json_each(p.declaration, '$.itemFields.queryable') q
                ON json_extract(q.value, '$.field') = pf.field AND json_extract(q.value, '$.searchable') = 1,
              json_tree(pf.data) t
            WHERE pf.item_id = s.id AND t.type IN ('text', 'integer', 'real')), '')
         FROM sources s WHERE s.id = ?",
        [id],
    )
    .map_err(e)?;
    stem::refresh_source(db, id)
}

/// Filter syntax: every word must match, as a prefix ("heal inco" finds "health income").
pub(crate) fn fts_phrase(text: &str) -> Option<String> {
    let terms: Vec<String> = words(text).into_iter().map(|t| format!("\"{t}\"*")).collect();
    (!terms.is_empty()).then(|| terms.join(" "))
}

/// Ranking syntax: any word may match and bm25 rewards passages that match more of them.
/// Whole words only, so "off" does not match "offer"; a longer last word is still a
/// prefix, which keeps search-as-you-type useful.
pub(crate) fn fts_any(text: &str) -> Option<String> {
    fts_any_prefix(text, 4)
}

/// The query's quoted phrases (`"intensive care unit"`), each matched as its words in that
/// order (an FTS5 phrase, function words included), all of them required. None without a
/// closed pair of quotes.
pub(crate) fn fts_phrases(text: &str) -> Option<String> {
    let parts: Vec<&str> = text.split('"').collect();
    let phrases: Vec<String> = parts
        .iter()
        .enumerate()
        // Odd parts are inside quotes when a closing quote follows.
        .filter(|(i, _)| i % 2 == 1 && *i + 1 < parts.len())
        .map(|(_, part)| part.split(|c: char| !c.is_alphanumeric()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" "))
        .filter(|phrase| !phrase.is_empty())
        .map(|phrase| format!("\"{phrase}\""))
        .collect();
    (!phrases.is_empty()).then(|| phrases.join(" AND "))
}

/// Any word matches; the last one also as a prefix once it has `min_prefix` characters.
pub(crate) fn fts_any_prefix(text: &str, min_prefix: usize) -> Option<String> {
    let words = words(text);
    let last = words.len().saturating_sub(1);
    let terms: Vec<String> = words
        .iter()
        .enumerate()
        .map(|(i, t)| if i == last && t.chars().count() >= min_prefix { format!("\"{t}\"*") } else { format!("\"{t}\"") })
        .collect();
    (!terms.is_empty()).then(|| terms.join(" OR "))
}

fn words(text: &str) -> Vec<String> {
    // Function words carry no topic; questions like "how do people…" match on the rest.
    const STOP: &[&str] = &["a", "an", "and", "are", "as", "at", "be", "by", "can", "did", "do", "does", "for", "from", "has", "have", "how", "i", "in", "is", "it", "its", "of", "on", "or", "than", "that", "the", "their", "there", "these", "they", "this", "to", "was", "we", "were", "what", "when", "where", "which", "who", "why", "with"];
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|t| !t.is_empty() && !STOP.contains(&t.to_lowercase().as_str()))
        .map(|t| t.replace('"', ""))
        .collect()
}

fn where_clause(query: &ListQuery) -> (String, Vec<Value>) {
    let mut conditions: Vec<String> = Vec::new();
    let mut values: Vec<Value> = Vec::new();
    match query.scope.as_deref().unwrap_or("all") {
        "trashed" => conditions.push("s.trashed_at IS NOT NULL AND s.merged_into IS NULL".into()),
        scope => {
            conditions.push("s.trashed_at IS NULL".into());
            match scope {
                "starred" => conditions.push("s.starred = 1".into()),
                "unfiled" => conditions.push("NOT EXISTS (SELECT 1 FROM source_collections sc WHERE sc.source_id = s.id)".into()),
                "attention" => conditions.push("s.index_status IN ('failed','missing','no_text')".into()),
                "indexing" => conditions.push("s.index_status IN ('pending','indexing')".into()),
                "ready" => conditions.push("s.index_status = 'ready'".into()),
                "retracted" => conditions.push("s.retracted = 1 AND s.retraction_dismissed = 0".into()),
                "flagged" => conditions.push("((s.retracted = 1 OR s.retraction_kind IS NOT NULL) AND s.retraction_dismissed = 0)".into()),
                // Reading (reading.rs): what was read lately, and what is queued: in progress,
                // or marked unread by hand.
                "recent" => conditions.push(format!("{} IS NOT NULL", reading::LAST_READ_SQL)),
                "toread" => conditions.push(TO_READ.into()),
                _ => {}
            }
        }
    }
    if let Some(collection) = &query.collection_id {
        // A collection includes items filed in any of its sub-collections.
        conditions.push(
            "s.id IN (SELECT sc.source_id FROM source_collections sc WHERE sc.collection_id IN (
               WITH RECURSIVE tree(id) AS (SELECT ? UNION ALL SELECT c.id FROM collections c JOIN tree ON c.parent_id = tree.id)
               SELECT id FROM tree))"
                .into(),
        );
        values.push(Value::Text(collection.clone()));
    }
    if let Some(tag) = &query.tag {
        conditions.push(if query.tag_exact { "EXISTS (SELECT 1 FROM json_each(s.tags) t WHERE t.value = ?)".into() } else { tag_ops::tag_family_condition("?") });
        values.push(Value::Text(tag.clone()));
    }
    if let Some(kind) = &query.kind {
        conditions.push("s.kind = ?".into());
        values.push(Value::Text(kind.clone()));
    }
    if let Some(item_type) = &query.item_type {
        conditions.push("s.item_type = ?".into());
        values.push(Value::Text(item_type.clone()));
    }
    if let Some(ids) = &query.ids {
        if ids.is_empty() {
            conditions.push("0".into());
        } else {
            conditions.push(format!("(s.id IN ({0}) OR s.file_hash IN ({0}))", vec!["?"; ids.len()].join(",")));
            values.extend(ids.iter().map(|id| Value::Text(id.clone())));
            values.extend(ids.iter().map(|id| Value::Text(id.clone())));
        }
    }
    if let Some(from) = query.year_from {
        conditions.push("s.year >= ?".into());
        values.push(Value::Integer(from));
    }
    if let Some(to) = query.year_to {
        conditions.push("s.year <= ?".into());
        values.push(Value::Integer(to));
    }
    if let Some(phrase) = query.text.as_deref().and_then(fts_phrase) {
        conditions.push("s.rowid IN (SELECT rowid FROM sources_fts WHERE sources_fts MATCH ?)".into());
        values.push(Value::Text(phrase));
    }
    for (condition, bound) in query.filters.iter().filter_map(filters::condition) {
        conditions.push(condition);
        values.extend(bound);
    }
    (format!("WHERE {}", conditions.join(" AND ")), values)
}

/// Queued to read: in progress, or marked unread by hand (reading.rs).
const TO_READ: &str = "(s.read_state = 'reading' OR (coalesce(nullif(s.read_state, ''), 'unread') = 'unread' AND EXISTS (SELECT 1 FROM source_reading r WHERE r.source_id = s.id AND r.manual = 1)))";

/// The source change log's kinds (changes.rs) for everything `counts` reads of the whole
/// library: sources added or removed, trashed, merged, starred, filed, their index status
/// (`text`), retraction, read state and reading.
const COUNTED_CHANGES: &[&str] = &["added", "removed", "trashed", "merged", "starred", "collections", "text", "retracted", "retractionDismissed", "readState", "reading"];

/// Whether `counts` describes the whole library: nothing narrows it but the scope, which counts ignore.
fn counts_whole_library(query: &ListQuery) -> bool {
    query.collection_id.is_none()
        && query.tag.is_none()
        && query.kind.is_none()
        && query.item_type.is_none()
        && query.ids.is_none()
        && query.text.is_none()
        && query.filters.is_empty()
        && query.year_from.is_none()
        && query.year_to.is_none()
}

fn counts(db: &Connection, query: &ListQuery) -> Result<Counts> {
    // Counts describe the current collection/tag/text filter, independent of scope.
    let mut base = query.clone();
    base.scope = Some("everything".into());
    let (clause, values) = where_clause(&base);
    let clause = clause.replacen("s.trashed_at IS NULL", "1", 1);
    db.query_row(
        &format!(
            "SELECT
               sum(s.trashed_at IS NULL),
               sum(s.trashed_at IS NOT NULL AND s.merged_into IS NULL),
               sum(s.trashed_at IS NULL AND s.starred = 1),
               sum(s.trashed_at IS NULL AND NOT EXISTS (SELECT 1 FROM source_collections sc WHERE sc.source_id = s.id)),
               sum(s.trashed_at IS NULL AND s.index_status = 'ready'),
               sum(s.trashed_at IS NULL AND s.index_status IN ('pending','indexing')),
               sum(s.trashed_at IS NULL AND s.index_status IN ('failed','missing','no_text')),
               sum(s.trashed_at IS NULL AND s.retracted = 1 AND s.retraction_dismissed = 0),
               sum(s.trashed_at IS NULL AND {TO_READ}),
               sum(s.trashed_at IS NULL AND {} IS NOT NULL)
             FROM sources s {clause}",
            reading::LAST_READ_SQL
        ),
        params_from_iter(values.iter()),
        |r| {
            let n = |i: usize| r.get::<_, Option<i64>>(i).map(|v| v.unwrap_or(0));
            Ok(Counts { all: n(0)?, trashed: n(1)?, starred: n(2)?, unfiled: n(3)?, ready: n(4)?, indexing: n(5)?, attention: n(6)?, retracted: n(7)?, to_read: n(8)?, recent: n(9)? })
        },
    )
    .map_err(e)
}

fn vector_blob(vector: &[f32]) -> Result<Vec<u8>> {
    if vector.len() != EMBEDDING_DIMENSIONS {
        return Err(format!("Expected a {EMBEDDING_DIMENSIONS}-dimension embedding, got {}", vector.len()));
    }
    Ok(vector.iter().flat_map(|v| v.to_le_bytes()).collect())
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tag_analysis_tests;
#[cfg(test)]
mod field_query_tests;
