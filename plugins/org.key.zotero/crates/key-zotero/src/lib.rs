// Zotero import and sync. Reads a private copy of zotero.sqlite (Zotero may hold a lock on
// the original, and Key never writes to it), maps items onto key-store sources, links
// attachments in place, converts notes to Markdown and mirrors collections.
pub mod html;
mod http;
pub mod package;
pub mod plugin;
mod snapshot;
mod state;
mod sync;
pub mod webapi;
mod write;

use key_store::{SourceInput, Store};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
};

pub use package::Zotero;
pub use snapshot::Stamp;
pub use sync::{Mode, Resolutions, resolve};

pub type Result<T> = std::result::Result<T, String>;
pub const ORIGIN: &str = "zotero";

key_plugin::register! {
    id: "org.key.zotero",
    manifest: "../../../manifest.json",
    commands: ["store_zotero_", "store_import_zotero"],
    start: Zotero::start,
    actions: {
        "library.zotero.preview" => "store_zotero_preview",
        "library.zotero.items" => "store_zotero_items",
        "library.zotero.import" => "store_import_zotero",
        "library.zotero.location" => "store_zotero_location",
        "library.zotero.status" => "store_zotero_status",
        "library.zotero.progress" => "store_zotero_progress",
        "library.zotero.sync" => "store_zotero_sync",
        "library.zotero.probe" => "store_zotero_plugin_probe",
        "library.zotero.configure" => "store_zotero_plugin_configure",
        "library.zotero.pluginSync" => "store_zotero_plugin_sync",
        "library.zotero.pluginStatus" => "store_zotero_plugin_status",
        "library.zotero.webApi.probe" => "store_zotero_web_probe",
        "library.zotero.webApi.configure" => "store_zotero_web_configure",
        "library.zotero.webApi.status" => "store_zotero_web_status",
        "library.zotero.route" => "store_zotero_route",
        "library.zotero.resolveConflicts" => "store_zotero_resolve",
    },
}

fn yes() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    /// Zotero data directory (contains zotero.sqlite and storage/). Defaults to the
    /// directory configured in Zotero's prefs, then ~/Zotero.
    #[serde(default)]
    pub data_dir: Option<PathBuf>,
    /// Restrict to these collection names (and their sub-collections).
    #[serde(default)]
    pub collections: Option<Vec<String>>,
    /// Restrict to these Zotero collections, by key. Sub-collections are listed explicitly.
    #[serde(default)]
    pub collection_keys: Option<Vec<String>>,
    /// Restrict to these Zotero items (top-level), by key; with `collection_keys`, either.
    #[serde(default)]
    pub item_keys: Option<Vec<String>>,
    /// A sync stops following items that leave its scope (they stay in Key) instead of
    /// keeping them up to date.
    #[serde(default)]
    pub unlink_outside_scope: bool,
    /// Link each item's PDF (or other file) where Zotero keeps it.
    #[serde(default = "yes")]
    pub attachments: bool,
    /// Bring notes across as Markdown.
    #[serde(default = "yes")]
    pub notes: bool,
    /// Bring each PDF's Zotero highlights across as a note of quotes.
    #[serde(default = "yes")]
    pub annotations: bool,
    /// Create Key collections for Zotero's collections and keep items filed in them.
    #[serde(default = "yes")]
    pub mirror_collections: bool,
    /// A sync through the plugin also sends changes made in Key to Zotero: fields, creators,
    /// tags and filing of items both have.
    #[serde(default)]
    pub write_back: bool,
    /// With `write_back`: also send what Key changed on its own (metadata it looked up,
    /// answers it filled in), not only what the user edited by hand.
    #[serde(default)]
    pub write_back_all: bool,
}

impl Default for ImportOptions {
    fn default() -> Self {
        ImportOptions {
            data_dir: None,
            collections: None,
            collection_keys: None,
            item_keys: None,
            unlink_outside_scope: false,
            attachments: true,
            notes: true,
            annotations: true,
            mirror_collections: true,
            write_back: false,
            write_back_all: false,
        }
    }
}

/// A value kept in Key although Zotero changed it too.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    /// The source, note or collection it concerns.
    pub title: String,
    /// The field, or "note" / "collection".
    pub what: String,
    pub detail: String,
    /// For a value changed on both sides: the Zotero item key and the sync's name for the
    /// value ("f:title", "creators"), so the person can settle it (`sync::resolve`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ImportReport {
    pub data_dir: PathBuf,
    /// Items in Key after the run that came from Zotero (added, updated or unchanged).
    pub items: usize,
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    /// Moved to Key's trash because they were deleted in Zotero.
    pub trashed: usize,
    /// Taken out of Key's trash because they are back in Zotero.
    pub restored: usize,
    /// Deleted in Key earlier, so not brought back.
    pub kept_deleted: usize,
    pub collections: usize,
    pub collections_deleted: usize,
    pub notes: usize,
    pub notes_updated: usize,
    pub notes_deleted: usize,
    pub annotations: usize,
    pub linked_files: usize,
    pub missing_files: usize,
    /// Items outside the chosen collections.
    pub skipped: usize,
    /// Synced before, now outside the sync's scope: kept in Key, no longer updated.
    pub unlinked: usize,
    /// Items whose changes made in Key were written to Zotero.
    pub pushed: usize,
    /// Items whose changes could not be sent this time; the next sync tries again.
    pub push_failed: usize,
    pub conflict_count: usize,
    pub conflicts: Vec<Conflict>,
}

/// How far an import has got: reading the library, then items, notes, saving.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub stage: String,
    pub done: usize,
    pub total: usize,
}
impl Progress {
    pub fn new(stage: &str, done: usize, total: usize) -> Self {
        Progress { stage: stage.into(), done, total }
    }
}

/// The Zotero data directory: KEY_ZOTERO_DATA_DIR, Zotero's `extensions.zotero.dataDir`
/// pref, else ~/Zotero.
pub fn default_data_dir() -> Option<PathBuf> {
    // Automated checks point Key at a fixture library.
    if let Some(dir) = std::env::var_os("KEY_ZOTERO_DATA_DIR").map(PathBuf::from) {
        return dir.join("zotero.sqlite").is_file().then_some(dir);
    }
    if let Some(dir) = pref("extensions.zotero.dataDir").map(PathBuf::from).filter(|d| d.join("zotero.sqlite").is_file()) {
        return Some(dir);
    }
    let fallback = PathBuf::from(std::env::var_os("HOME")?).join("Zotero");
    fallback.join("zotero.sqlite").is_file().then_some(fallback)
}

/// Zotero's profiles: KEY_ZOTERO_PROFILE_ROOT (automated checks use a fake one, so the real
/// profile is never read), else Zotero's own folder.
fn profiles_dir() -> Option<PathBuf> {
    if let Some(root) = std::env::var_os("KEY_ZOTERO_PROFILE_ROOT").filter(|r| !r.is_empty()) {
        return Some(PathBuf::from(root).join("Profiles"));
    }
    Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support/Zotero/Profiles"))
}

/// A string pref from Zotero's profile (prefs.js).
pub(crate) fn pref(name: &str) -> Option<String> {
    let profiles = profiles_dir()?;
    let prefix = format!("user_pref(\"{name}\", \"");
    for entry in std::fs::read_dir(&profiles).ok()?.flatten() {
        let Ok(prefs) = std::fs::read_to_string(entry.path().join("prefs.js")) else { continue };
        for line in prefs.lines() {
            if let Some(rest) = line.strip_prefix(&prefix) {
                return Some(rest.trim_end_matches("\");").replace("\\\\", "\\"));
            }
        }
    }
    None
}

/// An integer pref from Zotero's profile (prefs.js).
pub(crate) fn pref_int(name: &str) -> Option<i64> {
    let profiles = profiles_dir()?;
    let prefix = format!("user_pref(\"{name}\", ");
    for entry in std::fs::read_dir(&profiles).ok()?.flatten() {
        let Ok(prefs) = std::fs::read_to_string(entry.path().join("prefs.js")) else { continue };
        for line in prefs.lines() {
            if let Some(value) = line.strip_prefix(&prefix).and_then(|rest| rest.trim_end_matches(");").trim().parse().ok()) {
                return Some(value);
            }
        }
    }
    None
}

/// Imports (or re-imports) a Zotero library. Edits made in Key since the last import are
/// kept; nothing is trashed or deleted.
pub fn import(store: &Store, options: &ImportOptions) -> Result<ImportReport> {
    sync::run(store, options, Mode::Import, &|_| {})
}

/// Imports with progress reports, in either mode.
pub fn run(store: &Store, options: &ImportOptions, mode: Mode, progress: &dyn Fn(Progress)) -> Result<ImportReport> {
    sync::run(store, options, mode, progress)
}

/// What the last import or sync used, so a sync can repeat it.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LastRun {
    pub options: Option<ImportOptions>,
    pub stamp: Option<Stamp>,
    pub at: Option<i64>,
    pub report: Option<ImportReport>,
}

pub fn last_run(store: &Store) -> Result<LastRun> {
    sync::last_run(store)
}

/// Whether zotero.sqlite changed since the last run and has been still for `settle_ms`,
/// so a sync is worth running (Zotero writes in bursts).
pub fn changed_since_last_run(store: &Store, data_dir: &Path, settle_ms: i64) -> Result<bool> {
    let now = Stamp::of(data_dir)?;
    let last = sync::last_run(store)?.stamp;
    Ok(last != Some(now) && now.age_ms() >= settle_ms)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub items: usize,
    /// Items with a linked file (PDF, snapshot or media).
    pub files: usize,
    pub notes: usize,
    pub annotations: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewCollection {
    pub key: String,
    pub name: String,
    pub parent_key: Option<String>,
    /// Items filed directly in it.
    pub items: usize,
    /// Items in it or any collection inside it, each counted once.
    pub total: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub data_dir: PathBuf,
    pub collections: Vec<PreviewCollection>,
    /// The whole library.
    pub library: Counts,
    /// What the given options would bring across.
    pub selected: Counts,
    /// Items in no collection.
    pub unfiled: usize,
}

/// The library's collections with item counts, and what an import with `options` covers.
pub fn preview(options: &ImportOptions) -> Result<Preview> {
    let data_dir = options.data_dir.clone().or_else(default_data_dir).ok_or("No Zotero library found. Choose its data folder (it contains zotero.sqlite).")?;
    let snapshot = snapshot::Snapshot::load(&data_dir)?;
    let top: Vec<i64> = snapshot
        .items
        .iter()
        .map(|i| i.id)
        .chain(snapshot.attachments.iter().filter(|a| a.parent.is_none() && a.path.is_some()).map(|a| a.id))
        .collect();
    let mut members: HashMap<i64, Vec<i64>> = HashMap::new();
    for item in &top {
        for collection in snapshot.collections_of.get(item).into_iter().flatten() {
            members.entry(*collection).or_default().push(*item);
        }
    }
    let collections = snapshot
        .collections
        .iter()
        .map(|c| {
            let all: HashSet<i64> = snapshot.with_descendants(&[c.id]).iter().flat_map(|id| members.get(id).into_iter().flatten().copied()).collect();
            PreviewCollection {
                key: c.key.clone(),
                name: c.name.clone(),
                parent_key: c.parent.and_then(|p| snapshot.collection(p)).map(|p| p.key.clone()),
                items: members.get(&c.id).map_or(0, Vec::len),
                total: all.len(),
            }
        })
        .collect();
    let count = |items: &HashSet<i64>, options: &ImportOptions| {
        let attachments_of: HashMap<i64, i64> = snapshot.attachments.iter().map(|a| (a.id, a.parent.unwrap_or(a.id))).collect();
        Counts {
            items: items.len(),
            files: if options.attachments {
                snapshot.attachments.iter().filter(|a| a.path.is_some() && items.contains(&a.parent.unwrap_or(a.id))).map(|a| a.parent.unwrap_or(a.id)).collect::<HashSet<_>>().len()
            } else {
                0
            },
            notes: if options.notes { snapshot.notes.iter().filter(|n| n.parent.is_some_and(|p| items.contains(&p))).count() } else { 0 },
            annotations: if options.annotations {
                snapshot.annotations.iter().filter(|a| attachments_of.get(&a.attachment).is_some_and(|owner| items.contains(owner))).count()
            } else {
                0
            },
        }
    };
    let everything: HashSet<i64> = top.iter().copied().collect();
    let selected: HashSet<i64> = match (&options.collection_keys, &options.item_keys) {
        (None, None) => everything.clone(),
        (collections, items) => {
            let ids: HashSet<i64> = snapshot.collections.iter().filter(|c| collections.as_ref().is_some_and(|k| k.contains(&c.key))).map(|c| c.id).collect();
            let keys: HashSet<&str> = items.iter().flatten().map(String::as_str).collect();
            top.iter()
                .copied()
                .filter(|item| {
                    snapshot.collections_of.get(item).is_some_and(|c| c.iter().any(|c| ids.contains(c)))
                        || snapshot.key_of.get(item).is_some_and(|k| keys.contains(k.as_str()))
                })
                .collect()
        }
    };
    let mut selected_counts = count(&selected, options);
    if options.notes && options.collection_keys.is_none() && options.item_keys.is_none() {
        selected_counts.notes += snapshot.notes.iter().filter(|n| n.parent.is_none()).count();
    }
    Ok(Preview {
        data_dir,
        collections,
        library: count(&everything, &ImportOptions::default()),
        selected: selected_counts,
        unfiled: top.iter().filter(|i| !snapshot.collections_of.contains_key(i)).count(),
    })
}

/// One Zotero item, for choosing papers one by one.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewItem {
    pub key: String,
    pub title: String,
    /// "Palma", "Palma & Rossi" or "Palma et al."
    pub creators: String,
    pub year: Option<i64>,
    pub item_type: String,
    pub has_file: bool,
    /// Zotero collection keys it is filed in.
    pub collections: Vec<String>,
}

/// Every top-level item of the library (and standalone files), newest first.
pub fn items(options: &ImportOptions) -> Result<Vec<PreviewItem>> {
    let data_dir = options.data_dir.clone().or_else(default_data_dir).ok_or("No Zotero library found. Choose its data folder (it contains zotero.sqlite).")?;
    let snapshot = snapshot::Snapshot::load(&data_dir)?;
    let with_file: HashSet<i64> = snapshot.attachments.iter().filter(|a| a.path.is_some()).map(|a| a.parent.unwrap_or(a.id)).collect();
    let collections_of = |id: i64| -> Vec<String> { snapshot.collections_of.get(&id).into_iter().flatten().filter_map(|c| snapshot.collection(*c).map(|c| c.key.clone())).collect() };
    let mut list: Vec<(String, PreviewItem)> = Vec::new();
    for item in &snapshot.items {
        let fields = snapshot.fields.get(&item.id);
        let field = |name: &str| fields.and_then(|f| f.iter().find(|(n, _)| n == name)).map(|(_, v)| decode_entities(v.trim()));
        let authors: Vec<String> = snapshot
            .creators
            .get(&item.id)
            .into_iter()
            .flatten()
            .filter(|c| c.role == "author" || c.role == "editor")
            .filter_map(|c| c.family.clone().or_else(|| c.literal.clone()))
            .collect();
        let creators = match authors.as_slice() {
            [] => String::new(),
            [one] => one.clone(),
            [a, b] => format!("{a} & {b}"),
            [a, ..] => format!("{a} et al."),
        };
        list.push((
            item.added.clone(),
            PreviewItem {
                key: item.key.clone(),
                title: field("title").filter(|t| !t.is_empty()).unwrap_or_else(|| "Untitled".into()),
                creators,
                year: field("date").as_deref().and_then(year_of),
                item_type: item.type_name.clone(),
                has_file: with_file.contains(&item.id),
                collections: collections_of(item.id),
            },
        ));
    }
    for a in snapshot.attachments.iter().filter(|a| a.parent.is_none()) {
        let Some(path) = &a.path else { continue };
        let Some(key) = snapshot.key_of.get(&a.id) else { continue };
        let title = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let added = snapshot.added_of.get(&a.id).cloned().unwrap_or_default();
        list.push((added, PreviewItem { key: key.clone(), title, item_type: "attachment".into(), has_file: true, collections: collections_of(a.id), ..Default::default() }));
    }
    list.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(list.into_iter().map(|(_, item)| item).collect())
}

/// Sets a source's file fields (or, without a file, whether its abstract can be indexed).
fn attach(input: &mut SourceInput, file: Option<(PathBuf, String)>) {
    let Some((path, content_type)) = file else {
        // Without a file only the abstract is indexed; with neither there is nothing to embed.
        let has_abstract = input.fields.get("abstract").and_then(Json::as_str).is_some_and(|a| !a.trim().is_empty());
        input.index_status = Some(if has_abstract { "pending" } else { "skipped" }.into());
        return;
    };
    let kind = match content_type.as_str() {
        "application/pdf" => "pdf",
        "text/html" => "web",
        t if t.starts_with("video/") => "video",
        t if t.starts_with("audio/") => "audio",
        t if t.starts_with("image/") => "image",
        _ => "file",
    };
    if input.kind == "reference" || input.kind == "web" && kind == "pdf" {
        input.kind = kind.into();
    }
    if path.is_file() {
        input.fields.insert("fileSize".into(), Json::from(std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0)));
    } else {
        input.index_status = Some("missing".into());
    }
    input.fields.insert("filePath".into(), Json::from(path.to_string_lossy().to_string()));
    input.fields.insert("mime".into(), Json::from(content_type));
}

/// Maps a Zotero item type and its fields onto key-store's columns. Fields without a
/// column are kept as readable user properties so nothing is lost.
pub fn map_item(zotero_type: &str, fields: Option<&Vec<(String, String)>>) -> SourceInput {
    let (item_type, kind) = key_store::item_types::from_zotero(zotero_type).map_or(("document", "reference"), |t| (t.id, t.kind));
    let mut input = SourceInput { kind: kind.into(), ..Default::default() };
    input.fields.insert("itemType".into(), Json::from(item_type));
    let mut properties = Map::new();
    for (field, value) in fields.into_iter().flatten() {
        let value = value.as_str();
        match field.as_str() {
            // Legal items and emails name their title, date, volume and pages their own way.
            "title" | "caseName" | "nameOfAct" | "subject" => put(&mut input.fields, "title", value),
            "dateDecided" | "dateEnacted" => {
                put(&mut input.fields, "date", value);
                if let Some(year) = year_of(value) {
                    input.fields.entry("year").or_insert(Json::from(year));
                }
            }
            "reporterVolume" | "codeVolume" => put(&mut input.fields, "volume", value),
            "firstPage" | "codePages" => put(&mut input.fields, "pages", value),
            "section" => put(&mut input.fields, "section", value),
            "shortTitle" => put(&mut input.fields, "shortTitle", value),
            "originalTitle" => put(&mut input.fields, "originalTitle", value),
            "date" => {
                put(&mut input.fields, "date", value);
                if let Some(year) = year_of(value) {
                    input.fields.insert("year".into(), Json::from(year));
                }
            }
            "publicationTitle" | "bookTitle" | "proceedingsTitle" | "websiteTitle" | "blogTitle" | "forumTitle"
            | "programTitle" | "encyclopediaTitle" | "dictionaryTitle" | "seriesTitle" => put(&mut input.fields, "containerTitle", value),
            "journalAbbreviation" => put(&mut input.fields, "containerShort", value),
            "volume" => put(&mut input.fields, "volume", value),
            "issue" => put(&mut input.fields, "issue", value),
            "pages" => put(&mut input.fields, "pages", value),
            "edition" => put(&mut input.fields, "edition", value),
            "series" => put(&mut input.fields, "series", value),
            "publisher" | "company" | "label" | "distributor" | "network" | "studio" => put(&mut input.fields, "publisher", value),
            "place" => put(&mut input.fields, "place", value),
            "institution" | "university" => put(&mut input.fields, "institution", value),
            "genre" | "websiteType" | "reportType" | "thesisType" | "videoRecordingFormat" | "audioRecordingFormat" | "artworkMedium" => {
                put(&mut input.fields, "genre", value)
            }
            "DOI" => put(&mut input.fields, "doi", value),
            "ISBN" => put(&mut input.fields, "isbn", value),
            "ISSN" => put(&mut input.fields, "issn", value),
            "PMID" => put(&mut input.fields, "pmid", value),
            "PMCID" => put(&mut input.fields, "pmcid", value),
            "url" => put(&mut input.fields, "url", value),
            "accessDate" => put(&mut input.fields, "accessed", value),
            "abstractNote" => put(&mut input.fields, "abstract", value),
            "language" => put(&mut input.fields, "language", value),
            "rights" => put(&mut input.fields, "rights", value),
            "citationKey" => put(&mut input.fields, "citationKey", value),
            "extra" => {
                put(&mut input.fields, "extra", value);
                for line in value.lines() {
                    if let Some(id) = line.strip_prefix("arXiv:").or_else(|| line.strip_prefix("arXiv ID:")) {
                        put(&mut input.fields, "arxivId", id.trim());
                    }
                }
            }
            "archiveID" if value.starts_with("arXiv:") => put(&mut input.fields, "arxivId", value.trim_start_matches("arXiv:")),
            "runningTime" => {
                if let Some(seconds) = duration_seconds(value) {
                    input.fields.insert("durationSeconds".into(), Json::from(seconds));
                }
            }
            "conferenceName" => {
                properties.insert("Conference".into(), Json::from(value));
            }
            "numPages" => {
                properties.insert("Pages (total)".into(), Json::from(value));
            }
            other => {
                properties.insert(label(other), Json::from(value));
            }
        }
    }
    input.properties = properties;
    input
}

fn put(fields: &mut Map<String, Json>, name: &str, value: &str) {
    fields.entry(name.to_string()).or_insert_with(|| Json::from(decode_entities(value.trim())));
}

/// Zotero keeps some imported fields HTML-escaped ("Social &amp; Personality").
fn decode_entities(value: &str) -> String {
    if !value.contains('&') {
        return value.to_string();
    }
    value
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

fn label(field: &str) -> String {
    let mut out = String::new();
    for (index, c) in field.chars().enumerate() {
        if index == 0 {
            out.extend(c.to_uppercase());
        } else if c.is_uppercase() {
            out.push(' ');
            out.extend(c.to_lowercase());
        } else {
            out.push(c);
        }
    }
    out
}

fn year_of(date: &str) -> Option<i64> {
    date.as_bytes()
        .windows(4)
        .find(|w| w.iter().all(u8::is_ascii_digit) && (w[0] == b'1' || w[0] == b'2'))
        .and_then(|w| std::str::from_utf8(w).ok()?.parse().ok())
}

fn duration_seconds(value: &str) -> Option<f64> {
    let parts: Vec<f64> = value.split(':').map(|p| p.trim().parse::<f64>()).collect::<std::result::Result<_, _>>().ok()?;
    Some(parts.iter().fold(0.0, |total, p| total * 60.0 + p))
}

fn parse_zotero_date(value: &str) -> Option<i64> {
    // "YYYY-MM-DD HH:MM:SS" in UTC -> epoch milliseconds.
    let (date, time) = value.split_once(' ')?;
    let d: Vec<i64> = date.split('-').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    let t: Vec<i64> = time.split(':').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    let (y, m, day) = (d[0], d[1], d[2]);
    let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(((days * 86400) + t[0] * 3600 + t[1] * 60 + t[2]) * 1000)
}

pub(crate) fn depth(collections: &[(i64, String, Option<i64>, String)], id: i64) -> usize {
    let mut depth = 0;
    let mut current = collections.iter().find(|c| c.0 == id).and_then(|c| c.2);
    while let Some(parent) = current {
        depth += 1;
        current = collections.iter().find(|c| c.0 == parent).and_then(|c| c.2);
        if depth > 64 {
            break;
        }
    }
    depth
}


#[cfg(test)]
mod sync_tests;

#[cfg(test)]
mod plugin_tests;

#[cfg(test)]
mod webapi_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_fields_dates_and_html() {
        let fields = vec![
            ("title".to_string(), "Health versus income".to_string()),
            ("date".to_string(), "2022-03-01 March 1, 2022".to_string()),
            ("publicationTitle".to_string(), "Social Science & Medicine".to_string()),
            ("DOI".to_string(), "10.1016/j.socscimed.2022.114".to_string()),
            ("libraryCatalog".to_string(), "ScienceDirect".to_string()),
        ];
        let input = map_item("journalArticle", Some(&fields));
        assert_eq!(input.fields["itemType"], "article");
        assert_eq!(input.fields["year"], 2022);
        assert_eq!(input.fields["containerTitle"], "Social Science & Medicine");
        assert_eq!(input.properties["Library catalog"], "ScienceDirect");
        assert_eq!(parse_zotero_date("1970-01-02 00:00:01"), Some(86_401_000));
        assert_eq!(duration_seconds("1:02:03"), Some(3723.0));
        let escaped = vec![("publicationTitle".to_string(), "Social &amp; Personality Psych".to_string())];
        assert_eq!(map_item("journalArticle", Some(&escaped)).fields["containerTitle"], "Social & Personality Psych");
    }

    #[test]
    fn legal_and_forum_items_keep_their_own_type_title_and_date() {
        let fields: Vec<(String, String)> = [("caseName", "Brown v. Board of Education"), ("court", "Supreme Court"), ("dateDecided", "1954-05-17"), ("reporterVolume", "347"), ("firstPage", "483"), ("docketNumber", "1")]
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        let case = map_item("case", Some(&fields));
        assert_eq!((case.fields["itemType"].as_str(), case.fields["title"].as_str(), case.fields["year"].as_i64()), (Some("case"), Some("Brown v. Board of Education"), Some(1954)));
        assert_eq!((case.fields["volume"].as_str(), case.fields["pages"].as_str()), (Some("347"), Some("483")));
        assert_eq!((case.properties["Court"].as_str(), case.properties["Docket number"].as_str()), (Some("Supreme Court"), Some("1")));
        let post = map_item("forumPost", None);
        assert_eq!((post.fields["itemType"].as_str(), post.kind.as_str()), (Some("forum-post"), "web"));
        assert!(key_store::item_types::get("case").unwrap().listed);
    }
}
