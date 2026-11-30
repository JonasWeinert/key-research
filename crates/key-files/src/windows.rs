use crate::content::{self, Encoding};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, Metadata},
    io::{Read, Seek, SeekFrom},
    path::Path,
};

pub const EDIT_LIMIT: u64 = 8 * 1024 * 1024;
pub const WINDOW_LIMIT: usize = 256 * 1024;
pub const CONFLICT: &str = "The file was changed in another app. Reload it before saving.";

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Revision {
    pub size: u64,
    pub modified: String,
    pub identity: String,
    pub changed: String,
    pub hash: Option<String>,
}
impl Revision {
    pub fn of(meta: &Metadata) -> Self {
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos().to_string())
            .unwrap_or_default();
        #[cfg(unix)]
        let (identity, changed) = {
            use std::os::unix::fs::MetadataExt;
            (
                format!("{}:{}", meta.dev(), meta.ino()),
                format!("{}:{}", meta.ctime(), meta.ctime_nsec()),
            )
        };
        #[cfg(not(unix))]
        let (identity, changed) = (String::new(), modified.clone());
        Self {
            size: meta.len(),
            modified,
            identity,
            changed,
            hash: None,
        }
    }
    pub fn same_disk(&self, other: &Self) -> bool {
        self.size == other.size
            && self.modified == other.modified
            && self.identity == other.identity
            && self.changed == other.changed
    }
}
pub fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub text: String,
    pub encoding: Encoding,
    pub revision: Revision,
    pub offset: u64,
    pub next_offset: u64,
    pub complete: bool,
    pub editable: bool,
}

/// No symlinks/devices: callers must additionally confine paths to a connected root.
pub fn open_file(path: &Path) -> Result<File, String> {
    let meta = std::fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Not a regular file".into());
    }
    let file = File::open(path).map_err(|e| e.to_string())?;
    if !Revision::of(&meta).same_disk(&Revision::of(&file.metadata().map_err(|e| e.to_string())?)) {
        return Err(CONFLICT.into());
    }
    Ok(file)
}

/// Read an entire editable document, or one bounded byte window. Returned offsets always
/// end on scalar boundaries. A caller continuing a large read must pass its revision.
pub fn read(
    path: &Path,
    offset: u64,
    limit: usize,
    expected: Option<&Revision>,
) -> Result<Window, String> {
    if limit == 0 || limit > WINDOW_LIMIT {
        return Err("Window must be between 1 and 262144 bytes".into());
    }
    let mut file = open_file(path)?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    let mut revision = Revision::of(&meta);
    if expected.is_some_and(|r| !r.same_disk(&revision)) {
        return Err(CONFLICT.into());
    }
    if offset > revision.size {
        return Err("Offset is beyond the end of the file".into());
    }
    if offset > 0 && expected.is_none() {
        return Err("Continuing a read requires its revision".into());
    }
    let small = revision.size <= EDIT_LIMIT;
    let editable = small && !meta.permissions().readonly();
    if small && offset != 0 {
        return Err("Small files are read as complete documents".into());
    }
    let mut probe = vec![0; 8192.min(revision.size as usize)];
    file.read_exact(&mut probe).map_err(|e| e.to_string())?;
    let encoding = content::detect(&probe, revision.size <= probe.len() as u64)?;
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| e.to_string())?;
    let wanted = if small {
        revision.size as usize
    } else {
        limit.min((revision.size - offset) as usize)
    };
    let mut bytes = vec![0; wanted];
    file.read_exact(&mut bytes).map_err(|e| e.to_string())?;
    let at_end = offset + bytes.len() as u64 == revision.size;
    if !at_end {
        match encoding {
            Encoding::Utf8 | Encoding::Utf8Bom => {
                if let Err(e) = std::str::from_utf8(&bytes) {
                    if e.error_len().is_none() {
                        bytes.truncate(e.valid_up_to());
                    }
                }
            }
            _ => {
                bytes.truncate(bytes.len() - bytes.len() % 2);
                if bytes.len() >= 2 {
                    let last = &bytes[bytes.len() - 2..];
                    let word = if encoding == Encoding::Utf16Le {
                        u16::from_le_bytes([last[0], last[1]])
                    } else {
                        u16::from_be_bytes([last[0], last[1]])
                    };
                    if (0xd800..=0xdbff).contains(&word) {
                        bytes.truncate(bytes.len() - 2);
                    }
                }
            }
        }
    }
    if bytes.is_empty() && offset < revision.size {
        return Err("Window is too small for the next character".into());
    }
    let text = content::decode(&bytes, encoding, offset == 0)?;
    // Validate controls in every window, including the tail of a misleading text file.
    if text.chars().any(|c| {
        c == '\0' || (c.is_control() && !matches!(c, '\n' | '\r' | '\t' | '\u{c}' | '\u{1b}'))
    }) {
        return Err("The file is binary, not editable text".into());
    }
    let next_offset = offset + bytes.len() as u64;
    if !revision.same_disk(&Revision::of(&file.metadata().map_err(|e| e.to_string())?))
        || !revision.same_disk(&Revision::of(
            &std::fs::metadata(path).map_err(|e| e.to_string())?,
        ))
    {
        return Err(CONFLICT.into());
    }
    if small {
        revision.hash = Some(hash(&bytes));
    }
    Ok(Window {
        text,
        encoding,
        revision,
        offset,
        next_offset,
        complete: offset == 0 && at_end,
        editable,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    #[test]
    fn windows_bound_a_hundred_megabytes_and_reject_stale_reads() {
        let mut f = tempfile::NamedTempFile::new().unwrap();
        f.write_all(&vec![b'x'; WINDOW_LIMIT + 10]).unwrap();
        f.as_file().set_len(100 * 1024 * 1024).unwrap();
        let first = read(f.path(), 0, 1024, None).unwrap();
        assert_eq!(first.text.len(), 1024);
        assert!(!first.editable && !first.complete);
        assert_eq!(first.revision.size, 100 * 1024 * 1024);
        let second = read(f.path(), first.next_offset, 1024, Some(&first.revision)).unwrap();
        assert_eq!(second.offset, 1024);
        assert_eq!(second.text.len(), 1024);
        f.as_file().set_len(99 * 1024 * 1024).unwrap();
        assert_eq!(
            read(f.path(), 2048, 1024, Some(&first.revision)).unwrap_err(),
            CONFLICT
        );
        assert!(read(f.path(), 0, WINDOW_LIMIT + 1, None).is_err());
    }
    #[test]
    fn windows_preserve_unicode_boundaries() {
        for encoding in [Encoding::Utf8, Encoding::Utf16Le, Encoding::Utf16Be] {
            let mut f = tempfile::NamedTempFile::new().unwrap();
            let bytes = content::encode(&format!("a🦀bαc{}", " ".repeat(8192)), encoding);
            f.write_all(&bytes).unwrap();
            f.as_file().set_len(EDIT_LIMIT + 100).unwrap();
            let first = read(f.path(), 0, 7, None).unwrap();
            let second = read(f.path(), first.next_offset, 4, Some(&first.revision)).unwrap();
            assert!(format!("a🦀bαc{}", " ".repeat(20)).starts_with(&(first.text + &second.text)));
            assert!(second.next_offset > second.offset);
        }
    }
    #[test]
    fn windows_small_documents_are_complete_and_hashed() {
        let mut f = tempfile::NamedTempFile::new().unwrap();
        f.write_all("a🦀b".as_bytes()).unwrap();
        let doc = read(f.path(), 0, 1, None).unwrap();
        assert!(doc.complete && doc.editable);
        assert_eq!(doc.text, "a🦀b");
        assert_eq!(doc.revision.hash, Some(hash("a🦀b".as_bytes())));
    }
}
