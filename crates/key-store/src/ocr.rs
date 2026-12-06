// Text recognised in a scanned PDF's pages (org.key.ocr, the `ocr.engine` seam's provider),
// kept per file hash and page in the `pdf.text` page shape: characters with bounds as fractions
// of the page (left, top, right, bottom). The pages stand in for PDFium's where it finds no
// text: indexing chunks them (key-index), the reader shows and finds them, and annotations
// anchor to them (`reanchor::with_ocr`). They belong to the file's content, so the same file in
// another source shares them and a changed file has none until it is recognised again.
use crate::reanchor::PageChars;
use crate::{Result, Store, e, now_ms};
use rusqlite::{Connection, params};
use serde_json::{Value as Json, json};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS ocr_pages (
  file_hash TEXT NOT NULL,
  page INTEGER NOT NULL,
  engine TEXT NOT NULL,
  languages TEXT NOT NULL DEFAULT '[]',
  chars TEXT NOT NULL,
  recognized_at INTEGER NOT NULL,
  PRIMARY KEY (file_hash, page)
);
";

pub(crate) fn ensure_schema(db: &Connection) -> Result<()> {
    db.execute_batch(SCHEMA).map_err(e)
}

/// A page's recognised text: the engine that read it, the languages it found or was asked for,
/// and its characters as `PageChars`.
#[derive(Clone, Debug, PartialEq)]
pub struct OcrPage {
    pub engine: String,
    pub languages: Vec<String>,
    pub text: PageChars,
}

impl OcrPage {
    /// The page as the `pdf.text` seam's `page` answers it.
    pub fn to_seam(&self) -> Json {
        page_json(&self.text)
    }

    /// The page as the reader's `NativeTextPage` (`{page, text, characters}`).
    pub fn to_native(&self) -> Json {
        let characters: Vec<Json> = self
            .text
            .chars
            .iter()
            .map(|(value, bounds)| match bounds {
                Some([l, t, r, b]) => json!({ "value": value, "bounds": { "left": l, "top": t, "right": r, "bottom": b } }),
                None => json!({ "value": value }),
            })
            .collect();
        let text: String = self.text.chars.iter().map(|(v, _)| v.as_str()).collect();
        json!({ "page": self.text.page, "text": text, "characters": characters })
    }
}

fn page_json(page: &PageChars) -> Json {
    let chars: Vec<Json> = page.chars.iter().map(|(value, bounds)| json!({ "value": value, "bounds": bounds })).collect();
    json!({ "page": page.page, "chars": chars })
}

/// Whether a page has text worth reading (not only whitespace).
pub fn has_text(page: &PageChars) -> bool {
    page.chars.iter().any(|(v, _)| !v.trim().is_empty())
}

impl Store {
    /// Keeps the recognised pages of the file `file_hash`, replacing those pages' earlier text.
    pub fn set_ocr_pages(&self, file_hash: &str, engine: &str, languages: &[String], pages: &[PageChars]) -> Result<()> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let languages = serde_json::to_string(languages).map_err(e)?;
        for page in pages {
            let chars = serde_json::to_string(&page_json(page)["chars"]).map_err(e)?;
            tx.execute(
                "INSERT INTO ocr_pages(file_hash, page, engine, languages, chars, recognized_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(file_hash, page) DO UPDATE SET engine = ?3, languages = ?4, chars = ?5, recognized_at = ?6",
                params![file_hash, page.page as i64, engine, languages, chars, now_ms()],
            )
            .map_err(e)?;
        }
        tx.commit().map_err(e)
    }

    /// The recognised pages of the file `file_hash`, by page.
    pub fn ocr_pages(&self, file_hash: &str) -> Result<Vec<OcrPage>> {
        let db = self.read()?;
        let mut statement = db.prepare("SELECT page, engine, languages, chars FROM ocr_pages WHERE file_hash = ? ORDER BY page").map_err(e)?;
        let rows = statement
            .query_map([file_hash], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))
            .map_err(e)?;
        let mut out = Vec::new();
        for row in rows {
            let (page, engine, languages, chars) = row.map_err(e)?;
            let chars: Json = serde_json::from_str(&chars).map_err(e)?;
            let Some(text) = PageChars::from_seam(&json!({ "page": page, "chars": chars })) else { continue };
            out.push(OcrPage { engine, languages: serde_json::from_str(&languages).unwrap_or_default(), text });
        }
        Ok(out)
    }

    /// PDFs whose analysis found no text (`no_text`) and whose file no engine has tried yet,
    /// newest first: what text recognition takes up in the background.
    pub fn sources_awaiting_ocr(&self, limit: usize) -> Result<Vec<String>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(
                "SELECT s.id FROM sources s WHERE s.kind = 'pdf' AND s.trashed_at IS NULL AND s.index_status = 'no_text'
                 AND s.file_hash IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ocr_pages o WHERE o.file_hash = s.file_hash)
                 ORDER BY s.added_at DESC LIMIT ?",
            )
            .map_err(e)?;
        let rows = statement.query_map([limit as i64], |r| r.get::<_, String>(0)).map_err(e)?;
        rows.collect::<std::result::Result<Vec<_>, _>>().map_err(e)
    }

    /// Forgets the recognised text of the file `file_hash`.
    pub fn clear_ocr_pages(&self, file_hash: &str) -> Result<()> {
        self.db()?.execute("DELETE FROM ocr_pages WHERE file_hash = ?", [file_hash]).map(|_| ()).map_err(e)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognised_pages_are_kept_per_file_and_page() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let page = |n: usize, text: &str| PageChars { page: n, chars: text.chars().enumerate().map(|(i, c)| (c.to_string(), Some([i as f32 / 100.0, 0.1, (i + 1) as f32 / 100.0, 0.12]))).collect() };
        store.set_ocr_pages("h1", "vision", &["ja".into()], &[page(0, "日本語"), page(2, "текст")]).unwrap();
        store.set_ocr_pages("h1", "tesseract", &[], &[page(2, "text")]).unwrap();
        let kept = store.ocr_pages("h1").unwrap();
        assert_eq!(kept.iter().map(|p| (p.text.page, p.engine.as_str())).collect::<Vec<_>>(), vec![(0, "vision"), (2, "tesseract")]);
        assert_eq!(kept[0].text, page(0, "日本語"));
        assert_eq!(kept[0].languages, vec!["ja".to_string()]);
        assert_eq!(kept[0].to_native()["text"], "日本語");
        assert_eq!(kept[0].to_native()["characters"][1]["bounds"]["left"].as_f64().unwrap() as f32, 0.01);
        assert!(store.ocr_pages("h2").unwrap().is_empty());
        // A scanned PDF waits for recognition until its file has been tried.
        let scan = store.insert_source(serde_json::from_value(json!({"kind": "pdf", "title": "Scan", "fileHash": "h2", "indexStatus": "no_text"})).unwrap()).unwrap().id;
        let read = store.insert_source(serde_json::from_value(json!({"kind": "pdf", "title": "Read", "fileHash": "h1", "indexStatus": "no_text"})).unwrap()).unwrap().id;
        assert_eq!(store.sources_awaiting_ocr(10).unwrap(), vec![scan.clone()]);
        assert_ne!(scan, read);
        store.set_ocr_pages("h2", "vision", &[], &[PageChars { page: 0, chars: vec![] }]).unwrap();
        assert!(store.sources_awaiting_ocr(10).unwrap().is_empty());
        store.clear_ocr_pages("h1").unwrap();
        assert!(store.ocr_pages("h1").unwrap().is_empty());
    }
}
