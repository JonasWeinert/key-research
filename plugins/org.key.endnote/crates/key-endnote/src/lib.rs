// EndNote import and sync. EndNote has no API to ask, so Key reads the library's own
// database: a private copy of `Name.Data/sdb/sdb.eni` (EndNote may hold the original open,
// and Key never writes to it). Records map onto key-store sources, attached files are
// linked in place, notes become Key notes and groups become collections. A sync is the
// same pass again whenever the file has changed. FORMAT.md describes the file, SYNC.md the
// merge.
mod library;
pub mod package;
mod state;
mod sync;

use key_store::{Creator, SourceInput, Store};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

pub use library::{Found, Stamp, libraries};
pub use package::EndNote;
pub use sync::Mode;

pub type Result<T> = std::result::Result<T, String>;
pub const ORIGIN: &str = "endnote";

key_plugin::register! {
    id: "org.key.endnote",
    manifest: "../../../manifest.json",
    commands: ["store_endnote_"],
    start: EndNote::start,
    actions: {
        "library.endnote.libraries" => "store_endnote_libraries",
        "library.endnote.preview" => "store_endnote_preview",
        "library.endnote.import" => "store_endnote_import",
        "library.endnote.configure" => "store_endnote_configure",
        "library.endnote.status" => "store_endnote_status",
        "library.endnote.progress" => "store_endnote_progress",
        "library.endnote.sync" => "store_endnote_sync",
    },
}
/// The sync state's file name inside a workspace's `.key` folder.
pub const STATE_FILE: &str = state::FILE;

fn yes() -> bool {
    true
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOptions {
    /// Restrict to the references in these groups (or the groups of these group sets), by
    /// the ids a preview lists. Absent for the whole library.
    #[serde(default)]
    pub groups: Option<Vec<String>>,
    /// Link each reference's PDF (or other file) where EndNote keeps it.
    #[serde(default = "yes")]
    pub attachments: bool,
    /// Bring the Notes and Research Notes fields across as notes.
    #[serde(default = "yes")]
    pub notes: bool,
    /// Create Key collections for EndNote's groups and keep references filed in them.
    #[serde(default = "yes")]
    pub mirror_groups: bool,
}

impl Default for ImportOptions {
    fn default() -> Self {
        ImportOptions { groups: None, attachments: true, notes: true, mirror_groups: true }
    }
}

/// A value kept in Key although EndNote changed it too.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    /// The source, note or collection it concerns.
    pub title: String,
    /// The field, or "note" / "collection".
    pub what: String,
    pub detail: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ImportReport {
    pub path: PathBuf,
    pub name: String,
    /// References in Key after the run that came from EndNote (added, updated or unchanged).
    pub items: usize,
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    /// Moved to Key's trash because they were deleted in EndNote.
    pub trashed: usize,
    /// Taken out of Key's trash because they are back in EndNote.
    pub restored: usize,
    /// Deleted in Key earlier, so not brought back.
    pub kept_deleted: usize,
    pub collections: usize,
    pub collections_deleted: usize,
    pub notes: usize,
    pub notes_updated: usize,
    pub notes_deleted: usize,
    pub linked_files: usize,
    pub missing_files: usize,
    /// References outside the chosen groups.
    pub skipped: usize,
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

/// Imports (or re-imports) an EndNote library. Edits made in Key since the last import are
/// kept; nothing is trashed or deleted.
pub fn import(store: &Store, path: &Path, options: &ImportOptions) -> Result<ImportReport> {
    sync::run(store, path, options, Mode::Import, &|_| {})
}

/// Imports with progress reports, in either mode.
pub fn run(store: &Store, path: &Path, options: &ImportOptions, mode: Mode, progress: &dyn Fn(Progress)) -> Result<ImportReport> {
    sync::run(store, path, options, mode, progress)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewGroup {
    pub id: String,
    pub name: String,
    /// The group set it sits in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    /// References in it (for a group set: in any of its groups, each counted once).
    pub references: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub path: PathBuf,
    pub name: String,
    pub references: usize,
    /// References with an attached file.
    pub files: usize,
    pub groups: Vec<PreviewGroup>,
}

/// What a library holds, for choosing what to bring across.
pub fn preview(path: &Path) -> Result<Preview> {
    let library = library::Library::resolve(path)?;
    let snapshot = library::Snapshot::load(&library)?;
    let live: HashSet<i64> = snapshot.records.iter().map(|r| r.id).collect();
    let groups = snapshot
        .groups
        .iter()
        .map(|group| {
            let members: HashSet<i64> = if group.is_set {
                snapshot.groups.iter().filter(|g| g.parent.as_deref() == Some(group.id.as_str())).flat_map(|g| g.members.iter().copied()).collect()
            } else {
                group.members.iter().copied().collect()
            };
            PreviewGroup { id: group.id.clone(), name: group.name.clone(), parent: group.parent.clone(), references: members.intersection(&live).count() }
        })
        .collect();
    Ok(Preview {
        path: library.path.clone(),
        name: library.name.clone(),
        references: snapshot.records.len(),
        files: snapshot.files.keys().filter(|id| live.contains(id)).count(),
        groups,
    })
}

/// The library a workspace follows and how.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Config {
    path: Option<PathBuf>,
    options: ImportOptions,
    /// Keep in sync: follow the library whenever its file changes.
    enabled: bool,
}

/// A change to the sync's setup; what is left out stays as it is.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Configure {
    pub path: Option<PathBuf>,
    pub options: Option<ImportOptions>,
    pub enabled: Option<bool>,
    /// Stop following the library. What came from it stays in Key.
    pub remove: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// A library has been chosen (imported, or set up to sync).
    pub configured: bool,
    /// Key follows the library's changes.
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<ImportOptions>,
    /// When the library was last imported or synced.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub synced_at: Option<i64>,
    /// When Key last looked whether the library had changed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<i64>,
    /// Why the last sync did not run.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<ImportReport>,
}

pub fn configure(store: &Store, change: Configure) -> Result<Status> {
    let state = state::State::open(store.root())?;
    let mut config: Config = state.json("config").unwrap_or_default();
    if change.remove {
        config = Config { options: config.options, ..Default::default() };
        state.clear_meta("message")?;
    }
    if let Some(path) = change.path {
        library::Library::resolve(&path)?;
        config.path = Some(path);
    }
    if let Some(options) = change.options {
        config.options = options;
    }
    if let Some(enabled) = change.enabled {
        config.enabled = enabled && config.path.is_some();
    }
    state.set_json("config", &config)?;
    status(store)
}

pub fn status(store: &Store) -> Result<Status> {
    let state = state::State::open(store.root())?;
    let config: Config = state.json("config").unwrap_or_default();
    let configured = config.path.is_some();
    Ok(Status {
        configured,
        enabled: config.enabled,
        name: config.path.as_deref().and_then(Path::file_stem).map(|s| s.to_string_lossy().to_string()),
        path: config.path,
        options: configured.then_some(config.options),
        synced_at: state.meta("lastRun").and_then(|t| t.parse().ok()),
        checked_at: state.meta("checkedAt").and_then(|t| t.parse().ok()),
        message: state.meta("message"),
        report: state.json("report"),
    })
}

/// Whether the library's database changed since the last run and has been still for
/// `settle_ms`, so a sync is worth running (EndNote writes in bursts).
pub fn changed_since_last_run(store: &Store, path: &Path, settle_ms: i64) -> Result<bool> {
    let now = Stamp::of(&library::Library::resolve(path)?.database)?;
    let last: Option<Stamp> = state::State::open(store.root())?.json("stamp");
    Ok(last != Some(now) && now.age_ms() >= settle_ms)
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub ran: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<ImportReport>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// One look at the library a workspace follows, made often by a timer: cheap unless its
/// database changed (or `force`), then a full sync. A library that cannot be read (its disk
/// is away) leaves Key as it is and says why.
pub fn sync(store: &Store, force: bool, settle_ms: i64, progress: &dyn Fn(Progress)) -> Result<Outcome> {
    let state = state::State::open(store.root())?;
    let config: Config = state.json("config").unwrap_or_default();
    let Some(path) = config.path.filter(|_| config.enabled) else { return Ok(Outcome::default()) };
    state.set_meta("checkedAt", &key_store::now_ms().to_string())?;
    drop(state);
    let ran = (|| {
        if !force && !changed_since_last_run(store, &path, settle_ms)? {
            return Ok(None);
        }
        sync::run(store, &path, &config.options, Mode::Sync, progress).map(Some)
    })();
    let state = state::State::open(store.root())?;
    match ran {
        Ok(None) => Ok(Outcome::default()),
        Ok(Some(report)) => Ok(Outcome { ran: true, report: Some(report), message: None }),
        Err(message) => {
            state.set_meta("message", &message)?;
            Ok(Outcome { ran: false, report: None, message: Some(message) })
        }
    }
}

/// Records what a run used, so the library is known to the workspace and a sync can repeat it.
fn remember(state: &state::State, path: &Path, options: &ImportOptions) -> Result<()> {
    let mut config: Config = state.json("config").unwrap_or_default();
    config.path = Some(path.to_path_buf());
    config.options = options.clone();
    state.set_json("config", &config)?;
    state.clear_meta("message")
}

/// An EndNote record as Key takes it: the source, and its note fields.
pub struct Mapped {
    pub input: SourceInput,
    /// ("notes" | "research", title, text) for each filled note field.
    pub notes: Vec<(&'static str, &'static str, String)>,
}

/// Columns that describe the record to EndNote itself, not the work.
const INTERNAL: [&str; 9] = ["id", "trash_state", "text_styles", "reference_type", "record_properties", "added_to_library", "record_last_updated", "last_modified_date", "fulltext_downloads"];

/// Maps an EndNote reference type and the record's columns onto key-store's fields. Columns
/// without a field are kept as readable user properties so nothing is lost.
pub fn map_record(type_name: Option<&str>, fields: &[(String, String)]) -> Mapped {
    let (item_type, kind) = match type_name.unwrap_or("") {
        "Journal Article" | "Electronic Article" => ("article", "reference"),
        "Magazine Article" => ("magazine-article", "reference"),
        "Newspaper Article" => ("newspaper-article", "reference"),
        "Book" | "Edited Book" | "Electronic Book" | "Classical Work" | "Catalog" => ("book", "reference"),
        "Book Section" | "Electronic Book Section" => ("chapter", "reference"),
        "Conference Paper" | "Conference Proceedings" => ("conference-paper", "reference"),
        "Thesis" => ("thesis", "reference"),
        "Report" | "Government Document" => ("report", "reference"),
        "Computer Program" | "Multimedia Application" => ("software", "reference"),
        "Web Page" => ("webpage", "web"),
        "Blog" => ("blog-post", "web"),
        "Discussion Forum" | "Social Media" => ("forum-post", "web"),
        "Film or Broadcast" | "Audiovisual Material" | "Television Episode" | "Online Multimedia" => ("video", "video"),
        "Music" | "Podcast" => ("audio", "audio"),
        "Artwork" | "Figure" | "Chart or Table" => ("image", "image"),
        "Dataset" | "Aggregated Database" | "Online Database" => ("dataset", "reference"),
        "Manuscript" | "Unpublished Work" => ("manuscript", "reference"),
        "Preprint" => ("preprint", "reference"),
        "Patent" => ("patent", "reference"),
        "Map" => ("map", "reference"),
        "Standard" => ("standard", "reference"),
        "Statute" | "Legal Rule or Regulation" => ("statute", "reference"),
        "Case" => ("case", "reference"),
        "Hearing" => ("hearing", "reference"),
        "Bill" => ("bill", "reference"),
        "Interview" => ("interview", "reference"),
        "Personal Communication" => ("letter", "reference"),
        "Dictionary" | "Encyclopedia" => ("entry", "reference"),
        _ => ("document", "reference"),
    };
    let serial = matches!(item_type, "article" | "magazine-article" | "newspaper-article");
    let mut input = SourceInput { kind: kind.into(), ..Default::default() };
    input.fields.insert("itemType".into(), Json::from(item_type));
    let mut properties = Map::new();
    let mut notes = Vec::new();
    let get = |name: &str| fields.iter().find(|(n, _)| n == name).map(|(_, v)| clean(v)).filter(|v| !v.is_empty());

    // EndNote keeps the year apart from the rest of the date ("Mar 1").
    let year = get("year");
    if let Some(number) = year.as_deref().and_then(year_of) {
        input.fields.insert("year".into(), Json::from(number));
    }
    let date = match (get("date"), &year) {
        (Some(date), Some(year)) if year_of(&date).is_none() => Some(format!("{date} {year}")),
        (Some(date), _) => Some(date),
        (None, year) => year.clone(),
    };
    if let Some(date) = date {
        put(&mut input.fields, "date", &date);
    }

    for (column, raw) in fields {
        let value = clean(raw);
        if value.is_empty() || INTERNAL.contains(&column.as_str()) || column.starts_with("reserved") {
            continue;
        }
        let value = value.as_str();
        match column.as_str() {
            "year" | "date" => {}
            "title" => put(&mut input.fields, "title", &one_line(value)),
            "short_title" => put(&mut input.fields, "shortTitle", &one_line(value)),
            "author" => input.creators.extend(creators(raw, if type_name == Some("Edited Book") { "editor" } else { "author" })),
            // The second author field holds a book's series editor, elsewhere the editor.
            "secondary_author" => input.creators.extend(creators(raw, if item_type == "book" { "series-editor" } else { "editor" })),
            "tertiary_author" => input.creators.extend(creators(raw, if item_type == "book" { "editor" } else { "series-editor" })),
            "subsidiary_author" => input.creators.extend(creators(raw, "translator")),
            // Journal, book or conference the work is in; for a book it is the series.
            "secondary_title" => match item_type {
                "book" => put(&mut input.fields, "series", &one_line(value)),
                "thesis" => {
                    properties.insert("Department".into(), Json::from(one_line(value)));
                }
                _ => put(&mut input.fields, "containerTitle", &one_line(value)),
            },
            "tertiary_title" if matches!(item_type, "chapter" | "conference-paper") => put(&mut input.fields, "series", &one_line(value)),
            "alternate_title" if serial => put(&mut input.fields, "containerShort", &one_line(value)),
            "volume" => put(&mut input.fields, "volume", value),
            "number" if item_type == "report" => {
                properties.insert("Report number".into(), Json::from(value));
            }
            "number" => put(&mut input.fields, "issue", value),
            "pages" => put(&mut input.fields, "pages", value),
            "edition" => put(&mut input.fields, "edition", value),
            "publisher" if matches!(item_type, "thesis" | "report") => put(&mut input.fields, "institution", &one_line(value)),
            "publisher" => put(&mut input.fields, "publisher", &one_line(value)),
            "place_published" => put(&mut input.fields, "place", &one_line(value)),
            "type_of_work" => put(&mut input.fields, "genre", &one_line(value)),
            "electronic_resource_number" => put(&mut input.fields, "doi", &doi(value)),
            // One column for both: eight digits are an ISSN, ten or thirteen an ISBN.
            "isbn" => {
                let digits = value.split_whitespace().next().unwrap_or("").chars().filter(char::is_ascii_alphanumeric).count();
                let name = match digits {
                    8 => "issn",
                    10 | 13 => "isbn",
                    _ if serial => "issn",
                    _ => "isbn",
                };
                put(&mut input.fields, name, &value.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(", "));
            }
            "url" => {
                let mut links = value.lines().map(str::trim).filter(|l| !l.is_empty());
                if let Some(first) = links.next() {
                    put(&mut input.fields, "url", first);
                }
                let more: Vec<&str> = links.collect();
                if !more.is_empty() {
                    properties.insert("More links".into(), Json::from(more.join("\n")));
                }
            }
            "abstract" => put(&mut input.fields, "abstract", value),
            "language" => put(&mut input.fields, "language", &one_line(value)),
            "access_date" => put(&mut input.fields, "accessed", &one_line(value)),
            "keywords" => {
                for keyword in value.split(['\n', ';']).map(str::trim).filter(|k| !k.is_empty()) {
                    if !input.tags.iter().any(|t| t.eq_ignore_ascii_case(keyword)) {
                        input.tags.push(keyword.to_string());
                    }
                }
            }
            "notes" => notes.push(("notes", "Notes", paragraphs(value))),
            "research_notes" => notes.push(("research", "Research notes", paragraphs(value))),
            // PubMed records carry the PMID as accession number and the PMCID in Custom 2.
            "accession_number" if value.chars().all(|c| c.is_ascii_digit()) && get("database_provider").is_some_and(|p| p.contains("NLM")) => put(&mut input.fields, "pmid", value),
            "custom_2" if value.strip_prefix("PMC").is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit())) => put(&mut input.fields, "pmcid", value),
            "read_status" => {
                if value == "1" {
                    properties.insert("Read".into(), Json::from("Yes"));
                }
            }
            "rating" => {
                if value != "0" {
                    properties.insert("Rating".into(), Json::from(value));
                }
            }
            "name_of_database" => {
                properties.insert("Database".into(), Json::from(value));
            }
            other => {
                properties.insert(label(other), Json::from(value));
            }
        }
    }
    if item_type == "document" && !matches!(type_name, Some("Generic" | "Pamphlet" | "Serial" | "Press Release" | "Equation")) {
        // A type Key has no name for (the user's own, or a newer EndNote's).
        if let Some(name) = type_name.filter(|n| !n.is_empty()) {
            properties.insert("EndNote type".into(), Json::from(name));
        }
    }
    input.properties = properties;
    Mapped { input, notes }
}

fn put(fields: &mut Map<String, Json>, name: &str, value: &str) {
    if !value.trim().is_empty() {
        fields.entry(name.to_string()).or_insert_with(|| Json::from(value.trim()));
    }
}

/// EndNote ends lines with a carriage return.
fn clean(value: &str) -> String {
    value.replace("\r\n", "\n").replace('\r', "\n").trim().to_string()
}

fn one_line(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Plain text as Markdown: every line its own paragraph.
fn paragraphs(value: &str) -> String {
    value.lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n\n")
}

fn doi(value: &str) -> String {
    let value = value.lines().next().unwrap_or("").trim();
    let lower = value.to_lowercase();
    for prefix in ["https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "http://dx.doi.org/", "doi:"] {
        if lower.starts_with(prefix) {
            return value[prefix.len()..].trim().to_string();
        }
    }
    value.to_string()
}

/// One name per line, "Family, Given"; a trailing comma marks an organisation.
fn creators(raw: &str, role: &str) -> Vec<Creator> {
    clean(raw)
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(|name| {
            let role = role.to_string();
            match name.split_once(',') {
                Some((family, given)) if !given.trim().is_empty() => Creator { family: Some(family.trim().into()), given: Some(given.trim().into()), role, ..Default::default() },
                Some((organisation, _)) => Creator { literal: Some(organisation.trim().into()), role, ..Default::default() },
                // "Given Family", as typed without a comma.
                None => match name.rsplit_once(' ') {
                    Some((given, family)) => Creator { family: Some(family.trim().into()), given: Some(given.trim().into()), role, ..Default::default() },
                    None => Creator { literal: Some(name.into()), role, ..Default::default() },
                },
            }
        })
        .collect()
}

/// "call_number" → "Call number", "custom_1" → "Custom 1".
fn label(column: &str) -> String {
    let text = column.replace('_', " ");
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => text,
    }
}

fn year_of(date: &str) -> Option<i64> {
    date.as_bytes()
        .windows(4)
        .find(|w| w.iter().all(u8::is_ascii_digit) && (w[0] == b'1' || w[0] == b'2'))
        .and_then(|w| std::str::from_utf8(w).ok()?.parse().ok())
}

/// Sets a source's file fields (or, without a file, whether its abstract can be indexed).
fn attach(input: &mut SourceInput, file: Option<&Path>) {
    let Some(path) = file else {
        // Without a file only the abstract is indexed; with neither there is nothing to embed.
        let has_abstract = input.fields.get("abstract").and_then(Json::as_str).is_some_and(|a| !a.trim().is_empty());
        input.index_status = Some(if has_abstract { "pending" } else { "skipped" }.into());
        return;
    };
    let (kind, content_type) = file_kind(path);
    if input.kind == "reference" || input.kind == "web" && kind == "pdf" {
        input.kind = kind.into();
    }
    if path.is_file() {
        input.fields.insert("fileSize".into(), Json::from(std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)));
    } else {
        input.index_status = Some("missing".into());
    }
    input.fields.insert("filePath".into(), Json::from(path.to_string_lossy().to_string()));
    input.fields.insert("mime".into(), Json::from(content_type));
}

/// Key's kind and the content type of a file, by its extension (EndNote records neither).
fn file_kind(path: &Path) -> (&'static str, &'static str) {
    match path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default().as_str() {
        "pdf" => ("pdf", "application/pdf"),
        "html" | "htm" => ("web", "text/html"),
        "mp4" | "m4v" => ("video", "video/mp4"),
        "mov" => ("video", "video/quicktime"),
        "mp3" => ("audio", "audio/mpeg"),
        "m4a" => ("audio", "audio/mp4"),
        "wav" => ("audio", "audio/wav"),
        "png" => ("image", "image/png"),
        "jpg" | "jpeg" => ("image", "image/jpeg"),
        "gif" => ("image", "image/gif"),
        "tif" | "tiff" => ("image", "image/tiff"),
        "docx" => ("file", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "doc" => ("file", "application/msword"),
        "txt" => ("file", "text/plain"),
        _ => ("file", "application/octet-stream"),
    }
}

/// The file a source links to: the first PDF, else the first file.
fn best_file(files: &[PathBuf]) -> Option<&Path> {
    files.iter().find(|f| file_kind(f).0 == "pdf").or_else(|| files.first()).map(PathBuf::as_path)
}

#[cfg(test)]
mod tests;
