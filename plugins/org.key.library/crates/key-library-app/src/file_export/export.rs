// Which sources an export takes, and writing a file whole (the same helpers key-biblio's
// bibliography export has, kept here so the files area needs no citations crate).
use key_store::{ListQuery, Source, Store};
use serde::{Deserialize, Serialize};

/// What to export.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Scope {
    pub ids: Option<Vec<String>>,
    pub collection_id: Option<String>,
}

/// The sources of a scope (trashed ones left out).
pub fn sources(store: &Store, scope: &Scope) -> Result<Vec<Source>, String> {
    if let Some(ids) = &scope.ids {
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(source) = store.source(id)? {
                out.push(source);
            }
        }
        return Ok(out);
    }
    let mut out = Vec::new();
    let mut offset = 0;
    loop {
        let page = store.list_sources(&ListQuery { collection_id: scope.collection_id.clone(), offset, limit: Some(2000), sort: Some("added".into()), ..Default::default() })?;
        out.extend(page.items);
        match page.next_offset {
            Some(next) => offset = next,
            None => break,
        }
    }
    Ok(out)
}

/// Writes a file whole: a temporary file beside it, then a rename.
pub fn write_atomic(path: &std::path::Path, text: &str) -> Result<(), String> {
    use std::io::Write;
    let folder = path.parent().ok_or("The file has no folder")?;
    if !folder.is_dir() {
        return Err(format!("The folder {} does not exist", folder.display()));
    }
    let name = path.file_name().ok_or("No file name")?.to_string_lossy().to_string();
    let temporary = folder.join(format!(".{name}.key-{}.tmp", std::process::id()));
    let result = (|| {
        let mut file = std::fs::File::create(&temporary)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        std::fs::rename(&temporary, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    result.map_err(|e| e.to_string())
}
