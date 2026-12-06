// The book's zip, read with limits: an EPUB is a file someone else made, so the archive may lie
// about its sizes, hold far more than it says (a zip bomb) or name paths outside itself. Entries
// are only ever read into memory (nothing is written to disk), by names resolved inside the
// archive; each read is capped, and so is everything read from one book.
use std::collections::HashMap;
use std::io::{Read, Seek};

/// The most entries a book may have.
pub const MAX_ENTRIES: usize = 20_000;
/// The most one entry may hold when read.
pub const MAX_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
/// The most read from one book in all.
pub const MAX_TOTAL_BYTES: u64 = 768 * 1024 * 1024;
/// A small entry may be deflated this much; a larger ratio beyond `RATIO_FLOOR` is a bomb.
const MAX_RATIO: u64 = 200;
const RATIO_FLOOR: u64 = 1024 * 1024;

pub struct Archive<R: Read + Seek> {
    zip: zip::ZipArchive<R>,
    /// Entry name → its index, for names that are safe paths.
    names: HashMap<String, usize>,
    read: u64,
}

impl<R: Read + Seek> Archive<R> {
    pub fn new(reader: R) -> Result<Self, String> {
        let zip = zip::ZipArchive::new(reader).map_err(|e| format!("This is not an EPUB book (its zip cannot be read: {e})"))?;
        if zip.len() > MAX_ENTRIES {
            return Err(format!("This book has more than {MAX_ENTRIES} files"));
        }
        let mut names = HashMap::new();
        for i in 0..zip.len() {
            let Some(name) = zip.name_for_index(i) else { continue };
            if safe_name(name) {
                names.entry(name.to_string()).or_insert(i);
            }
        }
        Ok(Self { zip, names, read: 0 })
    }

    pub fn contains(&self, name: &str) -> bool {
        self.names.contains_key(name)
    }

    /// An entry's bytes, within the limits.
    pub fn read(&mut self, name: &str) -> Result<Vec<u8>, String> {
        let index = *self.names.get(name).ok_or_else(|| format!("The book has no {name}"))?;
        let mut file = self.zip.by_index(index).map_err(|e| format!("{name}: {e}"))?;
        if file.is_dir() {
            return Err(format!("{name} is a folder"));
        }
        let declared = file.size();
        let compressed = file.compressed_size().max(1);
        if declared > MAX_ENTRY_BYTES {
            return Err(format!("{name} is too large"));
        }
        if declared > RATIO_FLOOR && declared / compressed > MAX_RATIO {
            return Err(format!("{name} expands too far to be read safely"));
        }
        let left = MAX_TOTAL_BYTES.saturating_sub(self.read);
        let cap = MAX_ENTRY_BYTES.min(left);
        let mut out = Vec::with_capacity(declared.min(cap) as usize);
        // The sizes in the zip can lie: never read more than the cap, whatever it says.
        (&mut file).take(cap + 1).read_to_end(&mut out).map_err(|e| format!("{name}: {e}"))?;
        if out.len() as u64 > cap {
            return Err(if cap < MAX_ENTRY_BYTES { "The book holds more than can be read safely".into() } else { format!("{name} is too large") });
        }
        self.read += out.len() as u64;
        Ok(out)
    }

    /// An entry as text (UTF-8, a byte-order mark dropped; UTF-16 when it starts with one).
    pub fn text(&mut self, name: &str) -> Result<String, String> {
        Ok(decode_text(&self.read(name)?))
    }
}

/// A name inside the archive: relative, no `..`, no backslashes or NULs.
pub fn safe_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('/') && !name.contains('\\') && !name.contains('\0') && !name.split('/').any(|part| part == "..") && name.len() < 1024
}

pub fn decode_text(bytes: &[u8]) -> String {
    match bytes {
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        [0xFF, 0xFE, rest @ ..] => String::from_utf16_lossy(&rest.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()),
        [0xFE, 0xFF, rest @ ..] => String::from_utf16_lossy(&rest.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect::<Vec<_>>()),
        _ => String::from_utf8_lossy(bytes).into_owned(),
    }
}

/// `href` (percent-encoded, relative to the entry `base`) as an entry name, without its
/// fragment; `None` when it leaves the archive or is not a path inside it (a URL).
pub fn resolve(base: &str, href: &str) -> Option<String> {
    let path = href.split('#').next().unwrap_or("");
    if path.is_empty() || path.contains(':') || path.starts_with('/') || path.starts_with("//") {
        return None;
    }
    let path = percent_decode(path.split('?').next().unwrap_or(""));
    let mut parts: Vec<&str> = base.split('/').collect();
    parts.pop();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            other => parts.push(other),
        }
    }
    let name = parts.join("/");
    safe_name(&name).then_some(name)
}

pub fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Some(value) = text.get(i + 1..i + 3).and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_book() {
        assert_eq!(resolve("OEBPS/text/ch1.xhtml", "../images/a%20b.png").as_deref(), Some("OEBPS/images/a b.png"));
        assert_eq!(resolve("OEBPS/ch1.xhtml", "ch2.xhtml#n1").as_deref(), Some("OEBPS/ch2.xhtml"));
        assert_eq!(resolve("ch1.xhtml", "../../etc/passwd"), None);
        assert_eq!(resolve("ch1.xhtml", "https://example.com/a.png"), None);
        assert_eq!(resolve("ch1.xhtml", "/abs.png"), None);
        assert_eq!(resolve("ch1.xhtml", "#only"), None);
        assert!(!safe_name("../x") && !safe_name("a\\b") && safe_name("OEBPS/x.xhtml"));
    }
}
