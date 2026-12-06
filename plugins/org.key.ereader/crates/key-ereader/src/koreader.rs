//! KOReader's highlights, read from what it leaves beside a book:
//! - `<book>.sdr/metadata.<ext>.lua` (also under `koreader/docsettings` or `hashdocsettings`):
//!   the newer `annotations` list (KOReader 2024.01 and later), or the older `highlight` table
//!   keyed by page with the `bookmarks` list holding the notes;
//! - the highlights JSON KOReader exports (one book, or a list of books).
//!
//! Each highlight keeps its text, note, chapter, page, positions (`pos0`/`pos1`), time, colour
//! and style (`drawer`). Bookmarks without highlighted text are left out.
use crate::lua::{self, Lua};
use serde::Serialize;
use serde_json::Value as Json;
use std::path::{Path, PathBuf};

/// One book's highlights as KOReader kept them.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    pub title: Option<String>,
    pub authors: Option<String>,
    /// Where the book was on the device (`doc_path`, or the export's `file`).
    pub file: Option<String>,
    /// KOReader's partial MD5 of the book's file (`partial_md5_checksum`).
    pub checksum: Option<String>,
    /// The metadata file it was read from.
    pub from: String,
    pub highlights: Vec<Highlight>,
    /// Bookmarks and empty entries that were left out.
    pub skipped: usize,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Highlight {
    pub text: String,
    pub note: Option<String>,
    pub chapter: Option<String>,
    /// The page number KOReader showed (1-based).
    pub page: Option<i64>,
    /// KOReader's positions: an xpointer string in reflowable books, `{page, x, y}` in PDFs.
    pub pos0: Option<Json>,
    pub pos1: Option<Json>,
    pub datetime: Option<String>,
    pub color: Option<String>,
    /// lighten, underscore, strikeout or invert.
    pub drawer: Option<String>,
}

impl Highlight {
    /// The page in a PDF (zero-based): the position's page, else the page shown.
    pub fn pdf_page(&self) -> Option<usize> {
        let from_pos = self.pos0.as_ref().and_then(|p| p.get("page")).and_then(Json::as_i64);
        from_pos.or(self.page).filter(|p| *p >= 1).map(|p| (p - 1) as usize)
    }
}

fn text(value: Option<&Lua>) -> Option<String> {
    let s = match value? {
        Lua::Str(s) => s.clone(),
        Lua::Num(n) => n.to_string(),
        _ => return None,
    };
    let s = s.trim().to_string();
    (!s.is_empty()).then_some(s)
}

fn int(value: Option<&Lua>) -> Option<i64> {
    value.and_then(Lua::num).filter(|n| n.is_finite()).map(|n| n as i64)
}

fn pos(value: Option<&Lua>) -> Option<Json> {
    value.filter(|v| !matches!(v, Lua::Nil)).map(Lua::to_json)
}

/// KOReader's own note text for a highlight of the older format is "Page N … @ time" when the
/// person wrote none.
fn real_note(note: Option<String>, highlighted: &str) -> Option<String> {
    let note = note?;
    let generated = note.starts_with("Page ") && note.contains(" @ ") && note.split(" @ ").last().is_some_and(|t| t.len() >= 10 && t.as_bytes()[..4].iter().all(u8::is_ascii_digit));
    (!generated && note != highlighted).then_some(note)
}

/// Reads a parsed `metadata.<ext>.lua`.
pub fn from_metadata(root: &Lua, from: &str) -> Result<Book, String> {
    if !matches!(root, Lua::Table(_)) {
        return Err("This is not KOReader metadata".into());
    }
    let props = root.get("doc_props");
    let mut book = Book {
        title: text(props.and_then(|p| p.get("title"))).or_else(|| text(root.get("stats").and_then(|s| s.get("title")))),
        authors: text(props.and_then(|p| p.get("authors"))).or_else(|| text(root.get("stats").and_then(|s| s.get("authors")))),
        file: text(root.get("doc_path")),
        checksum: text(root.get("partial_md5_checksum")).map(|c| c.to_ascii_lowercase()),
        from: from.to_string(),
        ..Default::default()
    };
    if let Some(annotations) = root.get("annotations") {
        // Newer KOReader: one list; a highlight has pos0 and text, a bookmark has neither.
        for entry in annotations.items() {
            let highlighted = text(entry.get("text"));
            match highlighted {
                Some(t) if entry.get("pos0").is_some() => book.highlights.push(Highlight {
                    note: text(entry.get("note")),
                    chapter: text(entry.get("chapter")),
                    page: int(entry.get("pageno")).or_else(|| int(entry.get("page"))),
                    pos0: pos(entry.get("pos0")),
                    pos1: pos(entry.get("pos1")),
                    datetime: text(entry.get("datetime")),
                    color: text(entry.get("color")),
                    drawer: text(entry.get("drawer")),
                    text: t,
                }),
                _ => book.skipped += 1,
            }
        }
        return Ok(book);
    }
    // Older KOReader: `highlight` keyed by page, each a list; notes are in `bookmarks`, whose
    // `notes` is the highlighted text and `text` the note.
    let bookmarks: Vec<&Lua> = root.get("bookmarks").map(Lua::items).unwrap_or_default();
    let mut used = vec![false; bookmarks.len()];
    for (page_key, list) in root.get("highlight").map(Lua::entries).unwrap_or(&[]) {
        let page = match page_key {
            lua::Key::Num(n) => Some(*n as i64),
            lua::Key::Str(s) => s.parse().ok(),
        };
        for entry in list.items() {
            let Some(t) = text(entry.get("text")) else {
                book.skipped += 1;
                continue;
            };
            let pos0 = pos(entry.get("pos0"));
            let datetime = text(entry.get("datetime"));
            let found = bookmarks.iter().enumerate().position(|(i, b)| {
                !used[i] && (b.get("highlighted").and_then(Lua::bool) == Some(true) || b.get("notes").is_some()) && (pos(b.get("pos0")) == pos0 && pos0.is_some() || (datetime.is_some() && text(b.get("datetime")) == datetime))
            });
            let note = found.and_then(|i| {
                used[i] = true;
                real_note(text(bookmarks[i].get("text")), &t)
            });
            book.highlights.push(Highlight {
                note,
                chapter: text(entry.get("chapter")),
                page,
                pos0,
                pos1: pos(entry.get("pos1")),
                datetime,
                color: text(entry.get("color")),
                drawer: text(entry.get("drawer")),
                text: t,
            });
        }
    }
    book.skipped += used.iter().filter(|u| !**u).count();
    Ok(book)
}

/// KOReader's exported highlights JSON: one book (`{title, author, file, entries}`) or a list.
pub fn from_export(json: &Json, from: &str) -> Result<Vec<Book>, String> {
    let books: Vec<&Json> = match json {
        Json::Array(list) => list.iter().collect(),
        Json::Object(_) if json.get("documents").is_some_and(Json::is_array) => json["documents"].as_array().into_iter().flatten().collect(),
        Json::Object(_) => vec![json],
        _ => return Err("This is not a KOReader highlights export".into()),
    };
    let s = |v: &Json, k: &str| v.get(k).and_then(Json::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let mut out = Vec::new();
    for book in books {
        let entries = book.get("entries").and_then(Json::as_array).ok_or("This is not a KOReader highlights export: a book has no entries")?;
        let mut b = Book { title: s(book, "title"), authors: s(book, "author").or_else(|| s(book, "authors")), file: s(book, "file"), checksum: s(book, "md5sum").or_else(|| s(book, "partial_md5_checksum")), from: from.to_string(), ..Default::default() };
        for entry in entries {
            match s(entry, "text") {
                Some(t) if entry.get("sort").and_then(Json::as_str) != Some("bookmark") => b.highlights.push(Highlight {
                    note: s(entry, "note"),
                    chapter: s(entry, "chapter"),
                    page: entry.get("page").and_then(|p| p.as_i64().or_else(|| p.as_str()?.parse().ok())),
                    pos0: entry.get("pos0").cloned(),
                    pos1: entry.get("pos1").cloned(),
                    datetime: entry.get("time").and_then(Json::as_i64).map(|t| t.to_string()).or_else(|| s(entry, "datetime")),
                    color: s(entry, "color"),
                    drawer: s(entry, "drawer"),
                    text: t,
                }),
                _ => b.skipped += 1,
            }
        }
        out.push(b);
    }
    Ok(out)
}

/// The metadata files under a path: the file itself, a book's `.sdr` folder, or every `.sdr`
/// folder in a folder (a device's books, KOReader's docsettings), at most `limit`.
pub fn metadata_files(path: &Path, limit: usize) -> Result<Vec<PathBuf>, String> {
    if path.is_file() {
        return Ok(vec![path.to_path_buf()]);
    }
    if !path.is_dir() {
        return Err(format!("{} is not there", path.display()));
    }
    let mut out = Vec::new();
    let mut stack = vec![(path.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let mut entries: Vec<PathBuf> = std::fs::read_dir(&dir).map_err(|e| e.to_string())?.filter_map(|e| e.ok().map(|e| e.path())).collect();
        entries.sort();
        let in_sdr = dir.extension().is_some_and(|e| e.eq_ignore_ascii_case("sdr"));
        for entry in entries {
            let name = entry.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if entry.is_dir() {
                // Not into hidden folders or links that could loop.
                if depth < 6 && !name.starts_with('.') && !entry.is_symlink() {
                    stack.push((entry, depth + 1));
                }
            } else if (in_sdr || dir == path) && is_metadata_name(&name) {
                out.push(entry);
                if out.len() >= limit {
                    return Ok(out);
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

/// `metadata.pdf.lua`, `metadata.epub.lua` (not `.old` backups); a hash-named `<md5>.lua` in
/// hashdocsettings counts too.
fn is_metadata_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".lua") && (lower.starts_with("metadata.") || (lower.len() == 36 && lower[..32].bytes().all(|b| b.is_ascii_hexdigit())))
}

/// The books in one file: metadata Lua or an export's JSON.
pub fn read_file(path: &Path) -> Result<Vec<Book>, String> {
    let size = std::fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size as usize > lua::MAX_BYTES {
        return Err("The file is too large to be KOReader highlights".into());
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&bytes);
    let from = path.to_string_lossy().into_owned();
    if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("json")) {
        let json: Json = serde_json::from_str(&text).map_err(|e| format!("This JSON could not be read: {e}"))?;
        return from_export(&json, &from);
    }
    let root = lua::parse(&text).map_err(|e| format!("KOReader's metadata could not be read: {e}"))?;
    Ok(vec![from_metadata(&root, &from)?])
}

/// KOReader's partial MD5 of a file (`util.partialMD5`): 1 KiB at 0, then at 1 KiB × 4ⁱ for
/// i = 0…10, as far as the file goes.
pub fn partial_md5(path: &Path) -> std::io::Result<String> {
    use md5::{Digest, Md5};
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    let mut hasher = Md5::new();
    let mut buf = vec![0u8; 1024];
    // LuaJIT's lshift(1024, -2) shifts by 30 bits (counts are taken mod 32), so the first
    // sample is at 0.
    for offset in std::iter::once(0u64).chain((0..=10).map(|i| 1024u64 << (2 * i))) {
        if offset >= len {
            break;
        }
        file.seek(SeekFrom::Start(offset))?;
        let mut read = 0;
        while read < buf.len() {
            let n = file.read(&mut buf[read..])?;
            if n == 0 {
                break;
            }
            read += n;
        }
        hasher.update(&buf[..read]);
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}
