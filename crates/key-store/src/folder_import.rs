//! Importing a nested folder as collections (`mirrorFolders: true` on `library.import.files` and
//! `library.projectFolders.scan`): every folder becomes a collection under its parent's, and each
//! file goes into its own folder's collection. Collections found by name are reused, so importing
//! the same folder again adds no second tree.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::{Result, Store};

/// The most files one folder import walks.
pub const MAX_FOLDER_FILES: usize = 10_000;
const MAX_DEPTH: usize = 64;

/// Files under a folder, each with the folder names from the root down to it (the root's own
/// name first). Hidden entries and symlinks are skipped, and only files Key can read as sources.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct FolderPlan {
    pub files: Vec<(Vec<String>, PathBuf)>,
    pub truncated: bool,
}

/// Extensions a folder import takes; other files in the folder are left alone.
pub fn importable(path: &Path) -> bool {
    let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    matches!(
        extension.as_str(),
        "pdf" | "html" | "htm" | "epub" | "txt" | "md" | "docx" | "doc" | "odt" | "rtf" | "pptx"
            | "mp4" | "mov" | "m4v" | "webm" | "mkv" | "mp3" | "m4a" | "wav" | "aac" | "flac" | "ogg"
            | "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "tif" | "tiff"
    )
}

fn hidden(name: &str) -> bool {
    name.starts_with('.')
}

/// Walks `root` in name order (so collections and imports come out the same each time).
pub fn plan_folder(root: &Path, max_files: usize) -> Result<FolderPlan> {
    let name = root.file_name().map(|n| n.to_string_lossy().to_string()).filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "Folder".into());
    let mut plan = FolderPlan::default();
    walk(root, vec![name], &mut plan, max_files.clamp(1, MAX_FOLDER_FILES))?;
    Ok(plan)
}

fn walk(dir: &Path, names: Vec<String>, plan: &mut FolderPlan, budget: usize) -> Result<()> {
    let mut entries: Vec<_> = std::fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))?.filter_map(|e| e.ok()).collect();
    entries.sort_by_key(|e| e.file_name());
    let mut dirs = Vec::new();
    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(kind) = entry.file_type() else { continue };
        if hidden(&name) || kind.is_symlink() {
            continue;
        }
        if kind.is_dir() {
            dirs.push((name, entry.path()));
        } else if kind.is_file() && importable(&entry.path()) {
            if plan.files.len() >= budget {
                plan.truncated = true;
                return Ok(());
            }
            plan.files.push((names.clone(), entry.path()));
        }
    }
    for (name, path) in dirs {
        if names.len() >= MAX_DEPTH {
            plan.truncated = true;
            continue;
        }
        let mut below = names.clone();
        below.push(name);
        walk(&path, below, plan, budget)?;
        if plan.truncated && plan.files.len() >= budget {
            return Ok(());
        }
    }
    Ok(())
}

/// Finds or makes collections for folder paths, remembering the ones it has seen.
pub struct CollectionPaths<'a> {
    store: &'a Store,
    parent: Option<String>,
    known: HashMap<Vec<String>, String>,
}

impl<'a> CollectionPaths<'a> {
    /// Collections go under `parent` (the collection the import was aimed at), or at the top.
    pub fn new(store: &'a Store, parent: Option<&str>) -> Self {
        Self { store, parent: parent.map(str::to_string), known: HashMap::new() }
    }

    /// The collection for a folder path, made (with any missing parents) when there is none.
    pub fn ensure(&mut self, names: &[String]) -> Result<String> {
        if let Some(id) = self.known.get(names) {
            return Ok(id.clone());
        }
        let mut parent = self.parent.clone();
        let collections = self.store.collections()?;
        for depth in 1..=names.len() {
            let key = names[..depth].to_vec();
            let id = match self.known.get(&key) {
                Some(id) => id.clone(),
                None => {
                    let name = names[depth - 1].trim();
                    let found = collections
                        .iter()
                        .find(|c| c.parent_id == parent && c.name.trim().eq_ignore_ascii_case(name))
                        .map(|c| c.id.clone());
                    let id = match found {
                        Some(id) => id,
                        None => self.store.create_collection(name, parent.as_deref(), None)?.id,
                    };
                    self.known.insert(key, id.clone());
                    id
                }
            };
            parent = Some(id);
        }
        parent.ok_or_else(|| "A folder import needs a folder name".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_nested_folder_becomes_nested_collections_and_is_reused() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Thesis");
        std::fs::create_dir_all(root.join("Chapter 1/Sources")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join("intro.pdf"), b"%PDF").unwrap();
        std::fs::write(root.join("Chapter 1/a.pdf"), b"%PDF").unwrap();
        std::fs::write(root.join("Chapter 1/Sources/b.epub"), b"x").unwrap();
        std::fs::write(root.join("Chapter 1/notes.xyz"), b"x").unwrap();
        std::fs::write(root.join(".git/c.pdf"), b"x").unwrap();
        let plan = plan_folder(&root, 100).unwrap();
        let names: Vec<_> = plan.files.iter().map(|(n, p)| (n.join("/"), p.file_name().unwrap().to_string_lossy().to_string())).collect();
        assert_eq!(
            names,
            vec![
                ("Thesis".into(), "intro.pdf".into()),
                ("Thesis/Chapter 1".into(), "a.pdf".into()),
                ("Thesis/Chapter 1/Sources".into(), "b.epub".into()),
            ]
        );

        let data = tempfile::tempdir().unwrap();
        let store = Store::open(data.path()).unwrap();
        let top = store.create_collection("Imports", None, None).unwrap();
        let mut paths = CollectionPaths::new(&store, Some(&top.id));
        let deep = paths.ensure(&plan.files[2].0).unwrap();
        let chapter = paths.ensure(&plan.files[1].0).unwrap();
        let all = store.collections().unwrap();
        let by_id = |id: &str| all.iter().find(|c| c.id == id).unwrap().clone();
        assert_eq!(by_id(&deep).name, "Sources");
        assert_eq!(by_id(&deep).parent_id.as_deref(), Some(chapter.as_str()));
        let thesis = by_id(&chapter).parent_id.unwrap();
        assert_eq!(by_id(&thesis).parent_id.as_deref(), Some(top.id.as_str()));

        // A second import of the same folder finds the same collections.
        let again = CollectionPaths::new(&store, Some(&top.id)).ensure(&plan.files[2].0).unwrap();
        assert_eq!(again, deep);
        assert_eq!(store.collections().unwrap().len(), 4);
    }
}
