//! org.key.ereader (roadmap R20): e-ink readers, through files.
//!
//! - KOReader highlight import (`ereader.koreader.import`): a book's `.sdr` metadata (or a
//!   folder of them, or KOReader's highlights JSON) read without running any Lua ([`lua`],
//!   [`koreader`]); each book matched to a library source ([`matching`]: KOReader's partial MD5
//!   of the file, else the file name, else the title, else the person chooses); each highlight
//!   added as an annotation (model v2) anchored by its quote, and on a PDF found again in the
//!   page text through `key_store::reanchor` (F12) with KOReader's page as the hint. A highlight
//!   whose text is not found (or a book that is not a PDF) keeps a `text-quote` anchor, which
//!   the EPUB reader and the Highlights view read. Ids are stable (source, positions, text), so
//!   importing again adds only what is new and never undoes edits made in Key.
//! - Send to device (`ereader.device.*`, [`device`]): the folder an e-reader takes books from (a
//!   Boox or Kindle sync folder) and copying sources' PDF or EPUB files there with clean names.
//!
//! The reMarkable cloud is not here; it comes later, behind a plugin of its own.
pub mod device;
pub mod koreader;
pub mod lua;
pub mod matching;

use key_plugin::{Host, Instance, Service, Store, arg};
use key_store::plugin_data::{Declaration, NoUpgrader, PluginId, RecordWrite};
use key_store::reanchor::PageChars;
use koreader::{Book, Highlight};
use matching::{Library, MatchedBy};
use serde_json::{Value as Json, json};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

key_plugin::register! {
    id: "org.key.ereader",
    manifest: "../../../manifest.json",
    commands: ["ereader_"],
    start: Ereader::start,
    actions: {
        "ereader.koreader.import" => "ereader_koreader_import",
        "ereader.device.folder" => "ereader_device_folder",
        "ereader.device.setFolder" => "ereader_device_set_folder",
        "ereader.device.send" => "ereader_device_send",
    },
}

const PLUGIN: &str = "org.key.ereader";
const SETTINGS: &str = "settings";
const SENT: &str = "sent";
/// At most this many metadata files from one folder.
const MAX_BOOKS: usize = 1000;

fn plugin_id() -> PluginId {
    PluginId::new(PLUGIN).expect("the e-reader plugin id")
}

/// The manifest's `data` section, declared on first use in a workspace.
pub fn declaration() -> Declaration {
    serde_json::from_value(json!({ "version": 1, "collections": [
        { "name": SETTINGS, "scope": "plugin", "schema": { "type": "object" } },
        { "name": SENT, "scope": "plugin", "schema": { "type": "object" } },
    ] }))
    .expect("the e-reader data declaration")
}

/// KOReader's colour names as palette entries (org.key.annotations' default ids).
pub fn palette_color(color: Option<&str>) -> &'static str {
    match color.map(|c| c.trim().to_ascii_lowercase()).as_deref() {
        Some("red" | "pink" | "magenta") => "pink",
        Some("green" | "olive") => "green",
        Some("blue" | "cyan") => "blue",
        Some("purple") => "purple",
        // Yellow (KOReader's default), orange, gray and anything else: the readers' default.
        _ => key_store::annotations::DEFAULT_COLOR,
    }
}

/// KOReader's highlight styles as annotation kinds.
pub fn annotation_kind(drawer: Option<&str>) -> &'static str {
    match drawer {
        Some("underscore") => "underline",
        Some("strikeout") => "strike",
        _ => "highlight",
    }
}

/// The id a highlight gets in a source: the same on every import.
pub fn stable_id(source_id: &str, h: &Highlight) -> String {
    use md5::{Digest, Md5};
    let mut hasher = Md5::new();
    for part in [source_id.to_string(), h.pos0.as_ref().map(Json::to_string).unwrap_or_default(), h.pos1.as_ref().map(Json::to_string).unwrap_or_default(), h.text.clone()] {
        hasher.update(part.as_bytes());
        hasher.update([0]);
    }
    let hex: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    format!("koreader-{}", &hex[..24])
}

/// An ISO time from KOReader's "2024-01-02 10:11:12" (local time, as KOReader wrote it).
fn iso_time(datetime: Option<&str>) -> Option<String> {
    let d = datetime?.trim();
    let ok = d.len() == 19 && d.as_bytes()[4] == b'-' && d.as_bytes()[10] == b' ';
    ok.then(|| d.replacen(' ', "T", 1))
}

/// Now as an ISO time in UTC.
fn now_iso() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let (days, rest) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Days to a civil date (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest / 60 % 60, rest % 60)
}

/// The plugin in one workspace host.
pub struct Ereader {
    store: Store,
    /// The host's `pdf.text` seam: PDFium's page text, to anchor highlights in a PDF.
    text: Option<Service>,
}

impl Ereader {
    pub fn start(host: &Host) -> Result<Arc<dyn Instance>, String> {
        Ok(Arc::new(Self::new(host.store.clone(), host.service("pdf.text"))))
    }

    pub fn new(store: Store, text: Option<Service>) -> Self {
        Self { store, text }
    }

    fn ensure_data(&self) -> Result<(), String> {
        let current = self.store.plugin_data_declaration(&plugin_id())?;
        if current.as_ref().is_none_or(|(state, d)| state != "active" || *d != declaration()) {
            self.store.declare_plugin_data(&plugin_id(), &declaration())?;
        }
        Ok(())
    }

    fn record(&self, collection: &str, id: &str) -> Result<Option<Json>, String> {
        self.ensure_data()?;
        Ok(self.store.plugin_record(&plugin_id(), collection, id, &NoUpgrader)?.map(|r| r.data))
    }

    fn put(&self, collection: &str, id: &str, data: Json) -> Result<(), String> {
        self.ensure_data()?;
        self.store.put_plugin_records(&plugin_id(), &[RecordWrite { collection: collection.into(), id: Some(id.into()), item: None, data, expected_revision: None }], false)?;
        Ok(())
    }

    /// The PDF's pages (with the text recognised in scanned ones), through `pdf.text`.
    fn pdf_pages(&self, source: &key_store::Source) -> Result<Vec<PageChars>, String> {
        let path = source.file_path().ok_or("This source has no PDF")?;
        let text = self.text.as_ref().ok_or("PDF text is not available here")?;
        let call = |method: &str, args: &Json| text(method, args).map_err(|e| e.message);
        let pages = key_store::reanchor::read_pdf(&call, &path.to_string_lossy())?;
        let recognised = match source.file_hash() {
            Some(hash) => self.store.ocr_pages(hash)?,
            None => Vec::new(),
        };
        Ok(key_store::reanchor::with_ocr(pages, &recognised))
    }

    /// A book's highlights added to a source: new ones only; on a PDF anchored in its text.
    fn import_into(&self, source: &key_store::Source, book: &Book) -> Result<Json, String> {
        let existing: HashSet<String> = self.store.annotations(&source.id)?.iter().filter_map(|a| a["id"].as_str().map(str::to_string)).collect();
        let fresh: Vec<(&Highlight, String)> = book.highlights.iter().map(|h| (h, stable_id(&source.id, h))).filter(|(_, id)| !existing.contains(id)).collect();
        let already = book.highlights.len() - fresh.len();
        // Two identical highlights in one file are one annotation.
        let mut seen = HashSet::new();
        let fresh: Vec<_> = fresh.into_iter().filter(|(_, id)| seen.insert(id.clone())).collect();
        let pdf = matching::is_pdf(source);
        let pages = if pdf && !fresh.is_empty() { Some(self.pdf_pages(source)) } else { None };
        let pages_error = match &pages {
            Some(Err(e)) => Some(e.clone()),
            _ => None,
        };
        let pages: Option<&Vec<PageChars>> = pages.as_ref().and_then(|p| p.as_ref().ok());
        let now = now_iso();
        let document = source.file_hash().unwrap_or(&source.id).to_string();
        let mut upserts = Vec::new();
        let (mut anchored, mut approximate, mut by_quote) = (0, 0, 0);
        for (h, id) in fresh {
            let at = iso_time(h.datetime.as_deref()).unwrap_or_else(|| now.clone());
            let mut koreader = json!({ "book": book.from });
            for (key, value) in [("chapter", h.chapter.clone().map(Json::from)), ("page", h.page.map(Json::from)), ("pos0", h.pos0.clone()), ("pos1", h.pos1.clone()), ("datetime", h.datetime.clone().map(Json::from)), ("drawer", h.drawer.clone().map(Json::from)), ("color", h.color.clone().map(Json::from))] {
                if let Some(value) = value {
                    koreader[key] = value;
                }
            }
            let mut payload = json!({
                "id": id, "v": 2, "kind": annotation_kind(h.drawer.as_deref()), "color": palette_color(h.color.as_deref()),
                "text": h.text, "documentId": document, "createdAt": at, "updatedAt": at,
                "tags": [], "mergedFrom": [], "koreader": koreader,
                "anchor": { "kind": "text-quote", "quote": h.text, "prefix": "", "suffix": "" },
            });
            if let Some(note) = &h.note {
                payload["comment"] = json!(note);
            }
            let found = pages.and_then(|pages| {
                let mut hint = payload.clone();
                if let Some(page) = h.pdf_page() {
                    hint["anchor"]["pages"] = json!([{ "page": page }]);
                }
                key_store::reanchor::reanchor(&hint, pages)
            });
            match found {
                Some(moved) => {
                    anchored += 1;
                    if moved["anchor"]["approximate"] == true {
                        approximate += 1;
                    }
                    upserts.push(moved);
                }
                None => {
                    by_quote += 1;
                    upserts.push(payload);
                }
            }
        }
        self.store.apply_annotations(&source.id, &upserts, &[])?;
        let mut out = json!({ "added": upserts.len(), "alreadyThere": already, "anchored": anchored, "approximate": approximate, "byQuoteOnly": by_quote, "skipped": book.skipped });
        if let Some(error) = pages_error {
            out["pageTextError"] = json!(error);
        }
        Ok(out)
    }

    /// `ereader.koreader.import`: every book under `path`, each into its source (or into
    /// `sourceId`, for one book the person matched themselves).
    pub fn import(&self, path: &Path, source_id: Option<&str>) -> Result<Json, String> {
        let files = koreader::metadata_files(path, MAX_BOOKS)?;
        if files.is_empty() {
            return Err("No KOReader highlights there. Choose a book's .sdr folder, its metadata .lua file, or KOReader's highlights export (.json).".into());
        }
        let mut books = Vec::new();
        let mut unreadable = Vec::new();
        for file in &files {
            match koreader::read_file(file) {
                Ok(read) => books.extend(read),
                Err(e) if files.len() == 1 => return Err(e),
                Err(e) => unreadable.push(json!({ "file": file.to_string_lossy(), "error": e })),
            }
        }
        let chosen = match source_id {
            Some(id) => {
                if books.len() != 1 {
                    return Err("Choose one book's highlights to import into a source".into());
                }
                Some(self.store.source(id)?.ok_or("Source not found")?)
            }
            None => None,
        };
        let mut library = if chosen.is_none() { Some(Library::read(&self.store)?) } else { None };
        let mut report = Vec::new();
        let (mut added, mut unmatched) = (0, 0);
        for book in &books {
            let describe = json!({ "title": book.title, "authors": book.authors, "file": book.file, "from": book.from, "highlights": book.highlights.len() });
            let (matched, candidates) = match (&chosen, library.as_mut()) {
                (Some(source), _) => (Some((source.clone(), MatchedBy::Chosen)), Vec::new()),
                (None, Some(library)) => library.find(book),
                (None, None) => (None, Vec::new()),
            };
            match matched {
                Some((source, by)) => {
                    let result = if book.highlights.is_empty() { json!({ "added": 0, "alreadyThere": 0, "anchored": 0, "approximate": 0, "byQuoteOnly": 0, "skipped": book.skipped }) } else { self.import_into(&source, book)? };
                    added += result["added"].as_u64().unwrap_or(0);
                    report.push(json!({ "book": describe, "source": { "id": source.id, "title": source.title() }, "matchedBy": by, "result": result }));
                }
                None => {
                    unmatched += 1;
                    report.push(json!({ "book": describe, "source": null, "candidates": candidates }));
                }
            }
        }
        Ok(json!({ "books": report, "added": added, "unmatched": unmatched, "unreadable": unreadable }))
    }

    /// The device folder, if one is chosen.
    pub fn folder(&self) -> Result<Option<PathBuf>, String> {
        Ok(self.record(SETTINGS, "device")?.and_then(|d| d["folder"].as_str().map(PathBuf::from)))
    }

    /// Chooses the device folder (`None` forgets it).
    pub fn set_folder(&self, folder: Option<&str>) -> Result<Option<PathBuf>, String> {
        let folder = match folder.map(str::trim).filter(|f| !f.is_empty()) {
            Some(f) => {
                let path = Path::new(f);
                if !path.is_absolute() {
                    return Err("Choose the device folder by its full path".into());
                }
                let real = path.canonicalize().map_err(|_| format!("{f} is not there"))?;
                if !real.is_dir() {
                    return Err(format!("{f} is not a folder"));
                }
                Some(real)
            }
            None => None,
        };
        self.put(SETTINGS, "device", json!({ "folder": folder.as_ref().map(|f| f.to_string_lossy().into_owned()) }))?;
        Ok(folder)
    }

    /// `ereader.device.send`: each source's PDF or EPUB copied into the device folder.
    pub fn send(&self, ids: &[String]) -> Result<Json, String> {
        if ids.is_empty() || ids.len() > 500 {
            return Err("Send one to 500 sources at a time".into());
        }
        let folder = self.folder()?.ok_or("Choose the device folder first, in Workspace Settings › General")?;
        let mut sent = Vec::new();
        let mut skipped = Vec::new();
        for id in ids {
            let Some(source) = self.store.source(id)? else {
                skipped.push(json!({ "sourceId": id, "reason": "Source not found" }));
                continue;
            };
            let file = source.file_path().filter(|p| p.is_file());
            let ext = file.as_ref().and_then(|p| p.extension()).map(|e| e.to_string_lossy().to_ascii_lowercase());
            let (Some(file), Some(ext)) = (file, ext.filter(|e| device::KINDS.contains(&e.as_str()))) else {
                skipped.push(json!({ "sourceId": id, "title": source.title(), "reason": "It has no PDF or EPUB file in the library" }));
                continue;
            };
            let name = device::file_name(&source, &ext);
            let previous = self.record(SENT, id)?.and_then(|r| r["path"].as_str().map(PathBuf::from));
            let previous = previous.filter(|p| p.parent() == folder.canonicalize().ok().as_deref() && p.file_name().is_some_and(|n| n.to_string_lossy() == name));
            match device::copy(&file, &folder, &name, previous.as_deref())? {
                device::Sent::Copied(path) => {
                    self.put(SENT, id, json!({ "path": path.to_string_lossy() }))?;
                    sent.push(json!({ "sourceId": id, "title": source.title(), "path": path.to_string_lossy(), "copied": true }));
                }
                device::Sent::Unchanged(path) => sent.push(json!({ "sourceId": id, "title": source.title(), "path": path.to_string_lossy(), "copied": false })),
            }
        }
        Ok(json!({ "folder": folder.to_string_lossy(), "sent": sent, "skipped": skipped }))
    }

    fn run(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        Some(match command {
            "ereader_koreader_import" => (|| {
                let path: String = arg(args, "path")?;
                let source: Option<String> = arg(args, "sourceId")?;
                self.import(Path::new(&path), source.as_deref())
            })(),
            "ereader_device_folder" => self.folder().map(|f| json!({ "folder": f.map(|f| f.to_string_lossy().into_owned()) })),
            "ereader_device_set_folder" => (|| {
                let folder: Option<String> = arg(args, "folder")?;
                let set = self.set_folder(folder.as_deref())?;
                Ok(json!({ "folder": set.map(|f| f.to_string_lossy().into_owned()) }))
            })(),
            "ereader_device_send" => arg::<Vec<String>>(args, "sources").and_then(|ids| self.send(&ids)),
            _ => return None,
        })
    }
}

impl Instance for Ereader {
    fn dispatch(&self, command: &str, args: &Json) -> Option<Result<Json, String>> {
        self.run(command, args)
    }
}
