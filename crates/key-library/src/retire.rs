//! What the library keeps from the retired native search pipeline (key-semantic-search, removed
//! 2026-12-02): the older manifests' entries it adopts at start, and the one-time removal of
//! that pipeline's own index (Frankensearch's lexical and vector generations under
//! `frankensearch/`, their registry rows and the passage embeddings) once org.key.search has
//! indexed the workspace. Sources, annotations, metadata, passages and blocks are kept: only the
//! index goes.
use crate::{Library, Result, err, now_ms, valid_hash};
use rusqlite::params;
use std::fs;
use std::path::Path;

/// The maintenance event that marks the old index as removed.
pub const RETIRED: &str = "frankensearch-retired";

/// What the removal took away.
#[derive(Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Retired {
    pub generations: usize,
    pub embeddings: usize,
    pub directories: usize,
    pub bytes: u64,
}

fn size(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else { return 0 };
    if meta.is_dir() {
        fs::read_dir(path).map(|entries| entries.flatten().map(|e| size(&e.path())).sum()).unwrap_or(0)
    } else {
        meta.len()
    }
}

impl Library {
    /// Entries of the oldest libraries' manifests (`library.json`, `semantic-library.json`)
    /// that the database does not know yet become documents waiting for their PDF
    /// ("needs_source"); the manifests stay as they are.
    pub fn adopt_legacy_manifests(&self) -> Result<()> {
        let mut known = self.documents(&crate::Filter::default())?.into_iter().map(|d| d.document_hash).collect::<std::collections::HashSet<_>>();
        known.extend(self.documents(&crate::Filter { removed: true, ..Default::default() })?.into_iter().map(|d| d.document_hash));
        for name in ["library.json", "semantic-library.json"] {
            let path = self.root.join(name);
            if !path.exists() {
                continue;
            }
            let manifest: serde_json::Value = match fs::read(&path).map_err(err).and_then(|bytes| serde_json::from_slice(&bytes).map_err(err)) {
                Ok(manifest) => manifest,
                Err(error) => {
                    self.record_maintenance("legacy-manifest-error", &format!("{}: {error}", path.display()))?;
                    continue;
                }
            };
            let Some(documents) = manifest.get("documents").and_then(|v| v.as_array()) else {
                self.record_maintenance("legacy-manifest-error", &format!("{}: missing documents array", path.display()))?;
                continue;
            };
            for (index, document) in documents.iter().enumerate() {
                let Some(hash) = document.get("documentHash").and_then(|v| v.as_str()).filter(|hash| valid_hash(hash).is_ok()) else {
                    self.record_maintenance("legacy-manifest-error", &format!("{}: entry {index} has an invalid content hash", path.display()))?;
                    continue;
                };
                if known.contains(hash) || self.is_purged(hash)? {
                    continue;
                }
                let title = document.get("title").and_then(|v| v.as_str()).unwrap_or("Untitled PDF");
                let pages = document.get("pageCount").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                self.register(hash, title, pages)?;
                self.put(hash, "legacy-library", "v1", name, document)?;
                self.progress(hash, "needs_source", 0, 0, Some("Open the original PDF to restore this library entry".into()))?;
                known.insert(hash.to_owned());
            }
        }
        Ok(())
    }

    /// Whether a one-time step (a maintenance event of `kind`) ran in this library.
    pub fn maintenance_done(&self, kind: &str) -> Result<bool> {
        self.connection()?.query_row("SELECT EXISTS(SELECT 1 FROM maintenance_events WHERE kind=?1)", [kind], |r| r.get(0)).map_err(err)
    }

    /// Whether the old index is gone (removed, or never built here).
    pub fn frankensearch_retired(&self) -> Result<bool> {
        let conn = self.connection()?;
        let marked: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM maintenance_events WHERE kind=?1)", [RETIRED], |r| r.get(0)).map_err(err)?;
        if marked {
            return Ok(true);
        }
        let rows: i64 = conn.query_row("SELECT (SELECT count(*) FROM index_generations)+(SELECT count(*) FROM index_publications)", [], |r| r.get(0)).map_err(err)?;
        Ok(rows == 0 && !self.root.join("frankensearch").exists() && !self.has_embeddings()?)
    }

    fn has_embeddings(&self) -> Result<bool> {
        self.connection()?
            .query_row("SELECT EXISTS(SELECT 1 FROM artifact_data a JOIN artifact_namespaces n ON n.id=a.namespace_id WHERE n.kind='embedding')", [], |r| r.get(0))
            .map_err(err)
    }

    /// Removes the old pipeline's index: its registry rows and embeddings first (in one
    /// transaction), then `frankensearch/` itself, only that directory, never a link out of
    /// it. Holds the generation lock, so a reader still open in another process keeps it for
    /// later. Marks the library so it runs once.
    pub fn retire_frankensearch(&self) -> Result<Retired> {
        let guard = self.generation_lock_file()?;
        match guard.try_lock() {
            Ok(()) => {}
            Err(fs::TryLockError::WouldBlock) => return Err("The old search index is still open".into()),
            Err(fs::TryLockError::Error(error)) => return Err(err(error)),
        }
        let mut retired = Retired::default();
        let mut conn = self.connection()?;
        let tx = conn.transaction().map_err(err)?;
        retired.generations = tx.execute("DELETE FROM index_generations", []).map_err(err)?;
        tx.execute("DELETE FROM index_publications", []).map_err(err)?;
        retired.embeddings = tx.execute("DELETE FROM artifact_data WHERE namespace_id IN (SELECT id FROM artifact_namespaces WHERE kind='embedding')", []).map_err(err)?;
        tx.execute("DELETE FROM artifact_namespaces WHERE kind='embedding'", []).map_err(err)?;
        tx.execute("UPDATE documents SET keyword_ready=0", []).map_err(err)?;
        tx.commit().map_err(err)?;
        let index = self.root.join("frankensearch");
        if let Ok(meta) = fs::symlink_metadata(&index) {
            // A link where the index was is removed as a link; what it points to is not ours.
            if meta.file_type().is_symlink() {
                fs::remove_file(&index).map_err(err)?;
            } else if meta.is_dir() {
                for entry in fs::read_dir(&index).map_err(err)? {
                    let entry = entry.map_err(err)?;
                    let path = entry.path();
                    let kind = entry.file_type().map_err(err)?;
                    retired.bytes += size(&path);
                    if kind.is_dir() && !kind.is_symlink() {
                        fs::remove_dir_all(&path).map_err(err)?;
                        retired.directories += 1;
                    } else {
                        fs::remove_file(&path).map_err(err)?;
                    }
                }
                fs::remove_dir(&index).map_err(err)?;
            }
        }
        conn.execute(
            "INSERT INTO maintenance_events(kind,detail,created_at) VALUES(?1,?2,?3)",
            params![RETIRED, serde_json::to_string(&retired).map_err(err)?, now_ms()],
        )
        .map_err(err)?;
        drop(guard);
        Ok(retired)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retiring_removes_the_index_only_and_runs_once() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::open(tmp.path()).unwrap();
        let hash = lib.store_source(b"%PDF retire", "Kept", 1).unwrap();
        lib.save_annotations(&hash, &[serde_json::json!({"id":"a1","documentId":hash,"kind":"highlight"})]).unwrap();
        let generation = lib.root().join("frankensearch").join(format!("{hash}-lexical-1-1"));
        fs::create_dir_all(&generation).unwrap();
        fs::write(generation.join("segment"), vec![0u8; 4096]).unwrap();
        lib.publish_index(&hash, "lexical", "v6", &generation).unwrap();
        lib.put(&hash, "embedding", "model", "0", &vec![0.5f32; 8]).unwrap();
        // Something outside the index that a link inside points to is left alone.
        let outside = tmp.path().join("outside.txt");
        fs::write(&outside, "not ours").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, lib.root().join("frankensearch").join("link")).unwrap();
        assert!(!lib.frankensearch_retired().unwrap());
        let retired = lib.retire_frankensearch().unwrap();
        assert_eq!((retired.generations, retired.embeddings, retired.directories), (1, 1, 1));
        assert!(retired.bytes >= 4096);
        assert!(!lib.root().join("frankensearch").exists());
        assert_eq!(fs::read_to_string(&outside).unwrap(), "not ours");
        assert!(lib.frankensearch_retired().unwrap());
        // The PDF, its record and its annotations stay.
        assert!(lib.source_path(&hash).unwrap().exists());
        assert_eq!(lib.documents(&Default::default()).unwrap().len(), 1);
        assert_eq!(lib.annotations(&hash).unwrap().len(), 1);
        assert!(lib.index_path(&hash, "lexical", "v6").unwrap().is_none());
    }

    #[test]
    fn older_manifests_become_documents_waiting_for_their_pdf() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::open(tmp.path()).unwrap();
        let hash = "a".repeat(64);
        fs::write(lib.root().join("library.json"), serde_json::json!({"documents":[{"documentHash":hash,"title":"Old paper","pageCount":3},{"documentHash":"bad"}]}).to_string()).unwrap();
        lib.adopt_legacy_manifests().unwrap();
        lib.adopt_legacy_manifests().unwrap();
        let documents = lib.documents(&Default::default()).unwrap();
        assert_eq!(documents.len(), 1);
        assert_eq!((documents[0].title.as_str(), documents[0].status.as_str()), ("Old paper", "needs_source"));
    }
}
