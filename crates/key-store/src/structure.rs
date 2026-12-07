// The document structure layout analysis found for a source (blocks in reading order with
// their sentences and geometry, page sizes, pictures), kept as the indexer's JSON so reading
// mode can show the document as text (key-reflow reflow.rs). One row per source; analysing the
// source again replaces it, and a source read without layout analysis has none.
use crate::{Result, Store, e, now_ms};
use rusqlite::{Connection, OptionalExtension, params};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS source_structure (
  source_id TEXT PRIMARY KEY,
  file_hash TEXT NOT NULL,
  engine TEXT NOT NULL,
  layout TEXT NOT NULL,
  stored_at INTEGER NOT NULL
);
";

pub(crate) fn ensure_schema(db: &Connection) -> Result<()> {
    db.execute_batch(SCHEMA).map_err(e)
}

/// A source's stored structure.
#[derive(Clone, Debug)]
pub struct StoredStructure {
    pub file_hash: String,
    pub engine: String,
    /// key-reflow's `Layout` as JSON.
    pub layout: String,
    pub stored_at: i64,
}

impl Store {
    pub fn set_structure(&self, source_id: &str, file_hash: &str, engine: &str, layout: &str) -> Result<()> {
        self.db()?
            .execute(
                "INSERT INTO source_structure(source_id, file_hash, engine, layout, stored_at) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(source_id) DO UPDATE SET file_hash = ?2, engine = ?3, layout = ?4, stored_at = ?5",
                params![source_id, file_hash, engine, layout, now_ms()],
            )
            .map(|_| ())
            .map_err(e)
    }

    pub fn structure(&self, source_id: &str) -> Result<Option<StoredStructure>> {
        self.read()?
            .query_row("SELECT file_hash, engine, layout, stored_at FROM source_structure WHERE source_id = ?", [source_id], |r| {
                Ok(StoredStructure { file_hash: r.get(0)?, engine: r.get(1)?, layout: r.get(2)?, stored_at: r.get(3)? })
            })
            .optional()
            .map_err(e)
    }

    pub fn clear_structure(&self, source_id: &str) -> Result<()> {
        self.db()?.execute("DELETE FROM source_structure WHERE source_id = ?", [source_id]).map(|_| ()).map_err(e)
    }
}

/// The first page's front matter (key-reflow's `FrontMatter`) in a stored structure.
#[derive(Clone, Debug, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Front {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    authors: Vec<String>,
    #[serde(default)]
    affiliations: Vec<String>,
    #[serde(default)]
    corresponding: Option<String>,
    #[serde(default, rename = "abstract")]
    abstract_text: Option<String>,
    #[serde(default)]
    keywords: Vec<String>,
}

/// How alike the first page's title must be to the library's before the page may fill its
/// other fields: a lower score says the PDF's first page is another work (a cover sheet, a
/// supplement) or the title came from a lookup of something else.
const SAME_WORK: f64 = 0.8;

impl Store {
    /// Fills a source's empty fields from its PDF's first page as layout analysis read it:
    /// the title when the source still has the file's name, the authors when it has none, the
    /// abstract when it has none. Waits while a metadata lookup is queued or running (a lookup
    /// fills better), checks the page's title against the library's, and leaves fields the
    /// person edited alone. Answers the fields it filled.
    pub fn fill_from_first_page(&self, id: &str) -> Result<Vec<String>> {
        let Some(stored) = self.structure(id)? else { return Ok(Vec::new()) };
        let Some(front) = serde_json::from_str::<serde_json::Value>(&stored.layout)
            .ok()
            .and_then(|layout| layout.get("front").cloned())
            .and_then(|front| serde_json::from_value::<Front>(front).ok())
        else {
            return Ok(Vec::new());
        };
        let Some(page_title) = front.title.as_deref().map(str::trim).filter(|t| !t.is_empty()) else { return Ok(Vec::new()) };
        let lookup: Option<(Option<String>, Option<i64>)> = self
            .read()?
            .query_row("SELECT enrich_status, enrich_after FROM sources WHERE id = ? AND trashed_at IS NULL", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .map_err(e)?;
        let Some((status, retry_at)) = lookup else { return Ok(Vec::new()) };
        let waiting = matches!(status.as_deref(), Some("pending" | "requested" | "backfill")) || (status.as_deref() == Some("failed") && retry_at.is_some());
        if waiting {
            return Ok(Vec::new());
        }
        let Some(source) = self.source(id)? else { return Ok(Vec::new()) };
        let placeholder = self.identification(id)?.and_then(|r| r.placeholder);
        let title = source.title().trim();
        let named_by_file = title.is_empty() || placeholder.as_deref().is_some_and(|p| crate::graph::name_key(p) == crate::graph::name_key(title));
        if !named_by_file && crate::identify::title_similarity(page_title, title) < SAME_WORK {
            return Ok(Vec::new());
        }
        let edited = self.edited_fields(id)?;
        let free = |field: &str| !edited.iter().any(|f| f == field);
        let mut candidate = crate::ingest::Candidate::default();
        if named_by_file && free("title") && crate::identify::plausible_title(page_title, placeholder.as_deref()).is_some() {
            candidate.fields.insert("title".into(), serde_json::Value::from(page_title));
        }
        if source.field("abstract").is_none_or(|a| a.trim().is_empty()) && free("abstract") {
            if let Some(text) = front.abstract_text.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
                candidate.fields.insert("abstract".into(), serde_json::Value::from(text));
            }
        }
        if source.creators.is_empty() && free("creators") {
            candidate.authors = front.authors.clone();
        }
        if candidate.fields.is_empty() && candidate.authors.is_empty() {
            return Ok(Vec::new());
        }
        // Kept with the origin record only: Key has no fields for these.
        candidate.keywords = front.keywords.clone();
        if !front.affiliations.is_empty() {
            candidate.fields.insert("affiliations".into(), serde_json::Value::from(front.affiliations.clone()));
        }
        if let Some(corresponding) = &front.corresponding {
            candidate.fields.insert("correspondingAuthor".into(), serde_json::Value::from(corresponding.as_str()));
        }
        let origin = serde_json::json!({ "kind": "pdf", "label": "the PDF's first page" });
        Ok(self.reconcile(id, &candidate, &origin, &[])?.changed)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn keeps_one_structure_per_source() {
        let dir = tempfile::tempdir().unwrap();
        let store = crate::Store::open(dir.path()).unwrap();
        assert!(store.structure("s1").unwrap().is_none());
        store.set_structure("s1", "h1", "layout", "{\"a\":1}").unwrap();
        store.set_structure("s1", "h2", "layout-onnx", "{\"a\":2}").unwrap();
        let found = store.structure("s1").unwrap().unwrap();
        assert_eq!((found.file_hash.as_str(), found.engine.as_str(), found.layout.as_str()), ("h2", "layout-onnx", "{\"a\":2}"));
        store.clear_structure("s1").unwrap();
        assert!(store.structure("s1").unwrap().is_none());
    }
}
