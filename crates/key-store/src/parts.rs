//! A book's parts (roadmap L7): an edited volume (or any book) broken into chapter references.
//!
//! Each chapter is a source of its own, `itemType` `chapter`, paired with the book as `part`
//! (`source_pairs`, journaled through `Recorder::pair`) and carrying `properties.partOf`
//! `{parent, order, pages?, pdfPages?}`: where it sits in the book, its printed pages and the
//! pages of the book's PDF it covers. A chapter has no file of its own: it reads the book's file
//! at its `pdfPages` ([`Store::part_file`]). It takes the book's title as its container and
//! the book's publisher, place, date, edition, series, ISBN and language, the book's editors as
//! its editors and, when it names none, the book's authors as its authors. Duplicate checks
//! leave a book and its parts, and parts of one book, apart (`duplicates.rs`).
//!
//! Splitting is one journaled operation: undo moves the new chapters to the trash and unpairs
//! them. A chapter the book already has (same title) is not added again.
use crate::journal::Operation;
use crate::{Creator, Result, SourceInput, Store, e, now_ms, refresh_fts, sync_graph};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};

/// The pair kind that ties a part to its book.
pub const PART: &str = "part";

/// A chapter to add: from the book's PDF contents, Crossref or the person.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Chapter {
    pub title: String,
    pub creators: Vec<Creator>,
    /// Printed pages ("101-124").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pages: Option<String>,
    /// The book PDF's pages it covers, 1-based and inclusive.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pdf_pages: Option<[u32; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub doi: Option<String>,
}

/// A chapter's place in its book.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PartOf {
    pub parent: String,
    pub order: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pages: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pdf_pages: Option<[u32; 2]>,
}

/// What splitting added.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Split {
    pub ids: Vec<String>,
    /// Chapters the book already had, by title.
    pub skipped: Vec<String>,
    #[serde(flatten)]
    pub operation: Operation,
}

/// Fields a chapter takes from its book.
const FROM_BOOK: &[&str] = &["publisher", "place", "date", "year", "edition", "series", "isbn", "language"];

fn same_title(a: &str, b: &str) -> bool {
    let fold = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect::<String>();
    fold(a) == fold(b)
}

/// The new chapter's source row.
fn chapter_input(book: &crate::Source, chapter: &Chapter, order: u32) -> SourceInput {
    let mut input = SourceInput { kind: "reference".into(), collections: book.collections.clone(), ..Default::default() };
    input.fields.insert("itemType".into(), json!("chapter"));
    input.fields.insert("title".into(), json!(chapter.title.trim()));
    if let Some(title) = book.field("title") {
        input.fields.insert("containerTitle".into(), json!(title));
    }
    for key in FROM_BOOK {
        if let Some(value) = book.fields.get(*key).filter(|v| !v.is_null() && v.as_str() != Some("")) {
            input.fields.insert((*key).into(), value.clone());
        }
    }
    if let Some(pages) = chapter.pages.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        input.fields.insert("pages".into(), json!(pages));
    }
    if let Some(doi) = chapter.doi.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        input.fields.insert("doi".into(), json!(doi));
    }
    let authors: Vec<Creator> = chapter.creators.iter().filter(|c| c.role == "author").cloned().collect();
    let book_authors = book.creators.iter().filter(|c| c.role == "author").cloned();
    let editors = book.creators.iter().filter(|c| c.role == "editor").cloned();
    input.creators = if authors.is_empty() { book_authors.collect() } else { authors };
    input.creators.extend(editors.map(|c| Creator { person_id: None, ..c }));
    for c in &mut input.creators {
        c.person_id = None;
    }
    let part = PartOf { parent: book.id.clone(), order, pages: chapter.pages.clone().filter(|p| !p.trim().is_empty()), pdf_pages: chapter.pdf_pages };
    input.properties.insert("partOf".into(), serde_json::to_value(part).unwrap_or_default());
    input
}

/// The parts of a book, in order: (id, part).
pub(crate) fn parts(db: &Connection, book: &str) -> Result<Vec<(String, PartOf)>> {
    let mut statement = db
        .prepare(
            "SELECT s.id, json_extract(s.properties, '$.partOf') FROM source_pairs p
             JOIN sources s ON s.id = CASE WHEN p.a = ?1 THEN p.b ELSE p.a END
             WHERE p.kind = 'part' AND (p.a = ?1 OR p.b = ?1) AND s.trashed_at IS NULL",
        )
        .map_err(e)?;
    let rows = statement.query_map([book], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))).map_err(e)?;
    let mut out = Vec::new();
    for row in rows {
        let (id, part) = row.map_err(e)?;
        if let Some(part) = part.and_then(|p| serde_json::from_str::<PartOf>(&p).ok()).filter(|p| p.parent == book) {
            out.push((id, part));
        }
    }
    out.sort_by_key(|(_, p)| p.order);
    Ok(out)
}

/// Every part's book: child → parent (duplicate checks read it).
pub(crate) fn part_parents(db: &Connection) -> Result<std::collections::HashMap<String, String>> {
    let mut statement = db
        .prepare("SELECT s.id, json_extract(s.properties, '$.partOf.parent') FROM source_pairs p JOIN sources s ON s.id IN (p.a, p.b) WHERE p.kind = 'part' AND json_extract(s.properties, '$.partOf.parent') IN (p.a, p.b) AND s.id != json_extract(s.properties, '$.partOf.parent')")
        .map_err(e)?;
    let rows = statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(e)?;
    rows.collect::<std::result::Result<_, _>>().map_err(e)
}

/// Whether two sources are a book and its part, or two parts of one book.
pub(crate) fn related(parents: &std::collections::HashMap<String, String>, a: &str, b: &str) -> bool {
    let (pa, pb) = (parents.get(a), parents.get(b));
    pa.is_some_and(|p| p == b) || pb.is_some_and(|p| p == a) || pa.is_some_and(|p| Some(p) == pb)
}

impl Store {
    /// Adds a book's chapters as sources of their own, paired with it as parts (one undo).
    pub fn split_source(&self, book_id: &str, chapters: &[Chapter]) -> Result<Split> {
        let book = self.source(book_id)?.ok_or("Source not found")?;
        if chapters.iter().all(|c| c.title.trim().is_empty()) {
            return Err("Name at least one chapter".into());
        }
        let label = format!("Split “{}” into chapters", book.field("title").unwrap_or("Untitled"));
        let ids = [book.id.clone()];
        let ((added, skipped), entry) = self.journaled("split", &label, &ids, |db, recorder| {
            let existing = parts(db, &book.id)?;
            let mut order = existing.iter().map(|(_, p)| p.order).max().unwrap_or(0);
            let titles: Vec<String> = {
                let mut statement = db.prepare("SELECT coalesce(title, '') FROM sources WHERE id = ?1").map_err(e)?;
                existing.iter().map(|(id, _)| statement.query_row([id], |r| r.get::<_, String>(0)).map_err(e)).collect::<Result<_>>()?
            };
            let (mut added, mut skipped) = (Vec::new(), Vec::new());
            let now = now_ms();
            for chapter in chapters.iter().filter(|c| !c.title.trim().is_empty()) {
                if titles.iter().chain(added.iter().map(|(_, t)| t)).any(|t| same_title(t, &chapter.title)) {
                    skipped.push(chapter.title.trim().to_string());
                    continue;
                }
                order += 1;
                let input = chapter_input(&book, chapter, order);
                let id = crate::new_id();
                crate::insert_source_row(db, &id, &input, now)?;
                for collection in &input.collections {
                    db.execute("INSERT OR IGNORE INTO source_collections(source_id, collection_id) VALUES (?1, ?2)", params![id, collection]).map_err(e)?;
                }
                sync_graph(db, &id, None)?;
                refresh_fts(db, &id)?;
                recorder.created(&id);
                recorder.pair(db, &book.id, &id, PART, true)?;
                added.push((id, chapter.title.trim().to_string()));
            }
            Ok((added, skipped))
        })?;
        let ids: Vec<String> = added.into_iter().map(|(id, _)| id).collect();
        Ok(Split { operation: Operation { affected: ids.len(), entry }, ids, skipped })
    }

    /// A book's chapters, in order.
    pub fn parts_of(&self, book_id: &str) -> Result<Vec<(String, PartOf)>> {
        parts(&*self.read()?, book_id)
    }

    /// The file a chapter reads and the pages of it: its book's file at its `pdfPages`.
    pub fn part_file(&self, id: &str) -> Result<Option<(String, Option<[u32; 2]>)>> {
        let Some(source) = self.source(id)? else { return Ok(None) };
        let Some(part) = source.properties.get("partOf").and_then(|p| serde_json::from_value::<PartOf>(p.clone()).ok()) else { return Ok(None) };
        let Some(book) = self.source(&part.parent)? else { return Ok(None) };
        Ok(book.field("filePath").map(|path| (path.to_string(), part.pdf_pages)))
    }
}

/// The chapters a PDF's contents list: the shallowest level with two entries or more, front and
/// back matter left out, each running to the page before the next.
pub fn chapters_from_contents(toc: &[(String, usize, u16)], pages: usize) -> Vec<Chapter> {
    const MATTER: &[&str] = &["cover", "title page", "half title", "copyright", "contents", "table of contents", "index", "subject index", "author index", "dedication", "list of figures", "list of tables", "list of contributors", "contributors", "about the editors", "about the authors"];
    let Some(depth) = (0..=3u16).find(|d| toc.iter().filter(|(_, _, depth)| depth == d).count() >= 2) else { return Vec::new() };
    let level: Vec<&(String, usize, u16)> = toc.iter().filter(|(_, _, d)| *d == depth).collect();
    let mut out = Vec::new();
    for (i, (title, page, _)) in level.iter().enumerate() {
        let title = title.trim();
        let lower = title.to_lowercase();
        if title.is_empty() || MATTER.contains(&lower.as_str()) {
            continue;
        }
        let start = *page as u32 + 1;
        // The page before the next entry's (its 0-based index is that page's 1-based number).
        let end = level.get(i + 1).map_or(pages as u32, |(_, next, _)| *next as u32).max(start);
        out.push(Chapter { title: title.to_string(), pdf_pages: Some([start, end]), ..Default::default() });
    }
    out
}

/// The chapters Crossref lists for a book (`book-chapter` works with its ISBN), in page order.
pub fn chapters_from_crossref(items: &[Json]) -> Vec<Chapter> {
    let mut out: Vec<(u32, Chapter)> = items
        .iter()
        .filter_map(|item| {
            let title = item["title"][0].as_str()?.trim().to_string();
            let creators = item["author"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|a| Creator { family: a["family"].as_str().map(Into::into), given: a["given"].as_str().map(Into::into), literal: a["name"].as_str().map(Into::into), role: "author".into(), person_id: None })
                .collect();
            let pages = item["page"].as_str().map(str::to_string);
            let first = pages.as_deref().and_then(|p| p.split(['-', '–']).next()).and_then(|p| p.trim().parse().ok()).unwrap_or(u32::MAX);
            Some((first, Chapter { title, creators, pages, pdf_pages: None, doi: item["DOI"].as_str().map(str::to_string) }))
        })
        .collect();
    out.sort_by_key(|(first, _)| *first);
    out.into_iter().map(|(_, c)| c).collect()
}

/// `partOf` for JSON callers.
pub fn part_json(part: &PartOf) -> Json {
    serde_json::to_value(part).unwrap_or(Json::Object(Map::new()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(store: &Store) -> String {
        let input: SourceInput = serde_json::from_value(json!({
            "kind": "pdf", "itemType": "edited-volume", "title": "Handbook of Methods", "publisher": "Press", "year": 2020, "isbn": "9780000000001", "filePath": "/tmp/handbook.pdf",
            "creators": [{"family": "Editor", "given": "Ed", "role": "editor"}],
        }))
        .unwrap();
        store.insert_source(input).unwrap().id
    }

    #[test]
    fn splitting_adds_chapters_as_parts_in_one_undo_and_duplicates_leave_them_apart() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let id = book(&store);
        let chapters = vec![
            Chapter { title: "Sampling".into(), creators: vec![Creator { family: Some("Ane".into()), role: "author".into(), ..Default::default() }], pages: Some("1-20".into()), pdf_pages: Some([11, 30]), doi: None },
            Chapter { title: "Measurement".into(), pages: Some("21-40".into()), ..Default::default() },
        ];
        let split = store.split_source(&id, &chapters).unwrap();
        assert_eq!(split.ids.len(), 2);
        let first = store.source(&split.ids[0]).unwrap().unwrap();
        assert_eq!((first.field("itemType"), first.field("containerTitle"), first.field("isbn"), first.field("pages")), (Some("chapter"), Some("Handbook of Methods"), Some("9780000000001"), Some("1-20")));
        assert_eq!(first.creators.iter().map(|c| c.role.as_str()).collect::<Vec<_>>(), ["author", "editor"]);
        assert_eq!(first.properties["partOf"], json!({"parent": id, "order": 1, "pages": "1-20", "pdfPages": [11, 30]}));
        // Without authors of its own, a chapter of an edited volume names only the editors.
        let second = store.source(&split.ids[1]).unwrap().unwrap();
        assert_eq!(second.creators.iter().map(|c| c.role.as_str()).collect::<Vec<_>>(), ["editor"]);
        assert_eq!(store.part_file(&split.ids[0]).unwrap(), Some(("/tmp/handbook.pdf".into(), Some([11, 30]))));
        assert_eq!(store.parts_of(&id).unwrap().iter().map(|(_, p)| p.order).collect::<Vec<_>>(), [1, 2]);
        // Again: nothing new.
        let again = store.split_source(&id, &chapters[..1]).unwrap();
        assert_eq!((again.ids.len(), again.skipped.clone()), (0, vec!["Sampling".to_string()]));
        // The book and its chapters, and the chapters among themselves, are not duplicates.
        let report = store.duplicate_groups(false).unwrap();
        assert!(report.groups.iter().all(|g| !g.ids.iter().any(|i| *i == id || split.ids.contains(i))), "{:?}", report.groups);
        // One undo takes the chapters away.
        store.undo().unwrap();
        assert!(store.parts_of(&id).unwrap().is_empty());
    }

    #[test]
    fn contents_and_crossref_give_chapters() {
        let toc = vec![("Contents".to_string(), 4, 0), ("Introduction".to_string(), 8, 0), ("1.1 Aims".to_string(), 9, 1), ("Methods".to_string(), 20, 0), ("Index".to_string(), 40, 0)];
        let chapters = chapters_from_contents(&toc, 45);
        assert_eq!(chapters.iter().map(|c| (c.title.as_str(), c.pdf_pages)).collect::<Vec<_>>(), [("Introduction", Some([9, 20])), ("Methods", Some([21, 40]))]);
        let items = vec![
            json!({"title": ["Second"], "page": "30-50", "DOI": "10.1/b"}),
            json!({"title": ["First"], "page": "1-29", "author": [{"family": "Doe", "given": "J"}]}),
        ];
        let found = chapters_from_crossref(&items);
        assert_eq!(found.iter().map(|c| c.title.as_str()).collect::<Vec<_>>(), ["First", "Second"]);
        assert_eq!(found[0].creators[0].family.as_deref(), Some("Doe"));
    }
}
