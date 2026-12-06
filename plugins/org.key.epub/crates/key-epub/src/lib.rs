// org.key.epub: EPUB books in the library, read on this computer. The book's zip is opened with
// limits (archive.rs), its package (OPF), spine and table of contents read (opf.rs), and each
// chapter made safe to show (sanitize.rs): no scripts, styles, handlers or remote loads, the
// book's own pictures inlined. The reader (ui/, over org.key.web's `WebPageReader` and
// org.key.pdf's reading mode) shows the chapters as one page; highlights keep an `epub-cfi`
// anchor (cfi.rs) with their quote, the kind this plugin contributes to `annotation.anchor`.
// The text by section is kept for search (key_store::extracted, chunked by key-index), and the
// book's metadata fills in the source's where it has none.
pub mod archive;
pub mod book;
pub mod cfi;
pub mod opf;
pub mod sanitize;
pub mod xml;

use book::Book;
use key_plugin::{Host, Instance, Service, Store};
use key_reflow::web_reflow::{self, WebDocument};
use serde_json::{Map, Value as Json, json};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

key_plugin::register! {
    id: "org.key.epub",
    manifest: "../../../manifest.json",
    commands: ["epub_book", "epub_anchor", "epub_resolve", "epub_reflow_document", "epub_reflow_locate", "epub_reflow_project", "epub_reflow_resource", "epub_extract", "epub_sweep"],
    start: Epub::start,
    actions: {
        "epub.book" => "epub_book",
        "epub.anchor" => "epub_anchor",
        "epub.resolve" => "epub_resolve",
        "epub.reflow.document" => "epub_reflow_document",
        "epub.reflow.locate" => "epub_reflow_locate",
        "epub.reflow.project" => "epub_reflow_project",
        "epub.reflow.resource" => "epub_reflow_resource",
        "epub.extract" => "epub_extract",
        "epub.sweep" => "epub_sweep",
    },
}

/// The anchor kind this plugin contributes (`annotation.anchor`).
pub const ANCHOR_KIND: &str = "epub-cfi";
/// What extracted the text kept for search.
pub const ENGINE: &str = "epub";

/// A book opened once: the book, its page, and reading mode's document of it (made when asked).
pub struct Opened {
    pub book: Book,
    pub html: String,
    reflow: OnceLock<Arc<WebDocument>>,
}

impl Opened {
    pub fn new(book: Book) -> Self {
        let html = book.html();
        Self { book, html, reflow: OnceLock::new() }
    }

    pub fn reflow(&self) -> Arc<WebDocument> {
        self.reflow.get_or_init(|| Arc::new(web_reflow::assemble(&self.html))).clone()
    }
}

type Key = (PathBuf, Option<SystemTime>, u64);

pub struct Epub {
    store: Store,
    indexer: Option<Service>,
    /// The last few books opened: highlights change often, the book does not.
    cache: Mutex<Vec<(Key, Arc<Opened>)>>,
}

fn arg<T: serde::de::DeserializeOwned>(args: &Json, key: &str) -> Result<T, String> {
    serde_json::from_value(args.get(key).cloned().unwrap_or(Json::Null)).map_err(|e| format!("Invalid {key}: {e}"))
}

/// The source id a call names (`id`, or `source` as the other plugins' actions name it).
fn source_arg(args: &Json) -> Result<String, String> {
    arg::<Option<String>>(args, "id")?.or(arg::<Option<String>>(args, "source")?).filter(|s| !s.trim().is_empty()).ok_or_else(|| "Name the book (its source id)".to_string())
}

/// "Austen, Jane" or "Jane Austen" as a creator.
fn creator(name: &str) -> Json {
    let name = name.trim();
    if let Some((family, given)) = name.split_once(',') {
        return json!({ "family": family.trim(), "given": given.trim(), "role": "author" });
    }
    match name.rsplit_once(' ') {
        Some((given, family)) => json!({ "family": family.trim(), "given": given.trim(), "role": "author" }),
        None => json!({ "literal": name, "role": "author" }),
    }
}

impl Epub {
    pub fn new(store: Store, indexer: Option<Service>) -> Self {
        Self { store, indexer, cache: Mutex::new(Vec::new()) }
    }

    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("library.indexer"))))
    }

    /// The source's book, opened (or from the cache while its file is unchanged).
    pub fn open(&self, id: &str) -> Result<(key_store::Source, Arc<Opened>), String> {
        let source = self.store.source(id)?.ok_or("This book is not in the library")?;
        if source.kind != "epub" {
            return Err("This source is not an EPUB book".into());
        }
        let path = source.file_path().ok_or("This book has no file in the library")?;
        let meta = std::fs::metadata(&path).map_err(|e| format!("The book's file cannot be read: {e}"))?;
        let key: Key = (path.clone(), meta.modified().ok(), meta.len());
        if let Some((_, opened)) = self.cache.lock().map_err(|_| "lock")?.iter().find(|(k, _)| *k == key) {
            return Ok((source, opened.clone()));
        }
        let opened = Arc::new(Opened::new(Book::open(&path)?));
        let mut cache = self.cache.lock().map_err(|_| "lock")?;
        cache.retain(|(k, _)| k.0 != key.0);
        cache.insert(0, (key, opened.clone()));
        cache.truncate(3);
        Ok((source, opened))
    }

    /// `epub.book`: the book's page, its contents and chapters, and its text's fingerprint.
    pub fn book(&self, args: &Json) -> Result<Json, String> {
        let id = source_arg(args)?;
        let (source, opened) = self.open(&id)?;
        // Whether its text is kept for search yet (the reader asks for `epub.extract` if not).
        let kept = self.store.extracted_text(&self.file_hash(&source)?)?.is_some();
        let book = &opened.book;
        let (length, fingerprint) = book.fingerprint();
        let chapters: Vec<Json> = book
            .chapters
            .iter()
            .enumerate()
            .map(|(n, c)| json!({ "title": c.title, "target": format!("c{n}"), "start": c.start, "length": c.length }))
            .collect();
        Ok(json!({
            "id": id,
            "title": if book.metadata.title.is_empty() { source.title().to_string() } else { book.metadata.title.clone() },
            "metadata": book.metadata,
            "html": opened.html,
            "toc": book.toc,
            "chapters": chapters,
            "text": { "length": length, "hash": fingerprint },
            "kept": kept,
        }))
    }

    /// `epub.anchor`: a highlight's anchor for `start..end` of the book's page text.
    pub fn anchor(&self, args: &Json) -> Result<Json, String> {
        let (_, opened) = self.open(&source_arg(args)?)?;
        opened.book.anchor(arg(args, "start")?, arg(args, "end")?).ok_or_else(|| "That is not text of the book".into())
    }

    /// `epub.resolve`: where an EPUB CFI (or a stored anchor) is on the book's page.
    pub fn resolve(&self, args: &Json) -> Result<Json, String> {
        let (_, opened) = self.open(&source_arg(args)?)?;
        let found = match arg::<Option<Json>>(args, "anchor")? {
            Some(anchor) => opened.book.locate(&anchor, ""),
            None => opened.book.resolve(&arg::<String>(args, "cfi")?),
        };
        Ok(found.map_or(Json::Null, |(start, end)| json!({ "start": start, "end": end })))
    }

    /// The book's highlights as the web reader's anchors at their place now, for reading mode.
    fn web_annotations(&self, source_id: &str, book: &Book) -> Result<Vec<Json>, String> {
        let annotations = self.store.annotations(source_id)?;
        Ok(annotations
            .into_iter()
            .filter(|a| a["anchor"]["kind"] == ANCHOR_KIND)
            .filter_map(|mut a| {
                let (start, end) = book.locate(&a["anchor"], a["text"].as_str().unwrap_or(""))?;
                let exact = String::from_utf16_lossy(&book.text_units()[start..end]);
                a["anchor"] = json!({ "kind": "web", "version": 1, "selectors": [
                    { "type": "TextQuoteSelector", "exact": exact, "prefix": "", "suffix": "" },
                    { "type": "TextPositionSelector", "start": start, "end": end },
                ] });
                Some(a)
            })
            .collect())
    }

    fn reflow_document(&self, args: &Json) -> Result<Json, String> {
        let (source, opened) = self.open(&source_arg(args)?)?;
        let doc = opened.reflow();
        let marks = web_reflow::marks(&doc, &self.web_annotations(&source.id, &opened.book)?);
        let at = arg::<Option<usize>>(args, "offset")?.and_then(|offset| web_reflow::item_at(&doc, offset));
        let (length, hash) = doc.fingerprint();
        Ok(json!({ "status": "ready", "document": doc.document, "marks": marks, "at": at, "text": { "length": length, "hash": hash } }))
    }

    fn reflow_locate(&self, args: &Json) -> Result<Json, String> {
        let (_, opened) = self.open(&source_arg(args)?)?;
        let part = arg::<Option<String>>(args, "part")?.unwrap_or_default();
        let found = web_reflow::locate(&opened.reflow(), arg(args, "item")?, &part, arg(args, "start")?, arg(args, "end")?);
        serde_json::to_value(found).map_err(|e| e.to_string())
    }

    fn reflow_project(&self, args: &Json) -> Result<Json, String> {
        let (_, opened) = self.open(&source_arg(args)?)?;
        let doc = opened.reflow();
        let ranges: Vec<Json> = arg(args, "ranges")?;
        Ok(Json::Array(
            ranges
                .iter()
                .map(|r| serde_json::to_value(web_reflow::project(&doc, r["start"].as_u64().unwrap_or(0) as usize, r["end"].as_u64().unwrap_or(0) as usize)).unwrap_or(Json::Null))
                .collect(),
        ))
    }

    fn reflow_resource(&self, args: &Json) -> Result<Json, String> {
        let (_, opened) = self.open(&source_arg(args)?)?;
        let n: usize = arg(args, "resource")?;
        let doc = opened.reflow();
        let src = doc.resources.get(n).ok_or("No such picture in this book")?;
        Ok(json!({ "src": src }))
    }

    fn file_hash(&self, source: &key_store::Source) -> Result<String, String> {
        match source.file_hash() {
            Some(hash) => Ok(hash.to_string()),
            None => key_store::file_hash(&source.file_path().ok_or("This book has no file in the library")?),
        }
    }

    /// Keeps the book's text for search (the source is indexed again) and fills in the source's
    /// title, authors and other details from the book where it has none of its own.
    fn keep_text(&self, source: &key_store::Source, hash: &str, book: &Book) -> Result<usize, String> {
        let document = book.document_text();
        let sections = document["sections"].as_array().map_or(0, Vec::len);
        self.store.set_extracted_text(hash, ENGINE, &document)?;
        let meta = &book.metadata;
        let mut patch = Map::new();
        let named_by_file = source.file_path().and_then(|p| p.file_stem().map(|s| s.to_string_lossy().replace(['_', '-'], " "))).is_some_and(|stem| stem == source.title());
        if !meta.title.is_empty() && (source.title().trim().is_empty() || named_by_file) {
            patch.insert("title".into(), json!(meta.title));
        }
        if source.creators.is_empty() && !meta.creators.is_empty() {
            patch.insert("creators".into(), Json::Array(meta.creators.iter().take(50).map(|c| creator(c)).collect()));
        }
        let empty = |field: &str| source.fields.get(field).is_none_or(|v| v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty()));
        let year = meta.date.as_deref().and_then(|d| d.get(..4)).and_then(|y| y.parse::<i64>().ok());
        for (field, value) in [
            ("language", meta.language.clone().map(Json::from)),
            ("publisher", meta.publisher.clone().map(Json::from)),
            ("isbn", meta.isbn.clone().map(Json::from)),
            ("abstract", meta.description.clone().map(Json::from)),
            ("year", year.map(Json::from)),
        ] {
            if let Some(value) = value.filter(|_| empty(field)) {
                patch.insert(field.into(), value);
            }
        }
        if source.file_hash().is_none() {
            patch.insert("fileHash".into(), json!(hash));
        }
        if !patch.is_empty() {
            self.store.update_source(&source.id, &patch)?;
        }
        self.store.set_index_status(&source.id, "pending", None, 0, 0)?;
        if let Some(indexer) = &self.indexer {
            let _ = indexer("prioritize", &json!({ "keys": [format!("source:{}", source.id)] }));
            let _ = indexer("wake", &json!({}));
        }
        Ok(sections)
    }

    /// `epub.extract`: reads the book again and keeps its text for search.
    pub fn extract(&self, args: &Json) -> Result<Json, String> {
        let id = source_arg(args)?;
        let (source, opened) = self.open(&id)?;
        let hash = self.file_hash(&source)?;
        let sections = self.keep_text(&source, &hash, &opened.book)?;
        Ok(json!({ "source": id, "chapters": opened.book.chapters.len(), "sections": sections }))
    }

    /// `epub.sweep`: the newest books whose text is not kept yet (added since the last run). A
    /// book that cannot be read is marked tried, so it is not taken up again.
    pub fn sweep(&self) -> Result<Json, String> {
        let mut done = Vec::new();
        let mut failed = Vec::new();
        for id in self.store.sources_awaiting_extraction("epub", 4)? {
            match self.extract(&json!({ "id": id })) {
                Ok(_) => done.push(id),
                Err(error) => {
                    if let Some(source) = self.store.source(&id)? {
                        if let Ok(hash) = self.file_hash(&source) {
                            self.store.set_extracted_text(&hash, "epub-unreadable", &json!({ "title": "", "sections": [], "error": error }))?;
                        }
                    }
                    failed.push(json!({ "source": id, "error": error }));
                }
            }
        }
        Ok(json!({ "read": done, "failed": failed }))
    }
}

impl Instance for Epub {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(match command {
            "epub_book" => self.book(args),
            "epub_anchor" => self.anchor(args),
            "epub_resolve" => self.resolve(args),
            "epub_reflow_document" => self.reflow_document(args),
            "epub_reflow_locate" => self.reflow_locate(args),
            "epub_reflow_project" => self.reflow_project(args),
            "epub_reflow_resource" => self.reflow_resource(args),
            "epub_extract" => self.extract(args),
            "epub_sweep" => self.sweep(),
            _ => return None,
        })
    }
}
