//! "Send to device": a source's book file copied into the folder the person chose, a folder an
//! e-reader takes books from (a Boox or Kindle sync folder: Dropbox, OneDrive, Send to Kindle's
//! desktop folder, a mounted device). The copy gets a clean name ("Author - Year - Title.pdf"),
//! is written beside its final name and renamed into place (so a sync client never uploads half
//! a file), and is always inside the chosen folder.
use key_store::Source;
use serde_json::Value as Json;
use std::path::{Path, PathBuf};

/// The book files an e-reader takes through a folder.
pub const KINDS: &[&str] = &["pdf", "epub"];
const MAX_NAME: usize = 120;

/// "Smith", "Smith and Jones", "Smith et al." (authors, else anyone).
fn first_creator(source: &Source) -> String {
    let family = |c: &key_store::Creator| c.family.clone().or_else(|| c.literal.clone()).or_else(|| c.given.clone()).unwrap_or_default();
    let mut people: Vec<_> = source.creators.iter().filter(|c| c.role == "author").collect();
    if people.is_empty() {
        people = source.creators.iter().collect();
    }
    match people.as_slice() {
        [] => String::new(),
        [one] => family(one),
        [a, b] => format!("{} and {}", family(a), family(b)),
        [a, ..] => format!("{} et al.", family(a)),
    }
}

fn year(source: &Source) -> Option<String> {
    if let Some(y) = source.fields.get("year").and_then(Json::as_i64) {
        return Some(y.to_string());
    }
    let digits: String = source.field("date")?.chars().skip_while(|c| !c.is_ascii_digit()).take(4).collect();
    (digits.len() == 4 && digits.chars().all(|c| c.is_ascii_digit())).then_some(digits)
}

/// A name that is safe on macOS, Windows, FAT-formatted devices and cloud folders: no path
/// separators or reserved characters, no control characters, no leading dots, at most 120
/// characters. Empty when nothing is left.
pub fn clean(name: &str) -> String {
    let replaced: String = name.chars().map(|c| if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { ' ' } else { c }).collect();
    let mut out = replaced.split_whitespace().collect::<Vec<_>>().join(" ");
    if out.chars().count() > MAX_NAME {
        out = out.chars().take(MAX_NAME).collect::<String>();
    }
    out.trim_matches(|c: char| c == '.' || c == ' ').to_string()
}

/// The file name a source is sent under: "Author - Year - Title.ext".
pub fn file_name(source: &Source, ext: &str) -> String {
    let title = source.title().trim();
    let parts: Vec<String> = [first_creator(source), year(source).unwrap_or_default(), title.to_string()].into_iter().filter(|p| !p.trim().is_empty()).collect();
    let mut base = clean(&parts.join(" - "));
    if base.is_empty() {
        base = "Untitled".into();
    }
    format!("{base}.{}", ext.to_ascii_lowercase())
}

/// `name` inside `folder`, refused when it would land anywhere else (a separator, `..`, an
/// absolute path) or when the folder is not there.
pub fn target_in(folder: &Path, name: &str) -> Result<PathBuf, String> {
    let folder = folder.canonicalize().map_err(|_| format!("The device folder {} is not there. Choose it again in Workspace Settings.", folder.display()))?;
    if !folder.is_dir() {
        return Err("The device folder is not a folder".into());
    }
    let path = Path::new(name);
    let mut parts = path.components();
    let single = matches!((parts.next(), parts.next()), (Some(std::path::Component::Normal(_)), None));
    if !single || name.contains(['/', '\\']) || name.trim_matches('.').is_empty() {
        return Err(format!("“{name}” would be outside the device folder"));
    }
    let target = folder.join(name);
    if target.parent() != Some(folder.as_path()) {
        return Err(format!("“{name}” would be outside the device folder"));
    }
    // An existing link there must not lead out of the folder.
    if target.is_symlink() {
        return Err(format!("“{name}” in the device folder is a link; Key does not write through it"));
    }
    Ok(target)
}

fn same_bytes(a: &Path, b: &Path) -> bool {
    match (std::fs::metadata(a), std::fs::metadata(b)) {
        (Ok(x), Ok(y)) if x.len() == y.len() => std::fs::read(a).ok() == std::fs::read(b).ok(),
        _ => false,
    }
}

/// What happened to one file.
#[derive(Debug, PartialEq)]
pub enum Sent {
    Copied(PathBuf),
    /// The same file was there already.
    Unchanged(PathBuf),
}

/// Copies `file` into `folder` as `name`: replacing `previous` (what was sent for this source
/// before) when that is the name, keeping a different book of the same name by numbering this
/// one ("Name 2.pdf").
pub fn copy(file: &Path, folder: &Path, name: &str, previous: Option<&Path>) -> Result<Sent, String> {
    let ext = Path::new(name).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let stem = name.strip_suffix(&format!(".{ext}")).unwrap_or(name).to_string();
    let mut n = 1;
    let target = loop {
        let candidate = if n == 1 { name.to_string() } else { format!("{stem} {n}.{ext}") };
        let target = target_in(folder, &candidate)?;
        if !target.exists() || previous == Some(target.as_path()) {
            break target;
        }
        if same_bytes(file, &target) {
            return Ok(Sent::Unchanged(target));
        }
        n += 1;
        if n > 99 {
            return Err(format!("Too many files named “{stem}” in the device folder"));
        }
    };
    if target.exists() && same_bytes(file, &target) {
        return Ok(Sent::Unchanged(target));
    }
    let partial = target.with_file_name(format!(".{}.key-partial", target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()));
    std::fs::copy(file, &partial).map_err(|e| {
        let _ = std::fs::remove_file(&partial);
        format!("Key could not copy the file to the device folder: {e}")
    })?;
    std::fs::rename(&partial, &target).map_err(|e| {
        let _ = std::fs::remove_file(&partial);
        format!("Key could not copy the file to the device folder: {e}")
    })?;
    Ok(Sent::Copied(target))
}
