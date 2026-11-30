use crate::{
    content::{self, Encoding},
    windows::{self, CONFLICT, EDIT_LIMIT, Revision},
};
use std::{
    io::{Read, Write},
    path::Path,
    sync::Mutex,
};

// Serialize this process's writers as well as checking changes from other processes.
static WRITES: Mutex<()> = Mutex::new(());

fn verify(path: &Path, expected: &Revision) -> Result<(std::fs::Metadata, Vec<u8>), String> {
    let mut file = windows::open_file(path)?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if meta.permissions().readonly() {
        return Err("The file is read-only".into());
    }
    if !expected.same_disk(&Revision::of(&meta)) {
        return Err(CONFLICT.into());
    }
    if meta.len() > EDIT_LIMIT || expected.hash.is_none() {
        return Err("A partial or large-file window cannot be saved".into());
    }
    let mut bytes = Vec::new();
    Read::by_ref(&mut file)
        .take(EDIT_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 != meta.len() || expected.hash.as_deref() != Some(&windows::hash(&bytes))
    {
        return Err(CONFLICT.into());
    }
    Ok((meta, bytes))
}

/// Save only a full, previously read document. Revisions are mandatory; no force flag.
/// Atomic replacement prevents partial files. The final disk check follows staging/fsync;
/// as with document autosaves, another process must not write during the final rename.
pub fn write(
    path: &Path,
    text: &str,
    encoding: Encoding,
    expected: &Revision,
) -> Result<Revision, String> {
    let _guard = WRITES.lock().map_err(|_| "File writer unavailable")?;
    let (meta, original) = verify(path, expected)?;
    if content::detect(&original, true)? != encoding {
        return Err("Text encoding changed; reload the file".into());
    }
    let bytes = content::encode(text, encoding);
    if bytes.len() as u64 > EDIT_LIMIT {
        return Err("The edited document exceeds the 8 MB editing limit".into());
    }
    content::detect(&bytes, true)?;
    let parent = path.parent().ok_or("File has no parent folder")?;
    let mut staged = tempfile::Builder::new()
        .prefix(".key-saving-")
        .tempfile_in(parent)
        .map_err(|e| e.to_string())?;
    staged.write_all(&bytes).map_err(|e| e.to_string())?;
    staged
        .as_file()
        .set_permissions(meta.permissions())
        .map_err(|e| e.to_string())?;
    staged.as_file().sync_all().map_err(|e| e.to_string())?;
    verify(path, expected)?;
    let persisted = staged.persist(path).map_err(|e| e.to_string())?;
    let mut revision = Revision::of(&persisted.metadata().map_err(|e| e.to_string())?);
    revision.hash = Some(windows::hash(&bytes));
    Ok(revision)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    fn read(path: &Path) -> windows::Window {
        windows::read(path, 0, 65536, None).unwrap()
    }
    #[test]
    fn save_round_trip_preserves_encoding_newlines_and_permissions() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("script.unknown");
        for encoding in [
            Encoding::Utf8,
            Encoding::Utf8Bom,
            Encoding::Utf16Le,
            Encoding::Utf16Be,
        ] {
            fs::write(&path, content::encode("old\r\n🦀\r\n", encoding)).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&path, fs::Permissions::from_mode(0o750)).unwrap();
            }
            let doc = read(&path);
            let revision = write(&path, "new\r\n🦀\r\n", encoding, &doc.revision).unwrap();
            assert_eq!(
                fs::read(&path).unwrap(),
                content::encode("new\r\n🦀\r\n", encoding)
            );
            assert_eq!(read(&path).revision, revision);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(
                    fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                    0o750
                );
            }
            assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        }
    }
    #[test]
    fn save_rejects_external_same_size_changes_and_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("text");
        fs::write(&path, "old").unwrap();
        let old = read(&path);
        fs::write(&path, "new").unwrap();
        assert_eq!(
            write(&path, "bad", Encoding::Utf8, &old.revision).unwrap_err(),
            CONFLICT
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        let fresh = read(&path);
        fs::remove_file(&path).unwrap();
        assert!(write(&path, "bad", Encoding::Utf8, &fresh.revision).is_err());
        assert!(!path.exists());
    }
    #[test]
    fn save_requires_full_hash_and_original_encoding() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("text");
        fs::write(&path, "old").unwrap();
        let mut doc = read(&path);
        assert!(write(&path, "new", Encoding::Utf16Le, &doc.revision).is_err());
        doc.revision.hash = Some("incorrect".into());
        assert!(write(&path, "new", Encoding::Utf8, &doc.revision).is_err());
        doc.revision.hash = None;
        assert!(
            write(&path, "new", Encoding::Utf8, &doc.revision)
                .unwrap_err()
                .contains("partial")
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "old");
    }
    #[test]
    #[cfg(unix)]
    fn save_refuses_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("text");
        fs::write(&path, "old").unwrap();
        let doc = read(&path);
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&path, &link).unwrap();
        assert!(write(&link, "new", Encoding::Utf8, &doc.revision).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "old");
    }
    #[test]
    #[cfg(unix)]
    fn save_refuses_read_only_files_without_replacing_them() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("readonly");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
        let document = read(&path);
        assert!(!document.editable && document.complete);
        assert_eq!(
            write(&path, "new", Encoding::Utf8, &document.revision).unwrap_err(),
            "The file is read-only"
        );
        assert_eq!(fs::read_to_string(path).unwrap(), "old");
    }
}
