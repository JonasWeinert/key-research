// Linked .bib libraries: two-way sync with a BibTeX file that belongs to another app (JabRef
// and BibDesk keep their library as one). Every run compares three things per entry and
// field: the file now, Key now, and the values both had after the last run (kept beside the
// library in bib-sync.sqlite). A value changed only in the file goes to Key, one changed only
// in Key goes to the file, one changed in both stays as each side has it and is reported.
// The file is changed in place: only the values Key changes are rewritten, everything else
// stays byte for byte. See BIB_SYNC.md.
use key_biblio::bibtex::{self, EntrySpan, RawEntry};
use key_biblio::export::{self, ExportItem, ExportOptions, Scope};
use key_biblio::import::{self, DuplicatePolicy, ImportOptions, MatchKind};
use key_biblio::latex::{self, Encoding};
use key_biblio::{Format, Parsed, Record, fields, names};
use key_store::citation_keys::unique_key;
use key_store::{Creator, Source, Store};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};

const DB_FILE: &str = "bib-sync.sqlite";
const MAX_REPORTED_CONFLICTS: usize = 50;
/// A file saved this recently may still be being written; the timer looks again next time.
const SETTLE_MS: i64 = 1000;
/// How often a run starts over because the file changed while it was working.
const ATTEMPTS: usize = 3;
const MISSING: &str = "The file is missing. It may have been moved or renamed.";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// Write changes made in Key to the file.
    pub write_back: bool,
    /// Without a collection: add sources new in the library to the file.
    pub add_new: bool,
    /// Remove an entry from the file when its source is deleted in Key.
    pub remove_deleted: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self { write_back: true, add_new: false, remove_deleted: false }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub title: String,
    pub what: String,
    pub detail: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Report {
    pub added: usize,
    pub updated: usize,
    pub trashed: usize,
    pub restored: usize,
    /// Entries Key wrote to the file (changed, added or removed).
    pub written: usize,
    pub conflict_count: usize,
    pub conflicts: Vec<Conflict>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub id: String,
    pub path: PathBuf,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub collection_id: Option<String>,
    pub options: Options,
    pub paused: bool,
    pub exists: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub synced_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<Report>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkOutcome {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report: Option<Report>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// Whether any link was compared (false: nothing had changed anywhere).
    pub ran: bool,
    pub links: Vec<LinkOutcome>,
}

/// Links a file to a new source (the host hashes, classifies and queues it for indexing).
pub type Attach<'a> = &'a dyn Fn(&str, &Path) -> Result<(), String>;

// ── State ────────────────────────────────────────────────────────────────────

/// A logical field → its value as text (see `file_view` and `key_view`).
type View = BTreeMap<String, String>;

/// What both sides had after the last run. The two sides are kept apart because the same
/// data does not read identically from a BibTeX entry and from a source; each side is only
/// ever compared with its own earlier self.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
struct Base {
    f: View,
    k: View,
    /// Fields changed on both sides and left as each has them.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    c: BTreeSet<String>,
    /// The entry's groups (JabRef groups, BibDesk static groups) after the last run, each a
    /// lowercased path joined by `GROUP_SEP`. None for links made before groups were synced.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    g: Option<BTreeSet<String>>,
}

/// A tracked entry. `id` is None once its source was deleted in Key: it is not brought back.
#[derive(Clone, Debug, Default, PartialEq)]
struct Tracked {
    id: Option<String>,
    base: Base,
    /// Key moved the source to the Trash because the entry left the file.
    trashed_by_sync: bool,
}

struct LinkRow {
    id: String,
    path: PathBuf,
    collection_id: Option<String>,
    options: Options,
    paused: bool,
    /// When `add_new` was switched on: only sources added since then go to the file.
    add_new_since: Option<i64>,
    synced_at: Option<i64>,
    checked_at: Option<i64>,
    message: Option<String>,
    report: Option<Report>,
    /// Modified time and size of the file as last read or written.
    file_stamp: Option<String>,
    file_hash: Option<String>,
    /// The library's fingerprint after the last run.
    key_stamp: Option<String>,
}

impl LinkRow {
    fn name(&self) -> String {
        self.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
    }
    fn public(&self) -> Link {
        Link {
            id: self.id.clone(),
            path: self.path.clone(),
            name: self.name(),
            collection_id: self.collection_id.clone(),
            options: self.options.clone(),
            paused: self.paused,
            exists: self.path.is_file(),
            synced_at: self.synced_at,
            checked_at: self.checked_at,
            message: self.message.clone(),
            report: self.report.clone(),
        }
    }
}

struct State {
    db: Connection,
}

fn e(error: rusqlite::Error) -> String {
    error.to_string()
}

const LINK_COLUMNS: &str = "id, path, collection_id, options, paused, add_new_since, synced_at, checked_at, message, report, file_stamp, file_hash, key_stamp";

impl State {
    fn open(root: &Path) -> Result<State, String> {
        let db = Connection::open(root.join(DB_FILE)).map_err(|error| format!("{error}: {}", root.join(DB_FILE).display()))?;
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS links(
               id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, collection_id TEXT, options TEXT NOT NULL,
               paused INTEGER NOT NULL DEFAULT 0, add_new_since INTEGER, synced_at INTEGER, checked_at INTEGER,
               message TEXT, report TEXT, file_stamp TEXT, file_hash TEXT, key_stamp TEXT);
             CREATE TABLE IF NOT EXISTS entries(
               link_id TEXT NOT NULL, key TEXT NOT NULL, source_id TEXT, base TEXT NOT NULL,
               trashed_by_sync INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(link_id, key));",
        )
        .map_err(e)?;
        Ok(State { db })
    }

    /// None while the workspace has never linked a file (nothing is created for asking).
    fn existing(root: &Path) -> Result<Option<State>, String> {
        if root.join(DB_FILE).is_file() { State::open(root).map(Some) } else { Ok(None) }
    }

    fn read_link(r: &rusqlite::Row) -> rusqlite::Result<LinkRow> {
        Ok(LinkRow {
            id: r.get(0)?,
            path: PathBuf::from(r.get::<_, String>(1)?),
            collection_id: r.get(2)?,
            options: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
            paused: r.get::<_, i64>(4)? != 0,
            add_new_since: r.get(5)?,
            synced_at: r.get(6)?,
            checked_at: r.get(7)?,
            message: r.get(8)?,
            report: r.get::<_, Option<String>>(9)?.and_then(|t| serde_json::from_str(&t).ok()),
            file_stamp: r.get(10)?,
            file_hash: r.get(11)?,
            key_stamp: r.get(12)?,
        })
    }

    fn links(&self) -> Result<Vec<LinkRow>, String> {
        let mut statement = self.db.prepare(&format!("SELECT {LINK_COLUMNS} FROM links ORDER BY rowid")).map_err(e)?;
        statement.query_map([], Self::read_link).map_err(e)?.collect::<Result<_, _>>().map_err(e)
    }

    fn link(&self, id: &str) -> Result<LinkRow, String> {
        self.db
            .query_row(&format!("SELECT {LINK_COLUMNS} FROM links WHERE id = ?"), [id], Self::read_link)
            .optional()
            .map_err(e)?
            .ok_or_else(|| "That file is no longer linked".to_string())
    }

    fn save_link(&self, link: &LinkRow) -> Result<(), String> {
        self.db
            .execute(
                "INSERT INTO links(id, path, collection_id, options, paused, add_new_since, synced_at, checked_at, message, report, file_stamp, file_hash, key_stamp)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                 ON CONFLICT(id) DO UPDATE SET path = excluded.path, collection_id = excluded.collection_id, options = excluded.options,
                   paused = excluded.paused, add_new_since = excluded.add_new_since, synced_at = excluded.synced_at, checked_at = excluded.checked_at,
                   message = excluded.message, report = excluded.report, file_stamp = excluded.file_stamp, file_hash = excluded.file_hash,
                   key_stamp = excluded.key_stamp",
                params![
                    link.id,
                    link.path.to_string_lossy(),
                    link.collection_id,
                    serde_json::to_string(&link.options).map_err(|e| e.to_string())?,
                    link.paused as i64,
                    link.add_new_since,
                    link.synced_at,
                    link.checked_at,
                    link.message,
                    link.report.as_ref().map(|r| serde_json::to_string(r).unwrap_or_default()),
                    link.file_stamp,
                    link.file_hash,
                    link.key_stamp,
                ],
            )
            .map(|_| ())
            .map_err(e)
    }

    fn remove_link(&mut self, id: &str) -> Result<(), String> {
        let tx = self.db.transaction().map_err(e)?;
        tx.execute("DELETE FROM entries WHERE link_id = ?", [id]).map_err(e)?;
        tx.execute("DELETE FROM links WHERE id = ?", [id]).map_err(e)?;
        tx.commit().map_err(e)
    }

    fn entries(&self, link: &str) -> Result<HashMap<String, Tracked>, String> {
        let mut statement = self.db.prepare("SELECT key, source_id, base, trashed_by_sync FROM entries WHERE link_id = ?").map_err(e)?;
        statement
            .query_map([link], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    Tracked { id: r.get(1)?, base: serde_json::from_str(&r.get::<_, String>(2)?).unwrap_or_default(), trashed_by_sync: r.get::<_, i64>(3)? != 0 },
                ))
            })
            .map_err(e)?
            .collect::<Result<_, _>>()
            .map_err(e)
    }

    /// Writes every change of a run in one transaction (None forgets the entry).
    fn save_entries(&mut self, link: &str, changes: &HashMap<String, Option<Tracked>>) -> Result<(), String> {
        let tx = self.db.transaction().map_err(e)?;
        {
            let mut upsert = tx
                .prepare(
                    "INSERT INTO entries(link_id, key, source_id, base, trashed_by_sync) VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(link_id, key) DO UPDATE SET source_id = excluded.source_id, base = excluded.base, trashed_by_sync = excluded.trashed_by_sync",
                )
                .map_err(e)?;
            let mut delete = tx.prepare("DELETE FROM entries WHERE link_id = ?1 AND key = ?2").map_err(e)?;
            for (key, change) in changes {
                match change {
                    Some(t) => upsert.execute(params![link, key, t.id, serde_json::to_string(&t.base).unwrap_or_default(), t.trashed_by_sync as i64]),
                    None => delete.execute(params![link, key]),
                }
                .map_err(e)?;
            }
        }
        tx.commit().map_err(e)
    }
}

// ── The file ─────────────────────────────────────────────────────────────────

struct FileText {
    bytes: Vec<u8>,
    text: String,
    /// Not UTF-8: read as Latin-1 and written back the same way.
    latin1: bool,
}

fn stamp(path: &Path) -> Option<(String, i64)> {
    let meta = std::fs::metadata(path).ok().filter(|m| m.is_file())?;
    let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).unwrap_or(0);
    Some((format!("{modified}:{}", meta.len()), (modified / 1_000_000) as i64))
}

fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

fn read_file(path: &Path) -> Result<FileText, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(match String::from_utf8(bytes.clone()) {
        Ok(text) => FileText { bytes, text, latin1: false },
        Err(_) => FileText { text: bytes.iter().map(|b| *b as char).collect(), bytes, latin1: true },
    })
}

fn encode_file(text: &str, latin1: bool) -> Result<Vec<u8>, String> {
    if !latin1 {
        return Ok(text.as_bytes().to_vec());
    }
    text.chars().map(|c| u8::try_from(c as u32).map_err(|_| format!("“{c}” cannot be written in the file's encoding (Latin-1)"))).collect()
}

/// Replaces the file through a temporary one in the same folder, keeping its permissions.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let folder = path.parent().ok_or("The file has no folder")?;
    let name = path.file_name().ok_or("No file name")?.to_string_lossy().to_string();
    let temporary = folder.join(format!(".{name}.key-{}.tmp", std::process::id()));
    let result = (|| {
        let mut file = std::fs::File::create(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        if let Ok(meta) = std::fs::metadata(path) {
            let _ = std::fs::set_permissions(&temporary, meta.permissions());
        }
        std::fs::rename(&temporary, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    result.map_err(|e| e.to_string())
}

/// BibLaTeX field names and types: JabRef says so in its metadata, otherwise the entries do.
fn is_biblatex(text: &str, entries: &[RawEntry]) -> bool {
    text.contains("databaseType:biblatex")
        || entries.iter().any(|entry| {
            matches!(entry.kind.as_str(), "online" | "report" | "thesis" | "mvbook" | "collection" | "dataset" | "software")
                || entry.fields.iter().any(|(name, _)| matches!(name.as_str(), "journaltitle" | "date" | "location" | "langid" | "eprinttype"))
        })
}

/// One entry's text, changed a field at a time. After each change the entry is read again,
/// so a change never works from stale positions.
struct EntryEditor {
    text: String,
    newline: &'static str,
}

impl EntryEditor {
    fn span(&self) -> Option<EntrySpan> {
        bibtex::parse_spans(&self.text, &|_, _| {}).1.into_iter().next()
    }

    fn has(&self, name: &str) -> bool {
        self.span().is_some_and(|s| s.fields.iter().any(|f| f.name == name))
    }

    /// A value of several lines, in the file's line endings.
    fn lines(&self, value: &str) -> String {
        value.replace("\r\n", "\n").replace('\n', self.newline)
    }

    fn set(&mut self, name: &str, value: &str) {
        let Some(span) = self.span() else { return };
        if let Some(field) = span.fields.iter().find(|f| f.name == name) {
            self.text.replace_range(field.value.0..field.value.1, &self.lines(value));
        }
    }

    /// Whether only white space lies between the start of the line and `at`; and where the line starts.
    fn own_line(&self, at: usize) -> (bool, usize) {
        let start = self.text[..at].rfind('\n').map(|p| p + 1).unwrap_or(0);
        (start > 0 && self.text[start..at].chars().all(char::is_whitespace), start)
    }

    /// Adds a field after the last one, laid out like it (indent, spacing around `=`,
    /// and the column of `=` when the entry aligns them).
    fn add(&mut self, name: &str, value: &str) {
        let Some(span) = self.span() else { return };
        let nl = self.newline;
        let value = &self.lines(value);
        let Some(last) = span.fields.last() else {
            self.text.replace_range(span.key.1..span.close, &format!(",{nl}  {name} = {value}{nl}"));
            return;
        };
        let (own_line, line_start) = self.own_line(last.name_span.0);
        let mut separator = self.text[last.name_span.1..last.value.0].to_string();
        if separator.contains(['\n', '%']) || !separator.contains('=') {
            separator = " = ".into();
        }
        // `=` in one column down the entry (JabRef's layout): keep the column.
        let column = |f: &bibtex::FieldSpan| self.text[f.name_span.0..f.value.0].find('=').map(|p| p + f.name_span.0 - self.own_line(f.name_span.0).1);
        let aligned = span.fields.len() > 1 && span.fields.iter().all(|f| column(f) == column(last)) && span.fields.iter().any(|f| f.name.len() != last.name.len());
        if let (true, Some(column)) = (aligned, column(last)) {
            let indent = last.name_span.0 - line_start;
            let after = separator.split_once('=').map(|(_, after)| after.to_string()).unwrap_or_default();
            separator = format!("{}={after}", " ".repeat(column.saturating_sub(indent + name.len()).max(1)));
        }
        let lead = if own_line { format!("{nl}{}", &self.text[line_start..last.name_span.0]) } else { " ".to_string() };
        let tail = &self.text[last.value.1..span.close];
        let comma = tail.len() - tail.trim_start().len();
        if tail.trim_start().starts_with(',') {
            self.text.insert_str(last.value.1 + comma + 1, &format!("{lead}{name}{separator}{value},"));
        } else {
            self.text.insert_str(last.value.1, &format!(",{lead}{name}{separator}{value}"));
        }
    }

    fn remove(&mut self, name: &str) {
        let Some(span) = self.span() else { return };
        let Some(index) = span.fields.iter().position(|f| f.name == name) else { return };
        let field = &span.fields[index];
        let (own_line, line_start) = self.own_line(field.name_span.0);
        let rest = &self.text[field.value.1..span.close];
        let blank = |text: &str| text.len() - text.trim_start_matches([' ', '\t']).len();
        let mut end = field.value.1 + blank(rest);
        if self.text[end..].starts_with(',') {
            end += 1;
            let mut start = field.name_span.0;
            if own_line {
                start = line_start;
                let after = end + blank(&self.text[end..]);
                if let Some(newline) = ["\r\n", "\n"].iter().find(|n| self.text[after..].starts_with(**n)) {
                    end = after + newline.len();
                }
            }
            self.text.replace_range(start..end, "");
        } else if index > 0 {
            // The last field, written without a comma after it: the one before loses its comma.
            self.text.replace_range(span.fields[index - 1].value.1..field.value.1, "");
        } else {
            self.text.replace_range(span.key.1..field.value.1, "");
        }
    }
}

// ── Views ────────────────────────────────────────────────────────────────────

/// The text columns that are compared.
const COLUMNS: &[&str] = &[
    "title", "shortTitle", "date", "containerTitle", "containerShort", "volume", "issue", "pages", "edition", "series", "publisher", "place",
    "institution", "genre", "doi", "isbn", "issn", "pmid", "pmcid", "arxivId", "url", "accessed", "abstract", "language", "rights", "extra",
];
const CREATORS: &str = "creators";
const TAGS: &str = "tags";
/// A field of the file with no column, kept on the source as a property (`p:bibtex.addendum`).
const PROPERTY: &str = "p:";

fn creators_text(creators: &[Creator]) -> String {
    creators
        .iter()
        .map(|c| format!("{}|{}|{}|{}", c.role, c.family.as_deref().unwrap_or(""), c.given.as_deref().unwrap_or(""), c.literal.as_deref().unwrap_or("")))
        .collect::<Vec<_>>()
        .join("\n")
}

fn tags_text(tags: &[String]) -> String {
    let mut tags: Vec<&str> = tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()).collect();
    tags.sort_by_key(|t| t.to_lowercase());
    tags.dedup_by_key(|t| t.to_lowercase());
    tags.join("\n")
}

fn tags_of(view: &View) -> Vec<String> {
    view.get(TAGS).map(|t| t.split('\n').filter(|t| !t.is_empty()).map(String::from).collect()).unwrap_or_default()
}

fn view(fields: &Map<String, Json>, creators: &[Creator], tags: &[String]) -> View {
    let mut out = View::new();
    for name in COLUMNS {
        let value = fields::text(fields, name).map(str::to_string).or_else(|| (*name == "date").then(|| fields.get("year").and_then(Json::as_i64).map(|y| y.to_string())).flatten());
        if let Some(value) = value {
            out.insert((*name).into(), value);
        }
    }
    if !creators.is_empty() {
        out.insert(CREATORS.into(), creators_text(creators));
    }
    let tags = tags_text(tags);
    if !tags.is_empty() {
        out.insert(TAGS.into(), tags);
    }
    out
}

/// An entry as Key reads it, with the fields kept as properties.
fn file_view(record: &Record) -> View {
    let mut out = view(&record.source.fields, &record.source.creators, &record.source.tags);
    for (name, value) in &record.source.properties {
        if let Some(value) = value.as_str().filter(|v| !v.is_empty()) {
            out.insert(format!("{PROPERTY}{name}"), value.to_string());
        }
    }
    out
}

fn key_view(source: &Source) -> View {
    view(&source.fields, &source.creators, &source.tags)
}

fn same(a: Option<&String>, b: Option<&String>) -> bool {
    a.map(|v| v.trim().to_lowercase()) == b.map(|v| v.trim().to_lowercase())
}

fn set(view: &mut View, name: &str, value: Option<&String>) {
    match value {
        Some(value) => view.insert(name.to_string(), value.clone()),
        None => view.remove(name),
    };
}

fn label(name: &str) -> &str {
    match name {
        "creators" => "authors",
        "containerTitle" => "journal or book",
        "containerShort" => "journal abbreviation",
        "shortTitle" => "short title",
        "arxivId" => "arXiv id",
        "accessed" => "access date",
        "extra" => "note",
        "genre" => "type",
        other => other,
    }
}

fn short(name: &str, value: Option<&String>) -> String {
    let Some(value) = value else { return "nothing".into() };
    let value = if name == CREATORS {
        value.lines().map(|line| line.split('|').skip(1).filter(|p| !p.is_empty()).collect::<Vec<_>>().join(", ")).collect::<Vec<_>>().join("; ")
    } else {
        value.split_whitespace().collect::<Vec<_>>().join(" ")
    };
    let mut out: String = value.chars().take(80).collect();
    if value.chars().count() > 80 {
        out.push('…');
    }
    format!("“{out}”")
}

// ── Key → file ───────────────────────────────────────────────────────────────

/// The BibTeX fields a column is written as: each inner list is one place, named in the
/// order an entry's own choice is looked for (an entry that says `journaltitle` keeps it).
fn places(name: &str) -> &'static [&'static [&'static str]] {
    match name {
        "title" => &[&["title"]],
        "shortTitle" => &[&["shorttitle"]],
        "creators" => &[&["author"], &["editor"], &["translator"], &["bookauthor"]],
        "containerTitle" => &[&["journaltitle", "journal", "booktitle", "maintitle", "howpublished"]],
        "containerShort" => &[&["shortjournal", "journalabbrev", "journal-abbrev"]],
        "volume" => &[&["volume"]],
        "issue" => &[&["number", "issue"]],
        "pages" => &[&["pages"]],
        "edition" => &[&["edition"]],
        "series" => &[&["series"]],
        "publisher" => &[&["publisher"]],
        "place" => &[&["address", "location"]],
        "institution" => &[&["institution", "school", "organization"]],
        "genre" => &[&["type"]],
        "doi" => &[&["doi"]],
        "isbn" => &[&["isbn"]],
        "issn" => &[&["issn"]],
        "pmid" => &[&["pmid"]],
        "pmcid" => &[&["pmcid"]],
        "arxivId" => &[&["eprint"], &["eprinttype", "archiveprefix"]],
        "url" => &[&["url"]],
        "accessed" => &[&["urldate"]],
        "abstract" => &[&["abstract"]],
        "language" => &[&["langid", "language"]],
        "rights" => &[&["copyright", "rights"]],
        "extra" => &[&["note"]],
        "tags" => &[&["keywords"]],
        _ => &[],
    }
}

/// Whether a value already in the file says the same as the one Key would write.
fn same_value(name: &str, old: &str, new: &str) -> bool {
    let new = new.trim_start_matches('\u{0}');
    match name {
        "author" | "editor" | "translator" | "bookauthor" => names::parse_list(old, name) == names::parse_list(new, name),
        "month" => fields::month_number(&latex::decode(old)) == fields::month_number(new),
        "pages" => fields::clean_pages(&latex::decode(old)) == fields::clean_pages(&latex::decode(new)),
        _ => latex::decode(old).trim() == latex::decode(new).trim(),
    }
}

struct Dialect {
    biblatex: bool,
    encoding: Encoding,
}

impl Dialect {
    fn options(&self) -> ExportOptions {
        ExportOptions { notes: false, abstracts: true, files: false, keywords: true, encoding: self.encoding }
    }
}

/// Rewrites the BibTeX fields of the columns `names` in one entry from `source`. `tags`,
/// when given, are the keywords to write (the file's own plus what changed in Key).
fn write_columns(editor: &mut EntryEditor, raw: &RawEntry, names: &[String], source: &Source, dialect: &Dialect, tags: Option<&[String]>) {
    let item = ExportItem { source, notes: vec![], key: raw.key.clone() };
    let options = dialect.options();
    let own = bibtex::entry_fields(&item, dialect.biblatex, &options).1;
    let classic = bibtex::entry_fields(&item, false, &options).1;
    let modern = bibtex::entry_fields(&item, true, &options).1;
    let place = |editor: &mut EntryEditor, aliases: &[&str], generated: &[(String, String)]| {
        let new = generated.iter().find(|(n, _)| aliases.contains(&n.as_str()));
        let old = aliases.iter().find(|a| editor.has(a)).copied();
        match (new, old) {
            (Some((_, value)), Some(old)) => {
                if !raw.get(old).is_some_and(|current| same_value(old, current, value)) {
                    editor.set(old, &bibtex::value_text(value));
                }
            }
            (Some((name, value)), None) => editor.add(name, &bibtex::value_text(value)),
            (None, Some(_)) => {
                for alias in aliases {
                    editor.remove(alias);
                }
            }
            (None, None) => {}
        }
    };
    for name in names {
        match name.as_str() {
            "date" => {
                // The entry's own way of dating stays: `date`, or `year` with `month`.
                let dated = editor.has("date") || (dialect.biblatex && !editor.has("year"));
                if dated {
                    place(editor, &["date"], &modern);
                }
                if !dated || editor.has("year") {
                    for part in ["year", "month", "day"] {
                        place(editor, &[part], &classic);
                    }
                }
            }
            "tags" => {
                let encoding = dialect.encoding;
                let keywords = tags.unwrap_or(&source.tags).iter().map(|t| latex::encode(t, encoding)).collect::<Vec<_>>().join(", ");
                let generated = if keywords.is_empty() { vec![] } else { vec![("keywords".to_string(), bibtex::balanced(keywords))] };
                place(editor, &["keywords"], &generated);
            }
            other => {
                for aliases in places(other) {
                    place(editor, aliases, &own);
                }
                // Key's title and container hold the subtitle too.
                match other {
                    "title" => editor.remove("subtitle"),
                    "containerTitle" => editor.remove("booksubtitle"),
                    _ => {}
                }
            }
        }
    }
}

/// One change to the file's text: `start..end` replaced by `text`.
struct Edit {
    start: usize,
    end: usize,
    text: String,
}

fn apply_edits(text: &str, mut edits: Vec<Edit>) -> String {
    // From the end, so earlier positions stay valid; at one position a removal goes before an insertion.
    edits.sort_by(|a, b| b.start.cmp(&a.start).then((b.end - b.start).cmp(&(a.end - a.start))));
    let mut out = text.to_string();
    for edit in edits {
        out.replace_range(edit.start..edit.end, &edit.text);
    }
    out
}

// ── Groups ───────────────────────────────────────────────────────────────────

/// Joins a group path for comparing (a unit separator never appears in a group name).
const GROUP_SEP: &str = "\u{1f}";

fn group_key(path: &[String]) -> String {
    path.join(GROUP_SEP).to_lowercase()
}

fn group_set(paths: &[Vec<String>]) -> BTreeSet<String> {
    paths.iter().filter(|p| !p.is_empty()).map(|p| group_key(p)).collect()
}

/// The groups a file defines, and the collections they are in Key.
struct Groups {
    /// Lowercased path → the path as the file names it.
    paths: HashMap<String, Vec<String>>,
    /// The JabRef tree's paths (lowercased): Key writes these back as the `groups` field.
    jabref: BTreeSet<String>,
    /// Lowercased path → collection id, for the paths Key has.
    collections: HashMap<String, String>,
    /// Collection id → lowercased path, for those collections.
    by_id: HashMap<String, String>,
    /// (parent, lowercased name) → collection id, to find or make collections.
    known: HashMap<(Option<String>, String), String>,
}

impl Groups {
    fn read(store: &Store, tree: &HashMap<String, Vec<String>>, records: &[Record]) -> Result<Self, String> {
        let mut paths: HashMap<String, Vec<String>> = HashMap::new();
        let mut jabref = BTreeSet::new();
        for (name, path) in tree {
            if name.starts_with(bibtex::BIBDESK_MEMBER) {
                for group in path {
                    paths.insert(group.to_lowercase(), vec![group.clone()]);
                }
            } else if !path.is_empty() {
                paths.insert(group_key(path), path.clone());
                jabref.insert(group_key(path));
            }
        }
        for record in records {
            for path in record.groups.iter().filter(|p| !p.is_empty()) {
                paths.entry(group_key(path)).or_insert_with(|| path.clone());
            }
        }
        let all = store.collections()?;
        let by: HashMap<&str, &key_store::Collection> = all.iter().map(|c| (c.id.as_str(), c)).collect();
        let path_of = |c: &key_store::Collection| -> String {
            let mut names = vec![c.name.clone()];
            let mut parent = c.parent_id.as_deref();
            while let Some(p) = parent.and_then(|p| by.get(p)) {
                names.push(p.name.clone());
                parent = p.parent_id.as_deref();
                if names.len() > 64 {
                    break;
                }
            }
            names.reverse();
            group_key(&names)
        };
        let mut collections = HashMap::new();
        let mut by_id = HashMap::new();
        for c in &all {
            let path = path_of(c);
            if paths.contains_key(&path) {
                collections.entry(path.clone()).or_insert_with(|| c.id.clone());
                by_id.insert(c.id.clone(), path);
            }
        }
        let known = all.iter().map(|c| ((c.parent_id.clone(), c.name.to_lowercase()), c.id.clone())).collect();
        Ok(Self { paths, jabref, collections, by_id, known })
    }

    /// The collection a group path is, made when Key does not have it yet.
    fn collection(&mut self, store: &Store, path: &str) -> Result<Option<String>, String> {
        if let Some(id) = self.collections.get(path) {
            return Ok(Some(id.clone()));
        }
        let Some(names) = self.paths.get(path).cloned() else { return Ok(None) };
        let mut parent: Option<String> = None;
        for name in &names {
            let key = (parent.clone(), name.to_lowercase());
            let id = match self.known.get(&key) {
                Some(id) => id.clone(),
                None => {
                    let made = store.create_collection(name, parent.as_deref(), None)?;
                    self.known.insert(key, made.id.clone());
                    made.id
                }
            };
            parent = Some(id);
        }
        if let Some(id) = &parent {
            self.collections.insert(path.to_string(), id.clone());
            self.by_id.insert(id.clone(), path.to_string());
        }
        Ok(parent)
    }
}

impl Run<'_> {
    /// Merges one entry's groups, three ways like the fields: added to or removed from a
    /// group in the file → the source's collections; added to or removed from a JabRef
    /// group's collection in Key → the entry's `groups` field. BibDesk keeps its static groups
    /// in a block Key does not rewrite, so those only come in. Returns the groups both sides
    /// have now, and the `groups` field to write when the file is to change.
    fn groups(&mut self, groups: &mut Groups, record: &Record, raw: &RawEntry, source: &Source, base: Option<&BTreeSet<String>>) -> Result<(BTreeSet<String>, Option<String>), String> {
        let file = group_set(&record.groups);
        let in_key: BTreeSet<String> = source.collections.iter().filter_map(|id| groups.by_id.get(id).cloned()).collect();
        let writable = self.link.options.write_back && !groups.jabref.is_empty();
        let mut result = file.clone();
        if let Some(base) = base {
            if writable {
                for path in in_key.difference(base).filter(|p| groups.jabref.contains(*p)) {
                    result.insert(path.clone());
                }
                // Taken out in Key and left alone in the file.
                for path in base.difference(&in_key).filter(|p| groups.jabref.contains(*p) && file.contains(*p)) {
                    result.remove(path);
                }
            }
            // Key: what changed in the file, and nothing it did not change.
            for path in file.difference(base) {
                if !in_key.contains(path) {
                    if let Some(id) = groups.collection(self.store, path)? {
                        self.store.set_membership(&id, std::slice::from_ref(&source.id), true)?;
                    }
                }
            }
            for path in base.difference(&file) {
                if in_key.contains(path) {
                    if let Some(id) = groups.collections.get(path).cloned() {
                        self.store.set_membership(&id, std::slice::from_ref(&source.id), false)?;
                    }
                }
            }
        } else {
            // The first run with groups: the file's are the start; Key gains those it lacks.
            for path in file.difference(&in_key) {
                if let Some(id) = groups.collection(self.store, path)? {
                    self.store.set_membership(&id, std::slice::from_ref(&source.id), true)?;
                }
            }
        }
        if result == file {
            return Ok((result, None));
        }
        // The `groups` field: JabRef's names in the order the entry had them, the new after.
        let mut names: Vec<String> = Vec::new();
        let had: Vec<String> = raw.get("groups").map(|g| latex::decode_verbatim(g)).unwrap_or_default().split(',').map(|n| n.trim().to_string()).filter(|n| !n.is_empty()).collect();
        for name in &had {
            let kept = record.groups.iter().find(|p| p.last().is_some_and(|l| l.eq_ignore_ascii_case(name))).map(|p| group_key(p));
            if kept.as_ref().is_none_or(|k| result.contains(k)) {
                names.push(name.clone());
            }
        }
        for path in result.difference(&file) {
            if let Some(name) = groups.paths.get(path).and_then(|p| p.last()) {
                if !names.iter().any(|n| n.eq_ignore_ascii_case(name)) {
                    names.push(name.clone());
                }
            }
        }
        Ok((result, Some(names.join(", "))))
    }
}

// ── A run ────────────────────────────────────────────────────────────────────

/// A change to the file waiting for the write: what to record once it is on disk.
enum Pending {
    /// Columns of a tracked entry rewritten from Key.
    Columns { key: String, names: Vec<String>, after: View },
    Appended { key: String, id: String, after: View },
    Removed { key: String },
}

enum Pass {
    Done,
    /// The file changed while the run worked: what Key took is saved, the write is not done.
    FileChanged,
    /// Key's changes could not be written (the reason); the file is as it was.
    NotWritten(String),
}

/// How a link's run went: the report when it compared, and why the file was not written.
#[derive(Default)]
struct Ran {
    report: Option<Report>,
    message: Option<String>,
}

struct Run<'a> {
    store: &'a Store,
    link: &'a LinkRow,
    report: Report,
    changes: HashMap<String, Option<Tracked>>,
}

impl Run<'_> {
    fn conflict(&mut self, title: &str, what: &str, detail: String) {
        self.report.conflict_count += 1;
        if self.report.conflicts.len() < MAX_REPORTED_CONFLICTS {
            self.report.conflicts.push(Conflict { title: title.to_string(), what: what.to_string(), detail });
        }
    }

    /// Three-way comparison of one entry and its source. Applies the file's changes to Key
    /// and returns the columns Key changed alone (to write to the file), with the keywords
    /// to write when tags are among them.
    fn merge(&mut self, key: &str, record: &Record, source: &mut Source, tracked: &Tracked) -> Result<(Vec<String>, Option<Vec<String>>), String> {
        let write_back = self.link.options.write_back;
        let fv = file_view(record);
        let kv = key_view(source);
        let mut base = tracked.base.clone();
        let by_hand: Vec<&str> = source.fields.get("editedFields").and_then(Json::as_array).into_iter().flatten().filter_map(Json::as_str).collect();
        let mut patch = Map::new();
        let mut properties = Map::new();
        let mut applied: Vec<String> = Vec::new();
        let mut write: Vec<String> = Vec::new();
        let names: BTreeSet<String> = fv.keys().chain(kv.keys()).chain(base.f.keys()).chain(base.k.keys()).filter(|n| n.as_str() != TAGS).cloned().collect();
        for name in &names {
            let (f_now, k_now) = (fv.get(name), kv.get(name));
            let file_changed = f_now != base.f.get(name);
            let key_changed = k_now != base.k.get(name);
            match (file_changed, key_changed) {
                (false, false) => {}
                (true, false) => {
                    base.c.remove(name);
                    set(&mut base.f, name, f_now);
                    if same(f_now, k_now) {
                        continue;
                    }
                    if let Some(property) = name.strip_prefix(PROPERTY) {
                        properties.insert(property.to_string(), f_now.map(|v| Json::from(v.clone())).unwrap_or(Json::Null));
                    } else if name == CREATORS {
                        patch.insert(CREATORS.into(), serde_json::to_value(&record.source.creators).map_err(|e| e.to_string())?);
                    } else {
                        patch.insert(name.clone(), record.source.fields.get(name).cloned().unwrap_or(Json::Null));
                        if name == "date" {
                            patch.insert("year".into(), f_now.and_then(|d| fields::year_of(d)).map(Json::from).unwrap_or(Json::Null));
                        }
                    }
                    applied.push(name.clone());
                }
                (false, true) => {
                    if same(f_now, k_now) {
                        base.c.remove(name);
                        set(&mut base.k, name, k_now);
                    } else if write_back && (f_now.is_some() || by_hand.contains(&name.as_str())) {
                        write.push(name.clone());
                    } else if write_back {
                        // A field Key filled from a lookup, not the person: the file is left alone.
                        set(&mut base.k, name, k_now);
                    }
                }
                (true, true) => {
                    set(&mut base.f, name, f_now);
                    set(&mut base.k, name, k_now);
                    if same(f_now, k_now) {
                        base.c.remove(name);
                    } else {
                        base.c.insert(name.clone());
                    }
                }
            }
        }
        // Tags merge as sets: what either side added or removed since the last run.
        let lower = |tags: &[String]| -> HashSet<String> { tags.iter().map(|t| t.to_lowercase()).collect() };
        // The file's tags in the file's order, so a rewritten `keywords` keeps it.
        let (f_now, f_base, k_now, k_base) = (record.source.tags.clone(), tags_of(&base.f), tags_of(&kv), tags_of(&base.k));
        let merged = |onto: &[String], now: &[String], before: &[String]| -> Vec<String> {
            let (now_set, before_set) = (lower(now), lower(before));
            let mut out: Vec<String> = onto.iter().filter(|t| !before_set.contains(&t.to_lowercase()) || now_set.contains(&t.to_lowercase())).cloned().collect();
            let have = lower(&out);
            out.extend(now.iter().filter(|t| !before_set.contains(&t.to_lowercase()) && !have.contains(&t.to_lowercase())).cloned());
            out
        };
        let set_tags = |view: &mut View, tags: &[String]| match tags_text(tags) {
            text if text.is_empty() => view.remove(TAGS),
            text => view.insert(TAGS.into(), text),
        };
        let file_changed = lower(&f_now) != lower(&f_base);
        let key_tags = if file_changed { merged(&k_now, &f_now, &f_base) } else { k_now.clone() };
        let mut file_tags = None;
        if file_changed {
            if lower(&key_tags) != lower(&k_now) {
                // In Key's order, with the file's additions last.
                let wanted = lower(&key_tags);
                let mut tags: Vec<String> = source.tags.iter().filter(|t| wanted.contains(&t.to_lowercase())).cloned().collect();
                let have = lower(&tags);
                tags.extend(key_tags.iter().filter(|t| !have.contains(&t.to_lowercase())).cloned());
                patch.insert(TAGS.into(), json!(tags));
            }
            set_tags(&mut base.f, &f_now);
            set_tags(&mut base.k, &merged(&k_base, &f_now, &f_base));
        }
        if lower(&k_now) != lower(&k_base) {
            let wanted = merged(&f_now, &k_now, &k_base);
            if lower(&wanted) == lower(&f_now) {
                set_tags(&mut base.k, &key_tags);
            } else if write_back {
                write.push(TAGS.into());
                file_tags = Some(wanted);
            }
        }
        if !properties.is_empty() {
            patch.insert("properties".into(), Json::Object(properties));
        }
        if !patch.is_empty() {
            *source = self.store.update_source(&source.id, &patch)?;
            self.report.updated += 1;
            let now = key_view(source);
            for name in applied.iter().filter(|n| !n.starts_with(PROPERTY)) {
                set(&mut base.k, name, now.get(name));
            }
        }
        let title = if source.title().is_empty() { key.to_string() } else { source.title().to_string() };
        for name in base.c.clone() {
            // One being written now is settled by that write.
            if !write.contains(&name) {
                let detail = format!("Changed in Key and in the file. Key has {}; the file has {}.", short(&name, kv.get(&name)), short(&name, fv.get(&name)));
                self.conflict(&title, label(&name), detail);
            }
        }
        let next = Tracked { id: Some(source.id.clone()), base, trashed_by_sync: false };
        if &next != tracked {
            self.changes.insert(key.to_string(), Some(next));
        }
        Ok((write, file_tags))
    }
}

fn identity(view: &View) -> (Option<String>, Option<String>) {
    let doi = view.get("doi").map(|d| d.trim().to_lowercase()).filter(|d| !d.is_empty());
    let title = view.get("title").map(|t| import::title_key(t)).filter(|t| !t.is_empty());
    (doi, title)
}

/// One comparison of a link's file with the library.
fn pass(store: &Store, state: &mut State, link: &LinkRow, attach: Attach, total: &mut Report) -> Result<Pass, String> {
    let file = read_file(&link.path)?;
    let newline = if file.text.contains("\r\n") { "\r\n" } else { "\n" };
    let (raw, spans, warnings, groups) = bibtex::parse_spans(&file.text, &|_, _| {});
    let mut tracked = state.entries(&link.id)?;
    let live = tracked.values().filter(|t| t.id.is_some() && !t.trashed_by_sync).count();
    if raw.is_empty() && live > 1 {
        return Err("The file has no entries any more, so nothing was changed in Key. Unlink the file if it is meant to be empty.".into());
    }
    let mut map_warnings = Vec::new();
    let records = bibtex::map_entries(raw.clone(), &groups, &mut map_warnings);
    let mut group_tree = Groups::read(store, &groups, &records)?;
    // The groups each tracked entry has once this run is written (see `Base::g`).
    let mut groups_now: HashMap<String, BTreeSet<String>> = HashMap::new();
    let mut group_fields: HashMap<String, (BTreeSet<String>, BTreeSet<String>)> = HashMap::new();
    let dialect = Dialect { biblatex: is_biblatex(&file.text, &raw), encoding: if file.latin1 || file.text.is_ascii() { Encoding::Latex } else { Encoding::Unicode } };
    // The first entry with a key is the one that counts (BibTeX itself rejects repeats).
    let mut by_key: HashMap<&str, usize> = HashMap::new();
    for (index, entry) in raw.iter().enumerate() {
        by_key.entry(entry.key.as_str()).or_insert(index);
    }
    store.ensure_citation_keys()?;
    let mut run = Run { store, link, report: Report::default(), changes: HashMap::new() };

    // A key renamed in the file: the same work (DOI, else title) under a key Key does not know.
    let missing: Vec<String> = tracked.iter().filter(|(key, t)| !by_key.contains_key(key.as_str()) && t.id.is_some() && !t.trashed_by_sync).map(|(key, _)| key.clone()).collect();
    if !missing.is_empty() {
        let mut unknown: Vec<usize> = (0..raw.len()).filter(|i| by_key.get(raw[*i].key.as_str()) == Some(i) && !tracked.contains_key(&raw[*i].key)).collect();
        for old in missing {
            let (doi, title) = identity(&tracked[&old].base.f);
            let found = unknown.iter().position(|i| {
                let (other_doi, other_title) = identity(&file_view(&records[*i]));
                (doi.is_some() && doi == other_doi) || (doi.is_none() || other_doi.is_none()) && title.is_some() && title == other_title
            });
            let Some(found) = found else { continue };
            let new = raw[unknown.remove(found)].key.clone();
            let entry = tracked.remove(&old).unwrap_or_default();
            if let Some(id) = &entry.id {
                // Key's own citation key follows when it was the file's.
                if store.source(id)?.is_some_and(|s| s.field("citationKey") == Some(old.as_str())) {
                    let _ = store.set_citation_key(id, &new, true);
                }
            }
            run.changes.insert(old, None);
            run.changes.insert(new.clone(), Some(entry.clone()));
            tracked.insert(new, entry);
        }
    }

    let mut editors: BTreeMap<usize, EntryEditor> = BTreeMap::new();
    let mut pending: Vec<Pending> = Vec::new();
    let mut removed: BTreeSet<usize> = BTreeSet::new();
    let mut new_entries: Vec<usize> = Vec::new();
    let remove_deleted = link.options.write_back && link.options.remove_deleted;
    for (index, entry) in raw.iter().enumerate() {
        if by_key.get(entry.key.as_str()) != Some(&index) || entry.key.is_empty() {
            continue;
        }
        let Some(known) = tracked.get(&entry.key).cloned() else {
            new_entries.push(index);
            continue;
        };
        let source = match &known.id {
            Some(id) => store.source(id)?,
            None => None,
        };
        let Some(mut source) = source else {
            // Deleted in Key for good.
            if remove_deleted {
                removed.insert(index);
                pending.push(Pending::Removed { key: entry.key.clone() });
            } else if known.id.is_some() {
                run.changes.insert(entry.key.clone(), Some(Tracked { id: None, ..known }));
            }
            continue;
        };
        if source.trashed_at.is_some() {
            if known.trashed_by_sync {
                // The entry is back in the file.
                store.trash(std::slice::from_ref(&source.id), false)?;
                run.report.restored += 1;
                run.changes.insert(entry.key.clone(), Some(Tracked { trashed_by_sync: false, ..known.clone() }));
            } else {
                if remove_deleted {
                    removed.insert(index);
                    pending.push(Pending::Removed { key: entry.key.clone() });
                }
                continue;
            }
        }
        let (write, tags) = run.merge(&entry.key, &records[index], &mut source, &Tracked { trashed_by_sync: false, ..known.clone() })?;
        let (group_result, group_field) = run.groups(&mut group_tree, &records[index], entry, &source, known.base.g.as_ref())?;
        let file_groups = group_set(&records[index].groups);
        if !write.is_empty() || group_field.is_some() {
            let mut editor = EntryEditor { text: file.text[spans[index].start..spans[index].end].to_string(), newline };
            if !write.is_empty() {
                write_columns(&mut editor, entry, &write, &source, &dialect, tags.as_deref());
            }
            if let Some(field) = &group_field {
                match (field.is_empty(), editor.has("groups")) {
                    (true, true) => editor.remove("groups"),
                    (false, true) => editor.set("groups", &bibtex::value_text(&bibtex::balanced(field.clone()))),
                    (false, false) => editor.add("groups", &bibtex::value_text(&bibtex::balanced(field.clone()))),
                    (true, false) => {}
                }
                group_fields.insert(entry.key.clone(), (group_result.clone(), file_groups.clone()));
            }
            editors.insert(index, editor);
            pending.push(Pending::Columns { key: entry.key.clone(), names: write, after: key_view(&source) });
        }
        // Until the file says the same, the base keeps what it had there.
        let settled = if group_field.is_some() { file_groups } else { group_result };
        if known.base.g.as_ref() != Some(&settled) {
            let mut next = run.changes.get(&entry.key).cloned().flatten().unwrap_or_else(|| Tracked { trashed_by_sync: false, ..known.clone() });
            next.base.g = Some(settled);
            run.changes.insert(entry.key.clone(), Some(next));
        }
    }

    // Entries new in the file. One the library already has (same identifier) is linked to
    // that source; the rest go through the import, so files, notes and groups come along.
    if !new_entries.is_empty() {
        let fresh: Vec<Record> = new_entries.iter().map(|i| records[*i].clone()).collect();
        let duplicates = import::find_duplicates(store, &fresh)?;
        let mut to_import: Vec<(usize, Record)> = Vec::new();
        for ((index, record), duplicate) in new_entries.iter().zip(fresh).zip(duplicates) {
            let existing = match duplicate.filter(|d| d.kind == MatchKind::Exact) {
                Some(duplicate) => store.source(&duplicate.source_id)?,
                None => None,
            };
            match existing {
                Some(source) => {
                    if let Some(collection) = link.collection_id.as_ref().filter(|c| !source.collections.contains(c)) {
                        store.set_membership(collection, std::slice::from_ref(&source.id), true)?;
                    }
                    let base = Base { f: file_view(&record), k: key_view(&source), c: BTreeSet::new(), g: Some(group_set(&record.groups)) };
                    run.changes.insert(raw[*index].key.clone(), Some(Tracked { id: Some(source.id), base, trashed_by_sync: false }));
                }
                None => to_import.push((*index, record)),
            }
        }
        if !to_import.is_empty() {
            let parsed = Parsed { format: Format::Bibtex, records: to_import.iter().map(|(_, r)| r.clone()).collect(), warnings: vec![] };
            let options = ImportOptions {
                collection_ids: link.collection_id.iter().cloned().collect(),
                duplicates: DuplicatePolicy::Keep,
                groups: true,
                files: true,
                notes: true,
                base_dir: link.path.parent().map(Path::to_path_buf),
                keys: Vec::new(),
            };
            let imported = import::run(store, parsed, &options, &link.name(), &|_| {}, attach)?;
            if imported.created_ids.len() != to_import.len() {
                return Err("Not every new entry could be added to Key".into());
            }
            for ((index, record), id) in to_import.iter().zip(&imported.created_ids) {
                let Some(source) = store.source(id)? else { continue };
                let base = Base { f: file_view(record), k: key_view(&source), c: BTreeSet::new(), g: Some(group_set(&record.groups)) };
                run.changes.insert(raw[*index].key.clone(), Some(Tracked { id: Some(id.clone()), base, trashed_by_sync: false }));
            }
            run.report.added += imported.created_ids.len();
        }
    }

    // Entries that left the file: their sources go to the Trash, and come back with the entry.
    for (key, known) in &tracked {
        if by_key.contains_key(key.as_str()) {
            continue;
        }
        let source = match &known.id {
            Some(id) => store.source(id)?,
            None => None,
        };
        match source {
            Some(source) if known.trashed_by_sync => {
                // Taken out of the Trash by hand: it is the person's own source now.
                if source.trashed_at.is_none() {
                    run.changes.insert(key.clone(), None);
                }
            }
            Some(source) if source.trashed_at.is_none() => {
                store.trash(std::slice::from_ref(&source.id), true)?;
                run.report.trashed += 1;
                run.changes.insert(key.clone(), Some(Tracked { trashed_by_sync: true, ..known.clone() }));
            }
            _ => {
                run.changes.insert(key.clone(), None);
            }
        }
    }

    // Sources new in Key: the bound collection's, or with `add_new` the library's since it was switched on.
    let mut appended = String::new();
    if link.options.write_back && (link.collection_id.is_some() || link.options.add_new) {
        let mut known: HashSet<String> = tracked.values().filter_map(|t| t.id.clone()).collect();
        known.extend(run.changes.values().flatten().filter_map(|t| t.id.clone()));
        let since = link.add_new_since.unwrap_or(i64::MAX);
        let candidates = export::sources(store, &Scope { ids: None, collection_id: link.collection_id.clone() })?;
        let mut taken: HashSet<String> = raw.iter().map(|e| e.key.to_lowercase()).collect();
        for source in candidates {
            if known.contains(&source.id) || (link.collection_id.is_none() && source.added_at < since) {
                continue;
            }
            let wanted = source.field("citationKey").filter(|k| !k.is_empty()).unwrap_or(&source.id).to_string();
            let key = unique_key(&wanted, &taken);
            taken.insert(key.to_lowercase());
            let item = ExportItem { source: &source, notes: vec![], key: key.clone() };
            let entry = bibtex::write_entry(&item, dialect.biblatex, &dialect.options());
            appended.push_str(newline);
            appended.push_str(newline);
            appended.push_str(&entry.trim_end().replace('\n', newline));
            pending.push(Pending::Appended { key, id: source.id.clone(), after: key_view(&source) });
        }
    }

    // The file's new text: changed entries in place, removed ones cut with the blank line
    // after them, new ones after the last entry (before a trailing block of comments).
    let mut edits: Vec<Edit> = Vec::new();
    for (index, editor) in editors {
        let span = &spans[index];
        if editor.text != file.text[span.start..span.end] {
            edits.push(Edit { start: span.start, end: span.end, text: editor.text });
        }
    }
    for index in &removed {
        let span = &spans[*index];
        let rest = &file.text[span.end..];
        let blank = rest.len() - rest.trim_start_matches([' ', '\t', '\r', '\n']).len();
        // Up to the next thing in the file, but never into text on the same line.
        let end = if rest[..blank].contains('\n') || blank == rest.len() { span.end + blank } else { span.end };
        edits.push(Edit { start: span.start, end, text: String::new() });
    }
    if !appended.is_empty() {
        match (0..spans.len()).rev().find(|i| !removed.contains(i)) {
            Some(last) => edits.push(Edit { start: spans[last].end, end: spans[last].end, text: appended }),
            None => {
                let lead = if file.text.trim().is_empty() || file.text.ends_with('\n') { "" } else { newline };
                let entry = appended.trim_start_matches(['\r', '\n']);
                edits.push(Edit { start: file.text.len(), end: file.text.len(), text: format!("{lead}{entry}{newline}") });
            }
        }
    }

    let mut outcome = Pass::Done;
    if !edits.is_empty() {
        let text = apply_edits(&file.text, edits);
        let bytes = encode_file(&text, file.latin1);
        // What Key is about to write must read back as intended: the same entries, less
        // the removed, plus the new, and nothing newly broken.
        let (new_raw, _, new_warnings, new_groups) = bibtex::parse_spans(&text, &|_, _| {});
        let mut expected: Vec<&str> = raw.iter().enumerate().filter(|(i, _)| !removed.contains(i)).map(|(_, e)| e.key.as_str()).collect();
        expected.extend(pending.iter().filter_map(|p| match p {
            Pending::Appended { key, .. } => Some(key.as_str()),
            _ => None,
        }));
        let mut found: Vec<&str> = new_raw.iter().map(|e| e.key.as_str()).collect();
        expected.sort_unstable();
        found.sort_unstable();
        #[cfg(test)]
        tests::before_write();
        let written = match bytes {
            Err(message) => Err(message),
            Ok(_) if expected != found || new_warnings.len() > warnings.len() => Err("Key could not change the file safely, so it was left as it is.".to_string()),
            // Changed on disk since it was read: nothing is written; the run starts over.
            Ok(_) if std::fs::read(&link.path).ok().as_deref() != Some(file.bytes.as_slice()) => {
                outcome = Pass::FileChanged;
                Ok(false)
            }
            Ok(bytes) => write_atomic(&link.path, &bytes).map(|_| true),
        };
        if let Err(message) = &written {
            outcome = Pass::NotWritten(message.clone());
        }
        if written == Ok(true) {
            let new_records = bibtex::map_entries(new_raw, &new_groups, &mut Vec::new());
            let views: HashMap<&str, View> = new_records.iter().rev().filter_map(|r| r.citation_key().map(|k| (k, file_view(r)))).collect();
            for record in new_records.iter().rev() {
                if let Some(key) = record.citation_key() {
                    if group_fields.contains_key(key) || pending.iter().any(|p| matches!(p, Pending::Appended { key: k, .. } if k == key)) {
                        groups_now.insert(key.to_string(), group_set(&record.groups));
                    }
                }
            }
            let mut touched: HashSet<&str> = HashSet::new();
            for change in &pending {
                match change {
                    Pending::Columns { key, names, after } => {
                        let mut entry = run.changes.get(key).cloned().flatten().or_else(|| tracked.get(key).cloned()).unwrap_or_default();
                        let now = views.get(key.as_str()).cloned().unwrap_or_default();
                        for name in names {
                            set(&mut entry.base.f, name, now.get(name));
                            set(&mut entry.base.k, name, after.get(name));
                            entry.base.c.remove(name);
                        }
                        if let Some(groups) = groups_now.get(key.as_str()) {
                            entry.base.g = Some(groups.clone());
                        }
                        run.changes.insert(key.clone(), Some(entry));
                        touched.insert(key.as_str());
                    }
                    Pending::Appended { key, id, after } => {
                        let base = Base { f: views.get(key.as_str()).cloned().unwrap_or_default(), k: after.clone(), c: BTreeSet::new(), g: groups_now.get(key.as_str()).cloned() };
                        run.changes.insert(key.clone(), Some(Tracked { id: Some(id.clone()), base, trashed_by_sync: false }));
                        touched.insert(key.as_str());
                    }
                    Pending::Removed { key } => {
                        run.changes.insert(key.clone(), None);
                        touched.insert(key.as_str());
                    }
                }
            }
            run.report.written = touched.len();
        }
    }
    let Run { report, changes, .. } = run;
    state.save_entries(&link.id, &changes)?;
    total.added += report.added;
    total.updated += report.updated;
    total.trashed += report.trashed;
    total.restored += report.restored;
    total.written += report.written;
    total.conflict_count = report.conflict_count;
    total.conflicts = report.conflicts;
    Ok(outcome)
}

/// Syncs one link. No report: nothing had changed since the last run (or the file is being saved).
fn run_link(store: &Store, state: &mut State, link: &mut LinkRow, force: bool, attach: Attach) -> Result<Ran, String> {
    let now = key_store::now_ms();
    link.checked_at = Some(now);
    let Some((file_stamp, modified)) = stamp(&link.path) else {
        return Err(MISSING.into());
    };
    let fingerprint = store.library_fingerprint()?;
    if !force {
        if link.key_stamp.as_deref() == Some(fingerprint.as_str()) {
            if link.file_stamp.as_deref() == Some(file_stamp.as_str()) {
                return Ok(Ran::default());
            }
            // Touched, or saved with nothing changed.
            if link.file_hash.as_deref() == Some(hash(&std::fs::read(&link.path).map_err(|e| e.to_string())?).as_str()) {
                link.file_stamp = Some(file_stamp);
                return Ok(Ran::default());
            }
        }
        if (now - modified).abs() < SETTLE_MS {
            return Ok(Ran::default());
        }
    }
    let mut report = Report::default();
    let mut settled = false;
    let mut message = None;
    for _ in 0..ATTEMPTS {
        match pass(store, state, link, attach, &mut report)? {
            Pass::FileChanged => continue,
            Pass::Done => {}
            Pass::NotWritten(why) => message = Some(why),
        }
        settled = true;
        break;
    }
    link.synced_at = Some(key_store::now_ms());
    link.file_stamp = stamp(&link.path).map(|(stamp, _)| stamp);
    link.file_hash = std::fs::read(&link.path).ok().map(|bytes| hash(&bytes));
    // Left unsettled, the next look runs again.
    link.key_stamp = settled.then(|| store.library_fingerprint()).transpose()?;
    if !settled {
        message = Some("The file kept changing while Key was syncing. Key will try again.".into());
    }
    Ok(Ran { report: Some(report), message })
}

/// Records how a run went on its link.
fn record(state: &State, row: &mut LinkRow, result: Result<Ran, String>) -> Result<Option<Report>, String> {
    let report = match result {
        Ok(Ran { report: Some(report), message }) => {
            row.report = Some(report.clone());
            row.message = message;
            Some(report)
        }
        Ok(_) => {
            // Back where it was, unchanged.
            if row.message.as_deref() == Some(MISSING) {
                row.message = None;
            }
            None
        }
        Err(message) => {
            row.message = Some(message);
            None
        }
    };
    state.save_link(row)?;
    Ok(report)
}

// ── Commands ─────────────────────────────────────────────────────────────────

pub fn links(store: &Store) -> Result<Vec<Link>, String> {
    let Some(state) = State::existing(store.root())? else { return Ok(vec![]) };
    Ok(state.links()?.iter().map(LinkRow::public).collect())
}

fn check_collection(store: &Store, collection: Option<&String>) -> Result<(), String> {
    match collection {
        Some(id) if !store.collections()?.iter().any(|c| &c.id == id) => Err("That collection no longer exists".into()),
        _ => Ok(()),
    }
}

/// Links a .bib file (created empty when it does not exist yet) and syncs it once: its
/// entries are imported, and a bound collection's sources are added to it.
pub fn link(store: &Store, path: &Path, collection_id: Option<String>, options: Option<Options>, attach: Attach) -> Result<Link, String> {
    if !path.is_absolute() {
        return Err("Choose a .bib file".into());
    }
    check_collection(store, collection_id.as_ref())?;
    if !path.exists() {
        let bib = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("bib"));
        if !bib || !path.parent().is_some_and(Path::is_dir) {
            return Err(format!("{} does not exist", path.display()));
        }
        std::fs::write(path, "").map_err(|e| e.to_string())?;
    }
    if !path.is_file() {
        return Err("Choose a .bib file".into());
    }
    let mut state = State::open(store.root())?;
    let same_file = |other: &Path| other == path || matches!((other.canonicalize(), path.canonicalize()), (Ok(a), Ok(b)) if a == b);
    if state.links()?.iter().any(|l| same_file(&l.path)) {
        return Err("That file is already linked".into());
    }
    let options = options.unwrap_or_default();
    let mut row = LinkRow {
        id: key_store::new_id(),
        path: path.to_path_buf(),
        collection_id,
        add_new_since: options.add_new.then(key_store::now_ms),
        options,
        paused: false,
        synced_at: None,
        checked_at: None,
        message: None,
        report: None,
        file_stamp: None,
        file_hash: None,
        key_stamp: None,
    };
    state.save_link(&row)?;
    let result = run_link(store, &mut state, &mut row, true, attach);
    record(&state, &mut row, result)?;
    Ok(row.public())
}

/// Changes a link's collection (`Some(None)` unbinds it), options or pause.
pub fn update(store: &Store, id: &str, collection_id: Option<Option<String>>, options: Option<Options>, paused: Option<bool>) -> Result<Link, String> {
    let state = State::open(store.root())?;
    let mut row = state.link(id)?;
    if let Some(collection) = collection_id {
        check_collection(store, collection.as_ref())?;
        row.collection_id = collection;
    }
    if let Some(options) = options {
        if options.add_new && !row.options.add_new {
            row.add_new_since = Some(key_store::now_ms());
        }
        row.options = options;
    }
    if let Some(paused) = paused {
        row.paused = paused;
    }
    // The next look compares again under the new settings.
    row.key_stamp = None;
    state.save_link(&row)?;
    Ok(row.public())
}

/// Forgets a link. What came from the file stays in Key; the file is not touched.
pub fn unlink(store: &Store, id: &str) -> Result<(), String> {
    match State::existing(store.root())? {
        Some(mut state) => state.remove_link(id),
        None => Ok(()),
    }
}

/// Syncs every link that is not paused (or the one named). Cheap when neither the file
/// (modified time, size, then content hash) nor the library changed since the last run.
pub fn sync(store: &Store, id: Option<&str>, force: bool, attach: Attach) -> Result<Outcome, String> {
    let Some(mut state) = State::existing(store.root())? else { return Ok(Outcome::default()) };
    let mut outcome = Outcome::default();
    for mut row in state.links()? {
        if id.is_some_and(|id| id != row.id) || row.paused {
            continue;
        }
        let result = run_link(store, &mut state, &mut row, force, attach);
        let report = record(&state, &mut row, result)?;
        outcome.ran |= report.is_some();
        outcome.links.push(LinkOutcome { id: row.id.clone(), report, message: row.message.clone() });
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    thread_local! {
        /// Runs once, just before a pass checks the file on disk and writes it.
        static BEFORE_WRITE: RefCell<Option<Box<dyn FnOnce()>>> = const { RefCell::new(None) };
    }

    pub(super) fn before_write() {
        if let Some(hook) = BEFORE_WRITE.with(|h| h.borrow_mut().take()) {
            hook();
        }
    }

    const BIB: &str = "@article{a,\n  title = {First paper},\n  volume = {1},\n  year = {2001},\n}\n\n@article{b,\n  title = {Second paper},\n  volume = {2},\n  year = {2002},\n}\n";

    #[test]
    fn a_file_changed_during_the_run_is_not_clobbered() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().join("library")).unwrap();
        let path = dir.path().join("refs.bib");
        std::fs::write(&path, BIB).unwrap();
        let link = link(&store, &path, None, None, &|_, _| Ok(())).unwrap();
        let state = State::open(store.root()).unwrap();
        let id = state.entries(&link.id).unwrap()["a"].id.clone().unwrap();
        store.update_source(&id, json!({ "volume": "9" }).as_object().unwrap()).unwrap();
        // The other app saves while Key is about to write.
        let other = path.clone();
        BEFORE_WRITE.with(|h| *h.borrow_mut() = Some(Box::new(move || std::fs::write(&other, BIB.replace("{2002}", "{2012}")).unwrap())));
        let outcome = sync(&store, None, true, &|_, _| Ok(())).unwrap();
        let report = outcome.links[0].report.clone().unwrap();
        assert_eq!((report.updated, report.written, report.conflict_count), (1, 1, 0), "{report:?}");
        // Both changes are in the file, and the other app's reached Key.
        assert_eq!(std::fs::read_to_string(&path).unwrap(), BIB.replace("{2002}", "{2012}").replace("volume = {1}", "volume = {9}"));
        let b = state.entries(&link.id).unwrap()["b"].id.clone().unwrap();
        assert_eq!(store.source(&b).unwrap().unwrap().field("date"), Some("2012"));
    }

    #[test]
    fn fields_are_added_and_removed_in_the_entry_s_own_layout() {
        let mut jabref = EntryEditor { text: "@Article{k,\n  author    = {A},\n  title     = {T},\n}".into(), newline: "\n" };
        jabref.add("doi", "{10.1/x}");
        assert_eq!(jabref.text, "@Article{k,\n  author    = {A},\n  title     = {T},\n  doi       = {10.1/x},\n}");
        jabref.remove("author");
        assert_eq!(jabref.text, "@Article{k,\n  title     = {T},\n  doi       = {10.1/x},\n}");
        let mut bibdesk = EntryEditor { text: "@article{k,\r\n\tauthor = {A},\r\n\tyear = {2001}}".into(), newline: "\r\n" };
        bibdesk.add("volume", "{3}");
        assert_eq!(bibdesk.text, "@article{k,\r\n\tauthor = {A},\r\n\tyear = {2001},\r\n\tvolume = {3}}");
        bibdesk.remove("volume");
        assert_eq!(bibdesk.text, "@article{k,\r\n\tauthor = {A},\r\n\tyear = {2001}}");
        bibdesk.set("year", "{2002}");
        bibdesk.remove("author");
        assert_eq!(bibdesk.text, "@article{k,\r\n\tyear = {2002}}");
        let mut inline = EntryEditor { text: "@misc{k, title = {T}}".into(), newline: "\n" };
        inline.add("year", "{2001}");
        assert_eq!(inline.text, "@misc{k, title = {T}, year = {2001}}");
        let mut empty = EntryEditor { text: "@misc{k}".into(), newline: "\n" };
        empty.add("year", "{2001}");
        assert_eq!(empty.text, "@misc{k,\n  year = {2001}\n}");
    }
}
