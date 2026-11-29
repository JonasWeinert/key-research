// An EndNote library on disk, read into memory from a private copy of its database.
// EndNote keeps the file open while it runs and Key never writes to it, so the database
// (with its rollback journal or write-ahead log, when present) is copied and the copy is
// read. FORMAT.md says what is known about the layout and where that knowledge comes from.
use crate::Result;
use rusqlite::{Connection, OpenFlags, types::ValueRef};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

const SQLITE_HEADER: &[u8] = b"SQLite format 3\0";
/// Files SQLite keeps beside a database while a transaction is open.
const SIDE_FILES: [&str; 2] = ["-journal", "-wal"];

/// Where a library's parts are: `Name.enl` with `Name.Data/` beside it, or both inside a
/// `Name.enlp` package.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Library {
    /// What the user chose: the .enl file or the .enlp package.
    pub path: PathBuf,
    pub name: String,
    pub data_dir: PathBuf,
    /// The SQLite file Key reads: `Name.Data/sdb/sdb.eni`, else the .enl itself.
    pub database: PathBuf,
}

impl Library {
    pub fn resolve(path: &Path) -> Result<Library> {
        let missing = || format!("No EndNote library at {}.", path.display());
        let extension = extension(path);
        let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).ok_or_else(missing)?;
        let (enl, data_dir) = match extension.as_str() {
            "enlp" => {
                let inside: Vec<PathBuf> = std::fs::read_dir(path).map_err(|_| missing())?.flatten().map(|e| e.path()).collect();
                let enl = inside.iter().find(|p| extension_is(p, "enl") && p.is_file()).cloned();
                let data = enl.as_deref().and_then(data_dir_of).or_else(|| inside.iter().find(|p| extension_is(p, "data") && p.is_dir()).cloned());
                (enl, data)
            }
            "enl" => (path.is_file().then(|| path.to_path_buf()), data_dir_of(path)),
            "data" => (Some(path.with_extension("enl")).filter(|p| p.is_file()), path.is_dir().then(|| path.to_path_buf())),
            _ => return Err("Choose an EndNote library: a .enl file or a .enlp package.".into()),
        };
        let sdb = data_dir.as_ref().map(|d| d.join("sdb").join("sdb.eni")).filter(|p| p.is_file());
        let database = sdb
            .or_else(|| enl.clone().filter(|p| is_sqlite(p)))
            .ok_or_else(|| if enl.is_none() && data_dir.is_none() { missing() } else { format!("{stem} has no database Key can read (its .Data folder should hold sdb/sdb.eni).") })?;
        let data_dir = data_dir.unwrap_or_else(|| path.with_extension("Data"));
        Ok(Library { path: path.to_path_buf(), name: stem, data_dir, database })
    }

    /// An attached file's place on disk. EndNote stores it relative to `Name.Data/PDF`,
    /// in some versions as an `internal-pdf://` link.
    fn file(&self, stored: &str) -> PathBuf {
        let stored = stored.trim();
        if let Some(absolute) = stored.strip_prefix("file://") {
            return PathBuf::from(percent_decode(absolute));
        }
        let relative = stored.strip_prefix("internal-pdf://").unwrap_or(stored).replace('\\', "/");
        if Path::new(&relative).is_absolute() {
            return PathBuf::from(relative);
        }
        let plain = self.data_dir.join("PDF").join(&relative);
        if !plain.is_file() && relative.contains('%') {
            let decoded = self.data_dir.join("PDF").join(percent_decode(&relative));
            if decoded.is_file() {
                return decoded;
            }
        }
        plain
    }
}

fn extension(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

fn extension_is(path: &Path, wanted: &str) -> bool {
    extension(path) == wanted
}

/// `Name.Data` beside `Name.enl`, however the folder's extension is cased.
fn data_dir_of(enl: &Path) -> Option<PathBuf> {
    ["Data", "data", "DATA"].iter().map(|e| enl.with_extension(e)).find(|p| p.is_dir())
}

fn is_sqlite(path: &Path) -> bool {
    use std::io::Read;
    let mut header = [0u8; 16];
    std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut header)).is_ok() && header == SQLITE_HEADER
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%').then(|| text.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(byte) => {
                out.push(byte);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

/// A library found on this computer.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub path: PathBuf,
    pub name: String,
    /// When its database last changed, in milliseconds.
    pub modified_at: i64,
}

/// EndNote libraries in the usual places: Documents (EndNote's default) and iCloud Drive,
/// each with the folders directly inside. KEY_ENDNOTE_LIBRARY names the only one instead.
pub fn libraries() -> Vec<Found> {
    let found = |library: Library| Found { modified_at: Stamp::of(&library.database).map_or(0, |s| s.modified_ms), path: library.path, name: library.name };
    // Automated checks point Key at a fixture library.
    if let Some(path) = std::env::var_os("KEY_ENDNOTE_LIBRARY").filter(|p| !p.is_empty()) {
        return Library::resolve(Path::new(&path)).map(found).into_iter().collect();
    }
    let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from) else { return Vec::new() };
    let cloud = home.join("Library/Mobile Documents/com~apple~CloudDocs");
    let mut paths = Vec::new();
    for root in [home.join("Documents"), cloud.join("Documents"), cloud] {
        scan(&root, 1, &mut paths);
    }
    let mut seen = HashSet::new();
    let mut list: Vec<Found> = paths
        .into_iter()
        .filter(|p| seen.insert(std::fs::canonicalize(p).unwrap_or_else(|_| p.clone())))
        .filter_map(|p| Library::resolve(&p).ok())
        .map(found)
        .collect();
    list.sort_by(|a, b| b.modified_at.cmp(&a.modified_at).then(a.name.cmp(&b.name)));
    list
}

/// Folders looked into below each place; a Documents folder can hold thousands.
const MAX_FOLDERS: usize = 400;

fn scan(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut folders = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        match extension(&path).as_str() {
            "enl" | "enlp" => out.push(path),
            // A library's own folder, and other apps' packages, hold no libraries.
            "data" | "app" | "photoslibrary" | "key" => {}
            _ if depth > 0 && folders < MAX_FOLDERS && entry.file_type().is_ok_and(|t| t.is_dir()) => {
                folders += 1;
                scan(&path, depth - 1, out);
            }
            _ => {}
        }
    }
}

/// When the database last changed, so a sync can tell whether there is anything new.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Stamp {
    pub modified_ms: i64,
    pub size: u64,
}

impl Stamp {
    /// Of the database and its journal or write-ahead log: a change may sit in those for a
    /// while before it reaches the main file.
    pub fn of(database: &Path) -> Result<Stamp> {
        let metadata = std::fs::metadata(database).map_err(|e| format!("Could not read the EndNote library ({}): {e}", database.display()))?;
        let modified = |m: &std::fs::Metadata| m.modified().ok().and_then(|m| m.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
        let mut stamp = Stamp { modified_ms: modified(&metadata), size: metadata.len() };
        for suffix in SIDE_FILES {
            if let Ok(side) = std::fs::metadata(side_file(database, suffix)) {
                stamp.modified_ms = stamp.modified_ms.max(modified(&side));
                stamp.size += side.len();
            }
        }
        Ok(stamp)
    }

    /// Milliseconds since the library was last written.
    pub fn age_ms(&self) -> i64 {
        SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64) - self.modified_ms
    }
}

fn side_file(database: &Path, suffix: &str) -> PathBuf {
    let mut name = database.file_name().unwrap_or_default().to_os_string();
    name.push(suffix);
    database.with_file_name(name)
}

#[derive(Clone, Debug)]
pub struct Record {
    /// EndNote's record number, unique within one library.
    pub id: i64,
    pub type_id: i64,
    /// When it was added to the library, in seconds.
    pub added: Option<i64>,
    /// Every filled column of the record, by EndNote's column name.
    pub fields: Vec<(String, String)>,
}

/// A custom group, or a group set (the folder groups sit in).
#[derive(Clone, Debug)]
pub struct Group {
    /// EndNote's own id for it (a UUID), stable across renames.
    pub id: String,
    pub name: String,
    /// The group set it sits in.
    pub parent: Option<String>,
    pub is_set: bool,
    /// Record numbers filed in it.
    pub members: Vec<i64>,
}

pub struct Snapshot {
    pub library: Library,
    pub stamp: Stamp,
    /// Records outside EndNote's trash.
    pub records: Vec<Record>,
    /// Every record number, also those in the trash, with the time it was added: what
    /// tells this library from another one at the same place.
    pub added_of: HashMap<i64, Option<i64>>,
    /// Group sets first, then groups, so a mirror can create parents before children.
    pub groups: Vec<Group>,
    /// Record number → attached files, in EndNote's order.
    pub files: HashMap<i64, Vec<PathBuf>>,
    /// Record number → its colour tags, by name.
    pub tags: HashMap<i64, Vec<String>>,
    /// Reference type number → name.
    pub type_names: HashMap<i64, String>,
}

static CACHE: Mutex<Option<Arc<Snapshot>>> = Mutex::new(None);

impl Snapshot {
    /// The library as it is now, reusing the last copy while the file is unchanged.
    pub fn load(library: &Library) -> Result<Arc<Snapshot>> {
        let stamp = Stamp::of(&library.database)?;
        let mut cache = CACHE.lock().map_err(|_| "EndNote cache lock poisoned")?;
        if let Some(cached) = cache.as_ref().filter(|c| c.library == *library && c.stamp == stamp) {
            return Ok(cached.clone());
        }
        let snapshot = Arc::new(Self::read(library)?);
        *cache = Some(snapshot.clone());
        Ok(snapshot)
    }

    pub fn forget() {
        if let Ok(mut cache) = CACHE.lock() {
            *cache = None;
        }
    }

    fn read(library: &Library) -> Result<Snapshot> {
        let copy = tempfile::tempdir().map_err(|e| e.to_string())?;
        let target = copy.path().join("library.sqlite");
        // EndNote may commit while the file is copied; copy again until it holds still.
        let mut stamp = Stamp::of(&library.database)?;
        for attempt in 0.. {
            std::fs::copy(&library.database, &target).map_err(|e| format!("Could not read the EndNote library: {e}"))?;
            for suffix in SIDE_FILES {
                let _ = std::fs::remove_file(side_file(&target, suffix));
                let side = side_file(&library.database, suffix);
                if side.is_file() {
                    let _ = std::fs::copy(&side, side_file(&target, suffix));
                }
            }
            let after = Stamp::of(&library.database)?;
            if after == stamp || attempt >= 4 {
                stamp = after;
                break;
            }
            stamp = after;
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
        // Read-write on the copy, so SQLite can roll back a transaction that was half written.
        let db = Connection::open_with_flags(&target, OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(|e| e.to_string())?;
        let table = ["refs", "enl_refs"].into_iter().find(|t| exists(&db, t)).ok_or("This EndNote library has no table of references Key knows. It may be from a version Key cannot read yet.")?;

        let mut records = Vec::new();
        let mut added_of = HashMap::new();
        // No ORDER BY or WHERE on text: EndNote's indexes use collations only it has.
        for row in rows(&db, &format!("SELECT * FROM {table}"))? {
            let number = |name: &str| row.iter().find(|(n, _)| n == name).and_then(|(_, v)| v.trim().parse::<i64>().ok());
            let Some(id) = number("id") else { continue };
            let added = number("added_to_library").filter(|t| *t > 0);
            added_of.insert(id, added);
            if number("trash_state").unwrap_or(0) != 0 {
                continue;
            }
            records.push(Record { id, type_id: number("reference_type").unwrap_or(0), added, fields: row });
        }
        records.sort_by_key(|r| r.id);

        let mut files: HashMap<i64, Vec<PathBuf>> = HashMap::new();
        if exists(&db, "file_res") {
            let mut attached: Vec<(i64, i64, String)> = rows(&db, "SELECT refs_id, file_pos, file_path FROM file_res")?
                .into_iter()
                .filter_map(|row| {
                    let get = |name: &str| row.iter().find(|(n, _)| n == name).map(|(_, v)| v.clone());
                    Some((get("refs_id")?.parse().ok()?, get("file_pos").and_then(|p| p.parse().ok()).unwrap_or(0), get("file_path")?))
                })
                .collect();
            attached.sort();
            for (record, _, path) in attached {
                files.entry(record).or_default().push(library.file(&path));
            }
        }

        let mut groups = Vec::new();
        if exists(&db, "groups") {
            // Group sets live in `misc` (code 17), each listing the groups inside it.
            let mut set_of: HashMap<String, String> = HashMap::new();
            if exists(&db, "misc") {
                for row in rows(&db, "SELECT subcode, value FROM misc WHERE code = 17").unwrap_or_default() {
                    let get = |name: &str| row.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str());
                    let Some(xml) = get("value") else { continue };
                    let Some(name) = element(xml, "name") else { continue };
                    let id = element(xml, "id").unwrap_or_else(|| format!("set-{}", get("subcode").unwrap_or("0")));
                    for member in elements(xml, "member") {
                        set_of.insert(member, id.clone());
                    }
                    groups.push(Group { id, name, parent: None, is_set: true, members: Vec::new() });
                }
            }
            groups.sort_by(|a, b| a.name.cmp(&b.name));
            let mut plain = Vec::new();
            let mut statement = db.prepare("SELECT group_id, spec, members FROM groups").map_err(|e| e.to_string())?;
            let mut query = statement.query([]).map_err(|e| e.to_string())?;
            while let Some(row) = query.next().map_err(|e| e.to_string())? {
                let group_id: i64 = row.get(0).map_err(|e| e.to_string())?;
                let spec = text(row.get_ref(1).map_err(|e| e.to_string())?).unwrap_or_default();
                let Some(name) = element(&spec, "name") else { continue };
                let id = element(&spec, "id").unwrap_or_else(|| format!("group-{group_id}"));
                let members = match row.get_ref(2).map_err(|e| e.to_string())? {
                    ValueRef::Blob(blob) => group_members(blob),
                    _ => Vec::new(),
                };
                plain.push(Group { parent: set_of.get(&id).cloned(), id, name, is_set: false, members });
            }
            plain.sort_by(|a, b| a.name.cmp(&b.name));
            groups.extend(plain);
        }

        Ok(Snapshot { library: library.clone(), stamp, records, added_of, groups, files, tags: tags(&db), type_names: type_names() })
    }

    /// The groups each record is filed in, by group id.
    pub fn groups_of(&self) -> HashMap<i64, Vec<&str>> {
        let mut of: HashMap<i64, Vec<&str>> = HashMap::new();
        for group in &self.groups {
            for member in &group.members {
                of.entry(*member).or_default().push(&group.id);
            }
        }
        of
    }

    /// The groups an import of `chosen` covers: the chosen groups, and those inside a
    /// chosen group set. None for the whole library.
    pub fn chosen_groups(&self, chosen: Option<&Vec<String>>) -> Option<HashSet<&str>> {
        let chosen = chosen?;
        Some(self.groups.iter().filter(|g| chosen.contains(&g.id) || g.parent.as_ref().is_some_and(|p| chosen.contains(p))).map(|g| g.id.as_str()).collect())
    }
}

/// Colour tags: `tag_groups` names them, `tag_members` lists each record's tag ids as hex
/// words. Left out when the tables are missing or need EndNote's own text search.
fn tags(db: &Connection) -> HashMap<i64, Vec<String>> {
    let mut of = HashMap::new();
    if !exists(db, "tag_groups") || !exists(db, "tag_members") {
        return of;
    }
    let names: HashMap<i64, String> = rows(db, "SELECT group_id, spec FROM tag_groups")
        .unwrap_or_default()
        .into_iter()
        .filter_map(|row| {
            let get = |name: &str| row.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str());
            Some((get("group_id")?.parse().ok()?, element(get("spec")?, "name")?))
        })
        .collect();
    for row in rows(db, "SELECT rowid AS record, tag_ids FROM tag_members").unwrap_or_default() {
        let get = |name: &str| row.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str());
        let (Some(record), Some(ids)) = (get("record").and_then(|r| r.parse::<i64>().ok()), get("tag_ids")) else { continue };
        let tags: Vec<String> = ids.split_whitespace().filter_map(|id| i64::from_str_radix(id, 16).ok()).filter_map(|id| names.get(&id).cloned()).collect();
        if !tags.is_empty() {
            of.insert(record, tags);
        }
    }
    of
}

/// A group's members: four bytes of header, a little-endian count, then that many
/// little-endian record numbers.
fn group_members(blob: &[u8]) -> Vec<i64> {
    let word = |at: usize| blob.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as i64);
    let Some(count) = word(4) else { return Vec::new() };
    (0..count as usize).map_while(|i| word(8 + i * 4)).filter(|id| *id > 0).collect()
}

/// Every row of a query as (column, text) pairs, leaving out empty values and blobs that
/// are not text.
fn rows(db: &Connection, sql: &str) -> Result<Vec<Vec<(String, String)>>> {
    let mut statement = db.prepare(sql).map_err(|e| e.to_string())?;
    let columns: Vec<String> = statement.column_names().into_iter().map(String::from).collect();
    let mut query = statement.query([]).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    while let Some(row) = query.next().map_err(|e| e.to_string())? {
        let mut values = Vec::new();
        for (index, column) in columns.iter().enumerate() {
            if let Some(value) = text(row.get_ref(index).map_err(|e| e.to_string())?).filter(|v| !v.trim().is_empty()) {
                values.push((column.clone(), value));
            }
        }
        out.push(values);
    }
    Ok(out)
}

fn text(value: ValueRef) -> Option<String> {
    match value {
        ValueRef::Null => None,
        ValueRef::Integer(n) => Some(n.to_string()),
        ValueRef::Real(n) => Some(n.to_string()),
        ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).to_string()),
        // Group and tag definitions are XML kept as blobs.
        ValueRef::Blob(bytes) => std::str::from_utf8(bytes).ok().map(String::from),
    }
}

fn exists(db: &Connection, table: &str) -> bool {
    db.query_row("SELECT 1 FROM sqlite_master WHERE name = ?", [table], |_| Ok(())).is_ok()
}

/// The text of the first `<name>…</name>` in a group's definition.
fn element(xml: &str, name: &str) -> Option<String> {
    elements(xml, name).into_iter().next()
}

fn elements(xml: &str, name: &str) -> Vec<String> {
    let (open, close) = (format!("<{name}"), format!("</{name}>"));
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find(&open) {
        rest = &rest[start + open.len()..];
        // `<name>` or `<name attr="…">`, not `<names>`.
        if !rest.starts_with(['>', ' ']) {
            continue;
        }
        let Some(end_of_tag) = rest.find('>') else { break };
        let Some(end) = rest.find(&close) else { break };
        if end_of_tag < end {
            let value = rest[end_of_tag + 1..end].trim();
            if !value.is_empty() {
                out.push(value.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&"));
            }
        }
        rest = &rest[end + close.len()..];
    }
    out
}

/// EndNote's reference types in the order its database numbers them (EndNote 2025). The
/// user's own table (RefTypeTable.xml, which also holds renamed and custom types) wins.
const TYPE_NAMES: [&str; 58] = [
    "Journal Article",
    "Book",
    "Thesis",
    "Conference Proceedings",
    "Personal Communication",
    "Newspaper Article",
    "Computer Program",
    "Book Section",
    "Magazine Article",
    "Edited Book",
    "Report",
    "Map",
    "Audiovisual Material",
    "Artwork",
    "",
    "Patent",
    "Web Page",
    "Bill",
    "Case",
    "Hearing",
    "Manuscript",
    "Film or Broadcast",
    "Statute",
    "",
    "",
    "Figure",
    "Chart or Table",
    "Equation",
    "Electronic Article",
    "Electronic Book",
    "Online Database",
    "Generic",
    "Government Document",
    "Conference Paper",
    "Online Multimedia",
    "Classical Work",
    "Legal Rule or Regulation",
    "Unpublished Work",
    "",
    "",
    "",
    "",
    "Aggregated Database",
    "Blog",
    "Catalog",
    "Pamphlet",
    "Serial",
    "Standard",
    "Dataset",
    "Electronic Book Section",
    "Music",
    "Podcast",
    "Press Release",
    "Interview",
    "Discussion Forum",
    "Social Media",
    "Television Episode",
    "Multimedia Application",
];

fn type_names() -> HashMap<i64, String> {
    let mut names: HashMap<i64, String> = TYPE_NAMES.iter().enumerate().filter(|(_, n)| !n.is_empty()).map(|(i, n)| (i as i64, n.to_string())).collect();
    let folders = [
        std::env::var_os("APPDATA").map(|d| PathBuf::from(d).join("EndNote")),
        std::env::var_os("HOME").map(|d| PathBuf::from(d).join("Library/Application Support/EndNote")),
    ];
    for folder in folders.into_iter().flatten() {
        if let Ok(xml) = std::fs::read_to_string(folder.join("RefTypeTable.xml")) {
            names.extend(parse_type_table(&xml));
        }
    }
    names
}

/// `<RefType id="0" name="Journal Article" …>` entries of EndNote's RefTypeTable.xml.
pub(crate) fn parse_type_table(xml: &str) -> HashMap<i64, String> {
    let attribute = |tag: &str, name: &str| -> Option<String> {
        let start = tag.find(&format!(" {name}=\""))? + name.len() + 3;
        Some(tag[start..start + tag[start..].find('"')?].to_string())
    };
    xml.split("<RefType ")
        .skip(1)
        .filter_map(|rest| {
            let tag = format!(" {}", &rest[..rest.find('>')?]);
            let name = attribute(&tag, "name").filter(|n| !n.is_empty() && !n.starts_with("Unused"))?;
            Some((attribute(&tag, "id")?.parse().ok()?, name))
        })
        .collect()
}
