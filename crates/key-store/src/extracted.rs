// A file's text as a reader plugin extracted it, for a kind of file the indexer cannot read
// itself (org.key.epub: an EPUB book's chapters). It is kept per file hash in the shape of a
// document's text by section (key-index `DocumentText`: `{title, sections: [{anchor, heading,
// level, paragraphs}]}`), so indexing chunks it as it chunks a Word document, and a hit opens
// the reader at the section's anchor. It belongs to the file's content: a changed file has none
// until the plugin reads it again.
use crate::{Result, Store, e, now_ms};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value as Json;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS extracted_text (
  file_hash TEXT PRIMARY KEY,
  engine TEXT NOT NULL,
  document TEXT NOT NULL,
  extracted_at INTEGER NOT NULL
);
";

pub(crate) fn ensure_schema(db: &Connection) -> Result<()> {
    db.execute_batch(SCHEMA).map_err(e)
}

impl Store {
    /// Keeps the text `engine` extracted from the file `file_hash` (a `DocumentText` object),
    /// replacing what it kept before.
    pub fn set_extracted_text(&self, file_hash: &str, engine: &str, document: &Json) -> Result<()> {
        if !document.get("sections").is_some_and(Json::is_array) {
            return Err("Extracted text needs its sections".into());
        }
        let text = serde_json::to_string(document).map_err(e)?;
        self.db()?
            .execute(
                "INSERT INTO extracted_text(file_hash, engine, document, extracted_at) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(file_hash) DO UPDATE SET engine = ?2, document = ?3, extracted_at = ?4",
                params![file_hash, engine, text, now_ms()],
            )
            .map(|_| ())
            .map_err(e)
    }

    /// The text extracted from the file `file_hash` and the engine that read it.
    pub fn extracted_text(&self, file_hash: &str) -> Result<Option<(String, Json)>> {
        let db = self.read()?;
        let row: Option<(String, String)> = db
            .query_row("SELECT engine, document FROM extracted_text WHERE file_hash = ?", [file_hash], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .map_err(e)?;
        row.map(|(engine, document)| Ok((engine, serde_json::from_str(&document).map_err(e)?))).transpose()
    }

    /// Sources of `kind` with a file whose text no plugin has extracted yet, newest first.
    pub fn sources_awaiting_extraction(&self, kind: &str, limit: usize) -> Result<Vec<String>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(
                "SELECT s.id FROM sources s WHERE s.kind = ?1 AND s.trashed_at IS NULL AND s.file_path IS NOT NULL
                 AND (s.file_hash IS NULL OR NOT EXISTS (SELECT 1 FROM extracted_text x WHERE x.file_hash = s.file_hash))
                 ORDER BY s.added_at DESC LIMIT ?2",
            )
            .map_err(e)?;
        let rows = statement.query_map(params![kind, limit as i64], |r| r.get::<_, String>(0)).map_err(e)?;
        rows.collect::<std::result::Result<Vec<_>, _>>().map_err(e)
    }

    /// Forgets the text extracted from the file `file_hash`.
    pub fn clear_extracted_text(&self, file_hash: &str) -> Result<()> {
        self.db()?.execute("DELETE FROM extracted_text WHERE file_hash = ?", [file_hash]).map(|_| ()).map_err(e)
    }
}

#[cfg(test)]
mod tests {
    use crate::Store;
    use serde_json::json;

    #[test]
    fn extracted_text_is_kept_by_file_and_listed_until_read() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join("ws")).unwrap();
        let file = dir.path().join("book.epub");
        std::fs::write(&file, b"PK").unwrap();
        let id = store
            .insert_source(serde_json::from_value(json!({"kind": "epub", "title": "Book", "filePath": file, "fileHash": "bookhash"})).unwrap())
            .unwrap()
            .id;
        assert_eq!(store.sources_awaiting_extraction("epub", 5).unwrap(), vec![id.clone()]);
        assert!(store.set_extracted_text("bookhash", "epub", &json!({"title": "Book"})).is_err());
        let document = json!({"title": "Book", "sections": [{"anchor": "heading:c0", "heading": "One", "level": 1, "paragraphs": ["Text."]}]});
        store.set_extracted_text("bookhash", "epub", &document).unwrap();
        assert_eq!(store.extracted_text("bookhash").unwrap(), Some(("epub".into(), document)));
        assert!(store.sources_awaiting_extraction("epub", 5).unwrap().is_empty());
        store.clear_extracted_text("bookhash").unwrap();
        assert_eq!(store.extracted_text("bookhash").unwrap(), None);
    }
}
