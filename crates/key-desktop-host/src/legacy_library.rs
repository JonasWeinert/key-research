//! The older PDF library (key-library's `library.sqlite3` and `sources/`) as the workspace
//! library sees it since the native search pipeline (key-semantic-search, key-processing) was
//! retired on 2026-12-02 (plugin-packages.md §29):
//!
//! - **Adoption.** Its documents become key-store sources once per workspace (`adopt_all`), and
//!   any it gains later (a PDF opened by bytes, a project folder's scan) at once (`adopt`): the
//!   managed copy is linked in place, title, year, authors, tags, collections, properties and
//!   the Trash carry over (a removed document goes to the Trash, so the Library page never
//!   lists it), and org.key.search indexes them like any other PDF. An entry whose PDF is not
//!   there (`needs_source`) comes over in the library's own missing-file state: linked to where
//!   its managed copy belongs, `missing`, "The linked file was moved or deleted"; once the PDF is
//!   back there (opened again by bytes), it is read like any other.
//! - **The document list** (`semantic_library_page`, `semantic_library`,
//!   `library_removed_documents`, the `library.document.list` action) keeps its names and its
//!   shape, read from key-store's sources: the documents the search hits name.
//! - **The old index goes** (`retire_when_indexed`) once Search has read every adopted document:
//!   Frankensearch's generations and the passage embeddings, never a PDF, an annotation or a
//!   record (key-library `retire.rs`).
use key_library::{Document, Filter};
use key_store::{Creator, ListQuery, Source, SourceInput, Store};
use serde_json::{Map, Value as Json, json};
use std::collections::{HashMap, HashSet};

/// Where an adopted source came from (`origin`), with the content hash as `origin_key`.
pub const ORIGIN: &str = "legacy-library";
/// The maintenance event that marks the one-time adoption.
const ADOPTED: &str = "legacy-documents-adopted";
/// What the library says of a source whose file is not where it is linked (key-index).
const MISSING: &str = "The linked file was moved or deleted";

/// The older list's status for a key-store index status.
pub fn status(source: &Source) -> &'static str {
    match source.index_status.as_str() {
        "ready" => "indexed",
        "indexing" => "indexing",
        "failed" => "failed",
        "missing" => "needs_source",
        "no_text" => "no_text",
        // Metadata only: nothing to read, as an entry with no text.
        "metadata" => "no_text",
        _ => "queued",
    }
}

/// Whether Search has finished with a source, one way or the other.
fn settled(source: &Source) -> bool {
    !matches!(source.index_status.as_str(), "pending" | "indexing")
}

pub fn creator(name: &str) -> Creator {
    let name = name.trim();
    let (family, given) = match name.split_once(", ") {
        Some((family, given)) => (Some(family.to_string()), Some(given.to_string())),
        None => match name.rsplit_once(' ') {
            Some((given, family)) => (Some(family.to_string()), Some(given.to_string())),
            None => (None, None),
        },
    };
    let literal = family.is_none().then(|| name.to_string());
    Creator { family, given, literal, role: "author".into(), person_id: None }
}

/// The older list's row for a source.
pub fn document(source: &Source) -> Document {
    let hash = source.file_hash().unwrap_or(&source.id).to_string();
    Document {
        document_id: hash.clone(),
        document_hash: hash,
        title: source.title().to_string(),
        page_count: source.fields.get("pageCount").and_then(Json::as_u64).unwrap_or(0) as usize,
        status: status(source).into(),
        completed: source.indexed_chunks.max(0) as usize,
        total: source.index_total.max(0) as usize,
        error: source.index_error.clone(),
        updated_at_ms: source.updated_at,
        added_at_ms: Some(source.added_at),
        has_source: source.file_path().is_some_and(|p| p.is_file()),
        keyword_ready: source.index_status == "ready",
        year: source.fields.get("year").and_then(|y| y.as_i64().or_else(|| y.as_str().and_then(|s| s.get(..4)?.parse().ok()))),
        authors: source.creators.iter().filter(|c| c.role == "author").map(|c| c.display()).collect(),
    }
}

fn collection_ids(store: &Store, names: &[String]) -> Result<Vec<String>, String> {
    let mut known: HashMap<String, String> = store.collections()?.into_iter().map(|c| (c.name.to_lowercase(), c.id)).collect();
    let mut ids = Vec::new();
    for name in names.iter().filter(|n| !n.trim().is_empty()) {
        let id = match known.get(&name.to_lowercase()) {
            Some(id) => id.clone(),
            None => {
                let created = store.create_collection(name, None, Some(&format!("{ORIGIN}:{name}")))?;
                known.insert(name.to_lowercase(), created.id.clone());
                created.id
            }
        };
        ids.push(id);
    }
    Ok(ids)
}

/// Brings one older document into key-store (nothing when it is there already): its source.
pub fn adopt(store: &Store, legacy: &key_library::Library, hash: &str) -> Result<Option<Source>, String> {
    if let Some(existing) = store.source_by_hash(hash)? {
        // Its PDF is back where it belongs (restored by opening it): read it now.
        if existing.origin.as_deref() == Some(ORIGIN) && existing.index_status == "missing" && existing.file_path().is_some_and(|p| p.is_file()) {
            store.set_index_status(&existing.id, "pending", None, 0, 0)?;
            return store.source(&existing.id);
        }
        return Ok(Some(existing));
    }
    let Some(doc) = legacy.documents(&Filter { document_hashes: Some(vec![hash.into()]), ..Default::default() })?.into_iter().next().or(
        legacy.documents(&Filter { removed: true, document_hashes: Some(vec![hash.into()]), ..Default::default() })?.into_iter().next(),
    ) else {
        return Ok(None);
    };
    let removed = legacy.documents(&Filter { removed: true, document_hashes: Some(vec![hash.into()]), ..Default::default() })?.iter().any(|d| d.document_hash == hash);
    let details = legacy.metadata_details(hash).unwrap_or_default();
    // Where its managed copy is (or belongs, when it is missing).
    let path = legacy.root().join("sources").join(format!("{hash}.pdf"));
    let present = path.is_file();
    let mut fields = Map::new();
    fields.insert("title".into(), json!(if doc.title.trim().is_empty() { "Untitled PDF" } else { doc.title.as_str() }));
    fields.insert("itemType".into(), json!("document"));
    fields.insert("fileHash".into(), json!(hash));
    fields.insert("mime".into(), json!("application/pdf"));
    if doc.page_count > 0 {
        fields.insert("pageCount".into(), json!(doc.page_count));
    }
    if let Some(year) = doc.year {
        fields.insert("year".into(), json!(year));
    }
    fields.insert("filePath".into(), json!(path.to_string_lossy()));
    if present {
        fields.insert("fileSize".into(), json!(std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0)));
    }
    let source = store.insert_source(SourceInput {
        kind: "pdf".into(),
        creators: doc.authors.iter().map(|a| creator(a)).collect(),
        tags: details.tags.clone(),
        properties: details.properties.into_iter().collect(),
        collections: collection_ids(store, &details.collections)?,
        origin: Some(ORIGIN.into()),
        origin_key: Some(hash.into()),
        added_at: doc.added_at_ms,
        // Without its PDF there is nothing to read until the person restores it.
        index_status: Some(if present { "pending" } else { "missing" }.into()),
        fields,
    })?;
    if !present {
        store.set_index_status(&source.id, "missing", Some(MISSING), 0, 0)?;
    }
    if removed {
        store.trash(std::slice::from_ref(&source.id), true)?;
    }
    Ok(store.source(&source.id)?)
}

/// Every older document, once per workspace: how many came over.
pub fn adopt_all(store: &Store, legacy: &key_library::Library) -> Result<usize, String> {
    if legacy.maintenance_done(ADOPTED)? {
        return Ok(0);
    }
    let mut adopted = 0;
    for removed in [false, true] {
        for doc in legacy.documents(&Filter { removed, ..Default::default() })? {
            if store.source_by_hash(&doc.document_hash)?.is_none() && adopt(store, legacy, &doc.document_hash)?.is_some() {
                adopted += 1;
            }
        }
    }
    legacy.record_maintenance(ADOPTED, &format!("{adopted} documents"))?;
    Ok(adopted)
}

/// Removes the old search index once every older document has been read by Search (indexed,
/// failed, without text or without its PDF). Answers whether it is gone.
pub fn retire_when_indexed(store: &Store, legacy: &key_library::Library) -> Result<bool, String> {
    if legacy.frankensearch_retired()? {
        return Ok(true);
    }
    for removed in [false, true] {
        for doc in legacy.documents(&Filter { removed, ..Default::default() })? {
            match store.source_by_hash(&doc.document_hash)? {
                Some(source) if settled(&source) => {}
                _ => return Ok(false),
            }
        }
    }
    let retired = legacy.retire_frankensearch()?;
    eprintln!("Key: the older search index was removed ({} generations, {} embeddings, {} bytes)", retired.generations, retired.embeddings, retired.bytes);
    Ok(true)
}

/// The older list's filter, as the renderer and the `library.document.list` action send it.
pub fn filter(args: &Json) -> Result<Filter, String> {
    use crate::ipc::arg;
    let mut filter: Filter = arg::<Option<Filter>>(args, "filter")?.unwrap_or_default();
    if filter.project_id.is_none() {
        filter.project_id = arg(args, "projectId")?;
    }
    filter.removed = arg::<Option<bool>>(args, "removed")?.unwrap_or(filter.removed);
    filter.sort = arg::<Option<String>>(args, "sort")?.or(filter.sort);
    filter.statuses = arg::<Option<Vec<String>>>(args, "statuses")?.or(filter.statuses);
    filter.document_hashes = arg::<Option<Vec<String>>>(args, "documentHashes")?.or(filter.document_hashes);
    Ok(filter)
}

/// The hashes of a project's documents (the older library keeps project membership).
pub fn project_hashes(legacy: &key_library::Library, project: &str) -> Result<HashSet<String>, String> {
    let mut hashes = HashSet::new();
    for removed in [false, true] {
        hashes.extend(legacy.documents(&Filter { removed, project_id: Some(project.into()), ..Default::default() })?.into_iter().map(|d| d.document_hash));
    }
    Ok(hashes)
}

fn matches(source: &Source, filter: &Filter, projects: Option<&HashSet<String>>) -> bool {
    let doc = document(source);
    if (source.trashed_at.is_some()) != filter.removed {
        return false;
    }
    if projects.is_some_and(|p| !p.contains(&doc.document_hash)) {
        return false;
    }
    if filter.document_hashes.as_ref().is_some_and(|h| !h.contains(&doc.document_hash)) {
        return false;
    }
    if filter.statuses.as_ref().is_some_and(|s| !s.iter().any(|s| s == &doc.status)) {
        return false;
    }
    if filter.year_from.is_some_and(|from| doc.year.is_none_or(|y| y < from)) || filter.year_to.is_some_and(|to| doc.year.is_none_or(|y| y > to)) {
        return false;
    }
    if let Some(author) = filter.author.as_deref().map(str::to_lowercase) {
        let names = source.creators.iter().flat_map(|c| [c.display(), c.family.clone().unwrap_or_default()]).map(|n| n.to_lowercase()).collect::<Vec<_>>();
        if !names.iter().any(|n| n == &author) {
            return false;
        }
    }
    if filter.has_annotations.is_some_and(|wanted| (source.annotation_count > 0) != wanted) {
        return false;
    }
    if filter.tag.as_ref().is_some_and(|t| !source.tags.iter().any(|s| s.eq_ignore_ascii_case(t))) {
        return false;
    }
    filter.properties.iter().all(|(name, value)| source.properties.get(name) == Some(value))
}

/// Sources the filter names, before paging. PDFs only, unless hashes name other sources.
pub fn sources(store: &Store, legacy: &key_library::Library, filter: &Filter) -> Result<Vec<Source>, String> {
    let projects = filter.project_id.as_deref().map(|p| project_hashes(legacy, p)).transpose()?;
    let collection = match filter.collection.as_deref() {
        Some(name) => match store.collections()?.into_iter().find(|c| c.name.eq_ignore_ascii_case(name)) {
            Some(c) => Some(c.id),
            None => return Ok(Vec::new()),
        },
        None => None,
    };
    let query = ListQuery {
        kind: filter.document_hashes.is_none().then(|| "pdf".to_string()),
        scope: Some(if filter.removed { "trashed" } else { "all" }.into()),
        collection_id: collection,
        text: filter.metadata_text.clone().filter(|t| !t.trim().is_empty()),
        sort: Some("updated".into()),
        descending: true,
        limit: Some(1_000_000),
        ..Default::default()
    };
    let mut items: Vec<Source> = store.list_sources(&query)?.items.into_iter().filter(|s| s.file_hash().is_some() && matches(s, filter, projects.as_ref())).collect();
    match filter.sort.as_deref() {
        Some("title") => items.sort_by(|a, b| a.title().to_lowercase().cmp(&b.title().to_lowercase())),
        Some("added") => items.sort_by(|a, b| b.added_at.cmp(&a.added_at)),
        Some("year") => items.sort_by(|a, b| document(b).year.cmp(&document(a).year)),
        _ => {}
    }
    Ok(items)
}

/// `semantic_library_page`: a page of the list, its total and the status counts.
pub fn page(store: &Store, legacy: &key_library::Library, args: &Json) -> Result<Json, String> {
    use crate::ipc::arg;
    let filter = filter(args)?;
    let limit = arg::<Option<usize>>(args, "limit")?.unwrap_or(100).clamp(1, 500);
    let offset = arg::<Option<usize>>(args, "offset")?.unwrap_or(0);
    let items = sources(store, legacy, &filter)?;
    let total = items.len();
    let documents: Vec<Document> = items.iter().skip(offset).take(limit).map(document).collect();
    let next_offset = offset.saturating_add(documents.len());
    // The counts are the whole list's (the project's, if one is chosen), not the filter's.
    let counted = Filter { project_id: filter.project_id.clone(), ..Default::default() };
    let all = sources(store, legacy, &counted)?;
    let removed = sources(store, legacy, &Filter { removed: true, ..counted })?.len();
    let count = |statuses: &[&str]| all.iter().filter(|s| statuses.contains(&status(s))).count();
    Ok(json!({
        "documents": documents,
        "total": total,
        "counts": {
            "all": all.len(),
            "removed": removed,
            "searchable": count(&["indexed"]),
            "processing": count(&["queued", "processing", "indexing"]),
            "attention": count(&["failed", "paused", "needs_source", "no_text"]),
        },
        "nextOffset": (next_offset < total).then_some(next_offset),
    }))
}

/// `semantic_library` and `library_removed_documents`: the whole list.
pub fn list(store: &Store, legacy: &key_library::Library, filter: &Filter) -> Result<Vec<Document>, String> {
    Ok(sources(store, legacy, filter)?.iter().map(document).collect())
}

/// The key-store source an older command names by hash, adopting it first if it is not there.
pub fn source(store: &Store, legacy: &key_library::Library, hash: &str) -> Result<Source, String> {
    adopt(store, legacy, hash)?.ok_or_else(|| "Document not found".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_documents_come_over_once_and_list_in_the_older_shape() {
        let tmp = tempfile::tempdir().unwrap();
        let legacy = key_library::Library::open(tmp.path()).unwrap();
        let store = Store::open(tmp.path()).unwrap();
        let kept = legacy.store_source(b"%PDF-1.4 kept", "Kept paper", 3).unwrap();
        legacy.update_metadata(&kept, "Kept paper", Some(2019), &["Natarajan, Sundaram".into(), "Astha Jain".into()]).unwrap();
        legacy.set_labels(&kept, &["retina".into()], &["Screening".into()]).unwrap();
        let gone = legacy.store_source(b"%PDF-1.4 gone", "Removed paper", 1).unwrap();
        legacy.set_removed(&gone, true).unwrap();
        let lost = "b".repeat(64);
        legacy.register(&lost, "Never restored", 2).unwrap();
        legacy.progress(&lost, "needs_source", 0, 0, None).unwrap();
        assert_eq!(adopt_all(&store, &legacy).unwrap(), 3);
        assert_eq!(adopt_all(&store, &legacy).unwrap(), 0, "once per workspace");
        let source = store.source_by_hash(&kept).unwrap().unwrap();
        assert_eq!((source.origin.as_deref(), source.title(), source.index_status.as_str()), (Some(ORIGIN), "Kept paper", "pending"));
        assert_eq!(source.file_path().unwrap(), legacy.source_path(&kept).unwrap(), "linked in place, not copied");
        assert_eq!(source.creators[0].family.as_deref(), Some("Natarajan"));
        assert_eq!(source.tags, vec!["retina".to_string()]);
        assert_eq!(source.collections.len(), 1);
        assert!(store.source_by_hash(&gone).unwrap().unwrap().trashed_at.is_some());
        assert_eq!(store.source_by_hash(&lost).unwrap().unwrap().index_status, "missing");

        let page = page(&store, &legacy, &json!({})).unwrap();
        assert_eq!(page["total"], 2);
        assert_eq!(page["counts"], json!({"all": 2, "removed": 1, "searchable": 0, "processing": 1, "attention": 1}));
        let doc = &page["documents"].as_array().unwrap().iter().find(|d| d["documentHash"] == kept.as_str()).unwrap();
        assert_eq!((doc["status"].as_str(), doc["year"].as_i64(), doc["hasSource"].as_bool()), (Some("queued"), Some(2019), Some(true)));
        let by_author = list(&store, &legacy, &Filter { author: Some("natarajan".into()), ..Default::default() }).unwrap();
        assert_eq!(by_author.len(), 1);
        let by_collection = list(&store, &legacy, &Filter { collection: Some("screening".into()), ..Default::default() }).unwrap();
        assert_eq!(by_collection.len(), 1);
        let removed = list(&store, &legacy, &Filter { removed: true, ..Default::default() }).unwrap();
        assert_eq!(removed[0].document_hash, gone);
        let attention = list(&store, &legacy, &Filter { statuses: Some(vec!["needs_source".into()]), ..Default::default() }).unwrap();
        assert_eq!(attention[0].document_hash, lost);
    }

    #[test]
    fn removed_documents_stay_off_the_library_page_and_missing_pdfs_show_as_missing_files() {
        let tmp = tempfile::tempdir().unwrap();
        let legacy = key_library::Library::open(tmp.path()).unwrap();
        let store = Store::open(tmp.path()).unwrap();
        let kept = legacy.store_source(b"%PDF-1.4 kept", "Kept paper", 3).unwrap();
        let gone = legacy.store_source(b"%PDF-1.4 gone", "Removed paper", 1).unwrap();
        legacy.set_removed(&gone, true).unwrap();
        let lost = "c".repeat(64);
        legacy.register(&lost, "Never restored", 2).unwrap();
        legacy.progress(&lost, "needs_source", 0, 0, None).unwrap();
        adopt_all(&store, &legacy).unwrap();

        // The Library page (key-store's list, as the library and its home read it).
        let library = store.list_sources(&ListQuery::default()).unwrap();
        let hashes: Vec<&str> = library.items.iter().filter_map(|s| s.file_hash()).collect();
        assert!(hashes.contains(&kept.as_str()) && hashes.contains(&lost.as_str()));
        assert!(!hashes.contains(&gone.as_str()), "a removed document is in the Trash, not on the page");
        let trash = store.list_sources(&ListQuery { scope: Some("trashed".into()), ..Default::default() }).unwrap();
        assert_eq!(trash.items.iter().filter_map(|s| s.file_hash()).collect::<Vec<_>>(), [gone.as_str()]);
        assert_eq!((library.counts.trashed, library.counts.attention), (1, 1));

        // A missing PDF is the library's missing file: linked where it belongs, not there.
        let missing = store.source_by_hash(&lost).unwrap().unwrap();
        assert_eq!((missing.index_status.as_str(), missing.index_error.as_deref()), ("missing", Some(MISSING)));
        let path = missing.file_path().unwrap();
        assert_eq!(path, legacy.root().join("sources").join(format!("{lost}.pdf")));
        assert!(!path.exists());
        assert_eq!(document(&missing).status, "needs_source");
        assert!(!document(&missing).has_source);

        // Removing one later sends it to the Trash too; restoring it brings it back.
        let source = store.source_by_hash(&kept).unwrap().unwrap();
        store.trash(std::slice::from_ref(&source.id), true).unwrap();
        assert!(store.list_sources(&ListQuery::default()).unwrap().items.iter().all(|s| s.id != source.id));
        store.trash(std::slice::from_ref(&source.id), false).unwrap();
        assert!(store.list_sources(&ListQuery::default()).unwrap().items.iter().any(|s| s.id == source.id));

        // Its PDF back in place (opened again by bytes), it is read like any other.
        std::fs::write(&path, b"%PDF-1.4 restored").unwrap();
        assert_eq!(adopt(&store, &legacy, &lost).unwrap().unwrap().index_status, "pending");
    }

    #[test]
    fn the_old_index_goes_only_after_search_read_every_document() {
        let tmp = tempfile::tempdir().unwrap();
        let legacy = key_library::Library::open(tmp.path()).unwrap();
        let store = Store::open(tmp.path()).unwrap();
        let hash = legacy.store_source(b"%PDF-1.4 indexed", "Paper", 1).unwrap();
        let generation = tmp.path().join("frankensearch").join(format!("{hash}-lexical-1-1"));
        std::fs::create_dir_all(&generation).unwrap();
        legacy.publish_index(&hash, "lexical", "v6", &generation).unwrap();
        assert!(!retire_when_indexed(&store, &legacy).unwrap(), "not adopted yet");
        adopt_all(&store, &legacy).unwrap();
        assert!(!retire_when_indexed(&store, &legacy).unwrap(), "Search has not read it");
        let id = store.source_by_hash(&hash).unwrap().unwrap().id;
        store.set_index_status(&id, "ready", None, 4, 4).unwrap();
        assert!(retire_when_indexed(&store, &legacy).unwrap());
        assert!(!tmp.path().join("frankensearch").exists());
        assert!(legacy.source_path(&hash).unwrap().exists(), "the PDF stays");
        assert!(retire_when_indexed(&store, &legacy).unwrap(), "and stays retired");
    }
}
