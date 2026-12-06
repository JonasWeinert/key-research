// One search for everywhere something is looked up (the search tab and popup, Open Quickly,
// the link and citation pickers): what it finds, ranked and merged into three groups —
// titles and details, passages in the text, passages related by meaning — without repeats,
// counted by kind and narrowed to one item or to some kinds. The renderer only shows the
// groups in this order. Titles come back at once (`phase: "titles"`); the full-text and
// meaning search follow in a second call.
use crate::links::LinkTarget;
use crate::{Filter, ListQuery, Result, SearchQuery, SearchResult, Source, Store};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

/// The migration's title index uses the same display-title rules as link resolution.
pub(crate) fn register_database_subject_titles(db: &rusqlite::Connection) -> Result<()> {
    use rusqlite::functions::FunctionFlags;
    db.create_scalar_function("key_database_subject_title", 3,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC | FunctionFlags::SQLITE_INNOCUOUS,
        |ctx| {
            let kind: String = ctx.get(0)?;
            let title: String = ctx.get(1)?;
            let body: String = ctx.get(2)?;
            Ok(match kind.as_str() {
                "note" => crate::links::note_title(&title, &body),
                "source" if title.trim().is_empty() => "Untitled".into(),
                "canvas" if title.trim().is_empty() => "Untitled canvas".into(),
                _ => title.trim().to_string(),
            })
        }).map_err(crate::e)
}

/// The kinds the search tab counts.
pub const FIND_KINDS: &[&str] = &["source", "note", "record", "canvas", "highlight"];

/// A page or database of the workspace (key-library's records), as the host hands them in.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct PageRecord {
    pub id: String,
    pub kind: String,
    pub title: String,
}

/// "Only this note": results from one item.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct ItemFilter {
    pub kind: String,
    pub id: String,
    #[serde(default)]
    pub label: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FindQuery {
    pub text: String,
    /// Search only these kinds ("highlight" asks for sources' highlights); all when absent.
    pub kinds: Option<Vec<String>>,
    /// Titles and details only.
    pub titles_only: bool,
    pub limit: Option<usize>,
    /// The library's filter tokens: then only sources (and their highlights) can match.
    pub filters: Vec<Filter>,
    pub item: Option<ItemFilter>,
    /// Kind chips: shown kinds after counting (none: all).
    pub show: Vec<String>,
    /// The search tab: count by kind and narrow (`item`, `show`).
    pub counted: bool,
    /// "titles" answers before the full-text search; anything else runs both.
    pub phase: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub kind: String,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// titles | text | meaning
    pub group: String,
    /// Where it matched: "p. 4", "Abstract", "Note on …".
    #[serde(rename = "where", skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
    /// A passage with `[[match]]` markers.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snippet: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_kind: Option<String>,
    /// A source's site icon (`{hash, tone}`), shown instead of its kind's icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub site_icon: Option<serde_json::Value>,
    /// Authors and year of a source ("Smith et al. · 2020"), so author matches show.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub byline: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub passage_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub document_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub passage_text: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FindResult {
    pub titles: Vec<Found>,
    pub text: Vec<Found>,
    pub meaning: Vec<Found>,
    pub semantic: bool,
    /// The full-text search is still to come (after a `titles` phase).
    pub pending: bool,
    /// Per kind, before the kind chips narrow the results (`counted` only).
    pub counts: BTreeMap<String, usize>,
    pub all: usize,
}

/// "Smith", "Smith & Jones" or "Smith et al.".
pub fn short_creators(creators: &[crate::Creator]) -> String {
    let authors: Vec<&crate::Creator> = creators.iter().filter(|c| c.role.is_empty() || c.role == "author").collect();
    let list: Vec<&crate::Creator> = if authors.is_empty() { creators.iter().collect() } else { authors };
    let name = |c: &crate::Creator| c.family.clone().or(c.literal.clone()).or(c.given.clone()).unwrap_or_default();
    match list.len() {
        0 => String::new(),
        1 => name(list[0]),
        2 => format!("{} & {}", name(list[0]), name(list[1])),
        _ => format!("{} et al.", name(list[0])),
    }
}

fn byline(source: &Source) -> Option<String> {
    let year = source.fields.get("year").and_then(serde_json::Value::as_i64).map(|y| y.to_string());
    let parts: Vec<String> = [Some(short_creators(&source.creators)), year].into_iter().flatten().filter(|p| !p.is_empty()).collect();
    (!parts.is_empty()).then(|| parts.join(" · "))
}

fn kind_of(found: &Found) -> &str {
    if found.anchor.as_deref().is_some_and(|a| a.starts_with("highlight:")) { "highlight" } else { &found.kind }
}

fn wanted(found: &Found, kinds: Option<&Vec<String>>) -> bool {
    kinds.is_none_or(|kinds| kinds.iter().any(|k| k == kind_of(found)))
}

fn key(found: &Found) -> String {
    format!("{}:{}:{}", found.kind, found.id, found.anchor.as_deref().unwrap_or(""))
}

fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Exact and prefix title matches first, then a match at a word start, then by recency
/// (the order the store gives).
fn rank(query: &str, found: Vec<Found>) -> Vec<Found> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return found;
    }
    let first_word = q.chars().next().is_some_and(is_word);
    let score = |f: &Found| {
        let t = f.title.to_lowercase();
        if t == q {
            0
        } else if t.starts_with(&q) {
            1
        } else if t.match_indices(&q).any(|(at, _)| match t[..at].chars().last() {
            None => first_word,
            Some(p) => is_word(p) != first_word,
        }) {
            2
        } else {
            3
        }
    };
    let mut scored: Vec<(usize, usize, Found)> = found.into_iter().enumerate().map(|(i, f)| (score(&f), i, f)).collect();
    scored.sort_by_key(|(s, i, _)| (*s, *i));
    scored.into_iter().map(|(_, _, f)| f).collect()
}

fn target_found(target: &LinkTarget) -> Found {
    let highlight = target.item.anchor.as_deref().is_some_and(|a| a.starts_with("highlight:"));
    let kind = target.item.kind.as_str();
    let at = if highlight {
        let page = target.page.map(|p| format!("p. {}", p + 1));
        let parts: Vec<String> = [target.context.clone(), page].into_iter().flatten().filter(|p| !p.is_empty()).collect();
        (!parts.is_empty()).then(|| parts.join(" · "))
    } else {
        match kind {
            "note" => Some(if target.detail.as_deref() == Some("source note") { "Note on a source".into() } else { "Note".into() }),
            "canvas" => Some("Canvas".into()),
            "file" => target.context.clone(),
            _ => None,
        }
    };
    Found {
        kind: kind.into(),
        id: target.item.id.clone(),
        anchor: target.item.anchor.clone(),
        title: target.title.clone(),
        detail: if highlight { target.context.clone() } else { target.detail.clone() },
        color: target.color.clone(),
        group: "titles".into(),
        at,
        source_kind: if (kind == "source" && !highlight) || kind == "file" { target.detail.clone() } else { None },
        ..Default::default()
    }
}

fn source_found(source: &Source) -> Found {
    Found {
        kind: "source".into(),
        id: source.id.clone(),
        title: if source.title().is_empty() { "Untitled".into() } else { source.title().into() },
        detail: Some(source.kind.clone()),
        source_kind: Some(source.kind.clone()),
        site_icon: source.fields.get("siteIcon").cloned(),
        group: "titles".into(),
        byline: byline(source),
        ..Default::default()
    }
}

/// What the full-text search found, grouped.
struct More {
    details: Vec<Found>,
    text: Vec<Found>,
    meaning: Vec<Found>,
    semantic: bool,
}

fn field_where(field: &str) -> Option<String> {
    Some(
        match field {
            "creators" => "Authors",
            "container" => "Journal",
            "abstract" => "Abstract",
            "tags" => "Tags",
            "notes" => "Notes",
            "identifiers" => "Identifier",
            _ => return None,
        }
        .into(),
    )
}

fn group_more(result: SearchResult, filtered: bool) -> More {
    let (mut details, mut text, mut meaning) = (Vec::new(), Vec::new(), Vec::new());
    for hit in result.hits {
        let source = hit.source.as_ref();
        let title = source.map(|s| s.title().to_string()).filter(|t| !t.is_empty()).or(Some(hit.title.clone()).filter(|t| !t.is_empty())).unwrap_or_else(|| "Untitled".into());
        let base = Found {
            kind: "source".into(),
            id: hit.source_id.clone(),
            title: title.clone(),
            source_kind: source.map(|s| s.kind.clone()),
            site_icon: source.and_then(|s| s.fields.get("siteIcon").cloned()),
            detail: source.map(|s| s.kind.clone()),
            byline: source.and_then(byline),
            document_hash: Some(hit.document_hash.clone()).filter(|h| !h.is_empty()),
            ..Default::default()
        };
        if let Some(field) = hit.fields.iter().find(|f| f.field != "notes").filter(|_| hit.metadata_match) {
            details.push(Found { group: "titles".into(), at: field_where(&field.field), snippet: Some(field.snippet.clone()), ..base.clone() });
        }
        for passage in hit.passages {
            let group = if passage.related { "meaning" } else { "text" };
            let found = match &passage.note_id {
                Some(note) => Found { kind: "note".into(), id: note.clone(), title: format!("Note on {title}"), group: group.into(), at: Some("Note".into()), snippet: Some(passage.snippet), ..Default::default() },
                None => Found {
                    passage_id: Some(passage.id),
                    passage_text: Some(passage.text),
                    // A library document's passage opens at its heading, a PDF's at its page.
                    anchor: passage.anchor.clone().or_else(|| passage.page.map(|p| format!("page:{p}"))),
                    group: group.into(),
                    at: passage.heading.clone().or_else(|| passage.page.map(|p| format!("p. {}", p + 1))),
                    snippet: Some(passage.snippet),
                    ..base.clone()
                },
            };
            if passage.related { meaning.push(found) } else { text.push(found) }
        }
    }
    if !filtered {
        for note in result.notes {
            if let Some(passage) = note.passages.into_iter().next() {
                let group = if passage.related { "meaning" } else { "text" };
                let title = if note.title.is_empty() { "Untitled note".into() } else { note.title.clone() };
                let found = Found { kind: "note".into(), id: note.note_id.clone(), title, group: group.into(), at: Some("Note".into()), snippet: Some(passage.snippet), ..Default::default() };
                if passage.related { meaning.push(found) } else { text.push(found) }
            }
        }
    }
    // Files of indexed linked folders: a name match is a detail, passages go below.
    for file in result.files {
        let base = Found { kind: "file".into(), id: file.file_id.clone(), title: file.name.clone(), at: Some(file.path.clone()), ..Default::default() };
        if file.name_match && file.passages.is_empty() {
            details.push(Found { group: "titles".into(), ..base.clone() });
        }
        if let Some(passage) = file.passages.into_iter().next() {
            let group = if passage.related { "meaning" } else { "text" };
            // A document's passage opens at its heading.
            let at = match &passage.heading {
                Some(heading) => Some(format!("{} › {heading}", file.path)),
                None => base.at.clone(),
            };
            let found = Found { group: group.into(), snippet: Some(passage.snippet), anchor: passage.anchor, at, passage_text: Some(passage.text), ..base };
            if passage.related { meaning.push(found) } else { text.push(found) }
        }
    }
    More { details, text, meaning, semantic: result.semantic }
}

/// Both searches merged without repeats: a title match is never repeated below.
fn merge(titles: Vec<Found>, more: Option<More>, kinds: Option<&Vec<String>>) -> FindResult {
    let mut seen: HashSet<String> = titles.iter().map(key).collect();
    let in_titles: HashSet<String> = titles.iter().filter(|t| t.kind == "source" && t.anchor.is_none()).map(|t| t.id.clone()).collect();
    let mut take = |list: Vec<Found>| -> Vec<Found> { list.into_iter().filter(|f| wanted(f, kinds) && seen.insert(key(f))).collect() };
    let Some(more) = more else {
        return FindResult { titles, ..Default::default() };
    };
    let details = take(more.details.into_iter().filter(|d| !in_titles.contains(&d.id)).collect());
    let text = take(more.text);
    let meaning = take(more.meaning);
    let mut titles = titles;
    titles.extend(details);
    FindResult { titles, text, meaning, semantic: more.semantic, ..Default::default() }
}

/// Narrows to the item filter, counts by kind, then applies the kind chips.
fn narrow(mut found: FindResult, q: &FindQuery) -> FindResult {
    let in_item = |f: &Found| q.item.as_ref().is_none_or(|item| f.id == item.id && f.kind == item.kind);
    found.titles.retain(in_item);
    found.text.retain(in_item);
    found.meaning.retain(in_item);
    let typed = q.text.trim().to_lowercase();
    // The item itself leads when its name fits (or nothing was typed).
    if let Some(item) = &q.item {
        if !found.titles.iter().any(|f| f.id == item.id && f.anchor.is_none()) && (typed.is_empty() || item.label.to_lowercase().contains(&typed)) {
            let one = match item.kind.as_str() {
                "source" => "Source",
                "note" => "Note",
                "record" => "Page",
                "canvas" => "Canvas",
                _ => "Highlight",
            };
            found.titles.insert(0, Found { kind: item.kind.clone(), id: item.id.clone(), title: item.label.clone(), group: "titles".into(), at: Some(one.into()), ..Default::default() });
        }
    }
    let mut counts: BTreeMap<String, usize> = FIND_KINDS.iter().map(|k| ((*k).to_string(), 0)).collect();
    for f in found.titles.iter().chain(&found.text).chain(&found.meaning) {
        *counts.entry(kind_of(f).to_string()).or_default() += 1;
    }
    found.all = FIND_KINDS.iter().map(|k| counts[*k]).sum();
    found.counts = counts;
    if !q.show.is_empty() {
        let shown = |f: &Found| q.show.iter().any(|k| k == kind_of(f));
        found.titles.retain(shown);
        found.text.retain(shown);
        found.meaning.retain(shown);
    }
    found
}

impl Store {
    /// Search titles of bound store-owned subjects through their shared FTS index.
    pub fn find_database_rows_by_subject_title(&self, text: &str, limit: usize) -> Result<Vec<Found>> {
        self.find_database_rows_by_subject_title_page(text, limit, 0)
    }

    pub fn find_database_rows_by_subject_title_page(&self, text: &str, limit: usize, offset: usize) -> Result<Vec<Found>> {
        let query = text.split(|c: char| !c.is_alphanumeric()).filter(|word| !word.is_empty())
            .map(|word| format!("\"{word}\"*")).collect::<Vec<_>>().join(" ");
        if query.is_empty() { return Ok(Vec::new()); }
        let db = self.read()?;
        let mut statement = db.prepare(
            "SELECT r.database_id,r.id,t.text FROM db_bound_subject_fts f \
             JOIN db_bound_subject_titles t ON t.rowid=f.rowid \
             CROSS JOIN db_rows r INDEXED BY db_rows_bound_subject \
               ON r.subject_kind=t.kind AND r.subject_id=t.id \
             WHERE db_bound_subject_fts MATCH ?1 \
             ORDER BY r.updated_at DESC,r.id LIMIT ?2 OFFSET ?3"
        ).map_err(crate::e)?;
        let rows = statement.query_map(rusqlite::params![query, limit.clamp(1, 200) as i64, offset.min(i64::MAX as usize) as i64], |row| {
            let database_id: String = row.get(0)?;
            let row_id: String = row.get(1)?;
            let title: String = row.get(2)?;
            Ok(Found { kind:"record".into(), id:database_id, anchor:Some(format!("row:{row_id}")), title, group:"titles".into(), ..Default::default() })
        }).map_err(crate::e)?;
        rows.collect::<std::result::Result<Vec<_>, _>>().map_err(crate::e)
    }

    /// Join already-matched workspace record titles to bound rows using the subject index.
    pub fn find_database_rows_for_record_subjects(&self, records: &[PageRecord], limit: usize) -> Result<Vec<Found>> {
        self.find_database_rows_for_record_subjects_page(records, limit, 0)
    }

    pub fn find_database_rows_for_record_subjects_page(&self, records: &[PageRecord], limit: usize, offset: usize) -> Result<Vec<Found>> {
        if records.is_empty() { return Ok(Vec::new()); }
        let wanted: Vec<_> = records.iter().map(|record| serde_json::json!({"id":record.id, "title":record.title})).collect();
        let db = self.read()?;
        let mut statement = db.prepare(
            "SELECT r.database_id,r.id,json_extract(j.value,'$.title') FROM json_each(?1) j \
             CROSS JOIN db_rows r INDEXED BY db_rows_bound_subject \
               ON r.subject_kind='record' AND r.subject_id=json_extract(j.value,'$.id') \
             ORDER BY r.updated_at DESC,r.id LIMIT ?2 OFFSET ?3"
        ).map_err(crate::e)?;
        let encoded = serde_json::to_string(&wanted).map_err(crate::e)?;
        let rows = statement.query_map(rusqlite::params![encoded, limit.clamp(1, 200) as i64, offset.min(i64::MAX as usize) as i64], |row| {
            let database_id: String = row.get(0)?;
            let row_id: String = row.get(1)?;
            let title: String = row.get(2)?;
            Ok(Found { kind:"record".into(), id:database_id, anchor:Some(format!("row:{row_id}")), title, group:"titles".into(), ..Default::default() })
        }).map_err(crate::e)?;
        rows.collect::<std::result::Result<Vec<_>, _>>().map_err(crate::e)
    }

    /// Find rows from indexed cell text. The current schema determines which indexed
    /// cells are searchable, so dropping a column does not require rewriting rows.
    pub fn find_database_rows(&self, text: &str, limit: usize) -> Result<Vec<Found>> {
        self.find_database_rows_page(text, limit, 0)
    }

    pub fn find_database_rows_page(&self, text: &str, limit: usize, offset: usize) -> Result<Vec<Found>> {
        let query = text.split(|c: char| !c.is_alphanumeric())
            .filter(|word| !word.is_empty())
            .map(|word| format!("\"{word}\"*"))
            .collect::<Vec<_>>().join(" ");
        if query.is_empty() { return Ok(Vec::new()) }
        let db = self.read()?;
        let mut statement = db.prepare(
            "SELECT r.database_id, r.id, r.cells, d.schema
             FROM db_row_search_fts f
             JOIN db_row_search_cells c ON c.rowid=f.rowid
             JOIN db_rows r ON r.id=c.row_id
             JOIN db_databases d ON d.id=r.database_id
             WHERE db_row_search_fts MATCH ?1 AND EXISTS (
               SELECT 1 FROM json_each(d.schema, '$.columns') col
               WHERE json_extract(col.value, '$.id')=c.column_id
                 AND json_extract(col.value, '$.type') IN ('title', 'text')
                 AND (r.subject_id IS NULL OR c.column_id != json_extract(d.schema, '$.titleColumn'))
             )
             GROUP BY r.id ORDER BY r.updated_at DESC, r.id LIMIT ?2 OFFSET ?3"
        ).map_err(crate::e)?;
        let mut rows = statement.query(rusqlite::params![query, limit.clamp(1, 200) as i64, offset.min(i64::MAX as usize) as i64]).map_err(crate::e)?;
        let mut found = Vec::new();
        while let Some(row) = rows.next().map_err(crate::e)? {
            let database_id: String = row.get(0).map_err(crate::e)?;
            let row_id: String = row.get(1).map_err(crate::e)?;
            let cells: serde_json::Value = serde_json::from_str(&row.get::<_, String>(2).map_err(crate::e)?).map_err(crate::e)?;
            let schema: crate::databases::Schema = serde_json::from_str(&row.get::<_, String>(3).map_err(crate::e)?).map_err(crate::e)?;
            let title = cells.get(&schema.title_column).and_then(serde_json::Value::as_str).filter(|s| !s.trim().is_empty()).unwrap_or("Untitled row");
            found.push(Found { kind: "record".into(), id: database_id, anchor: Some(format!("row:{row_id}")), title: title.into(), group: "titles".into(), ..Default::default() });
        }
        Ok(found)
    }

    /// Read subjects for row hits in one query, to display bound rows by their item title.
    pub fn database_row_search_subjects(&self, ids: &[String]) -> Result<HashMap<String, crate::ItemRef>> {
        if ids.is_empty() { return Ok(HashMap::new()) }
        let db = self.read()?;
        let mut statement = db.prepare("SELECT id,subject_kind,subject_id FROM db_rows WHERE id IN (SELECT value FROM json_each(?1)) AND subject_id IS NOT NULL").map_err(crate::e)?;
        let encoded = serde_json::to_string(ids).map_err(crate::e)?;
        let entries = statement.query_map([encoded], |r| {
            let id: String = r.get(0)?;
            let kind: String = r.get(1)?;
            let subject: String = r.get(2)?;
            Ok((id, crate::ItemRef::new(&kind, &subject, None)))
        }).map_err(crate::e)?.collect::<std::result::Result<HashMap<_, _>, _>>().map_err(crate::e)?;
        Ok(entries)
    }

    /// Site icons for what was found without one: a source matched by its title (the link
    /// targets carry none) takes its stored icon, else the icon already known for its URL's
    /// site; a database row bound to a source shows that source's. Highlights keep theirs.
    fn fill_icons(&self, found: &mut FindResult) -> Result<()> {
        let is_row = |f: &Found| f.kind == "record" && f.anchor.as_deref().is_some_and(|a| a.starts_with("row:"));
        let wants = |f: &Found| f.site_icon.is_none() && ((f.kind == "source" && kind_of(f) == "source") || is_row(f));
        let lists = [&found.titles, &found.text, &found.meaning];
        let row_ids: Vec<String> = lists.iter().flat_map(|l| l.iter()).filter(|f| wants(f) && is_row(f)).filter_map(|f| f.anchor.as_deref()?.strip_prefix("row:").map(String::from)).collect();
        let subjects = if row_ids.is_empty() { HashMap::new() } else { self.database_row_search_subjects(&row_ids)? };
        let source_of = |f: &Found| -> Option<String> {
            if f.kind == "source" {
                Some(f.id.clone())
            } else {
                let subject = subjects.get(f.anchor.as_deref()?.strip_prefix("row:")?)?;
                (subject.kind == "source").then(|| subject.id.clone())
            }
        };
        let mut ids: Vec<String> = lists.iter().flat_map(|l| l.iter()).filter(|f| wants(f)).filter_map(source_of).collect();
        ids.sort();
        ids.dedup();
        if ids.is_empty() {
            return Ok(());
        }
        let page = self.list_sources(&ListQuery { ids: Some(ids.clone()), scope: Some("all".into()), limit: Some(ids.len()), ..Default::default() })?;
        let mut sites: HashMap<String, Option<serde_json::Value>> = HashMap::new();
        let mut icons: HashMap<String, serde_json::Value> = HashMap::new();
        for source in &page.items {
            let icon = match source.fields.get("siteIcon") {
                Some(icon) => Some(icon.clone()),
                None => match source.field("url").and_then(crate::icons::site_key) {
                    Some(site) => match sites.get(&site) {
                        Some(known) => known.clone(),
                        None => {
                            let known = self.owner_icon("site", &site)?.and_then(|i| serde_json::to_value(i).ok());
                            sites.insert(site, known.clone());
                            known
                        }
                    },
                    None => None,
                },
            };
            if let Some(icon) = icon {
                icons.insert(source.id.clone(), icon);
            }
        }
        for list in [&mut found.titles, &mut found.text, &mut found.meaning] {
            for f in list.iter_mut().filter(|f| wants(f)) {
                if let Some(icon) = source_of(f).and_then(|id| icons.get(&id)) {
                    f.site_icon = Some(icon.clone());
                }
            }
        }
        Ok(())
    }

    /// Titles and details: names of notes, sources, highlights, canvases and pages, ranked;
    /// with library filters only sources (and their highlights) can match.
    fn find_titles(&self, q: &FindQuery, records: &[PageRecord], database_rows: &[Found], limit: usize) -> Result<Vec<Found>> {
        let text = q.text.trim();
        if q.counted && !q.filters.is_empty() {
            let query = ListQuery { filters: q.filters.clone(), scope: Some("all".into()), sort: Some("added".into()), descending: true, ..Default::default() };
            let scoped = self.list_sources(&ListQuery { limit: Some(1000), ..query.clone() })?;
            let matching = if text.is_empty() { None } else { Some(self.list_sources(&ListQuery { text: Some(text.into()), limit: Some(limit), ..query })?) };
            let ids: HashSet<&str> = scoped.items.iter().map(|s| s.id.as_str()).collect();
            let highlights = self.link_targets(text, &["highlight".to_string()], limit * 2).unwrap_or_default();
            let mut out: Vec<Found> = matching.as_ref().unwrap_or(&scoped).items.iter().take(limit).map(source_found).collect();
            out.extend(highlights.iter().filter(|h| ids.contains(h.item.id.as_str())).take(limit).map(target_found));
            return Ok(out);
        }
        let kinds = q.kinds.as_ref();
        let store_kinds: Option<Vec<String>> = kinds.map(|k| k.iter().filter(|k| *k != "record").cloned().collect());
        let targets = match &store_kinds {
            Some(k) if k.is_empty() => Vec::new(),
            other => self.link_targets(text, other.as_deref().unwrap_or(&[]), limit)?,
        };
        let mut found: Vec<Found> = targets.iter().map(target_found).collect();
        // Sources show their authors and year beside the title.
        let ids: Vec<String> = found.iter().filter(|f| f.kind == "source" && f.anchor.is_none()).map(|f| f.id.clone()).collect();
        if !ids.is_empty() {
            let page = self.list_sources(&ListQuery { ids: Some(ids.clone()), scope: Some("all".into()), limit: Some(ids.len()), ..Default::default() })?;
            let bylines: HashMap<String, Option<String>> = page.items.iter().map(|s| (s.id.clone(), byline(s))).collect();
            for f in found.iter_mut().filter(|f| f.kind == "source" && f.anchor.is_none()) {
                f.byline = bylines.get(&f.id).cloned().flatten();
            }
        }
        if kinds.is_none_or(|k| k.iter().any(|k| k == "record")) {
            found.extend(records.iter().filter(|r| r.kind != "source").take(limit).map(|r| Found {
                kind: "record".into(),
                id: r.id.clone(),
                title: if r.title.is_empty() { "Untitled".into() } else { r.title.clone() },
                group: "titles".into(),
                at: Some(if r.kind == "database" { "Database".into() } else { "Page".into() }),
                ..Default::default()
            }));
            found.extend_from_slice(database_rows);
        }
        found.retain(|f| wanted(f, kinds));
        Ok(rank(text, found))
    }

    /// The search everywhere: see the module comment. `records` are the workspace's pages
    /// matching the text; `vector` is the query's embedding for the meaning search.
    pub fn find(&self, q: &FindQuery, records: &[PageRecord], vector: Option<&[f32]>) -> Result<FindResult> {
        self.find_with_database_rows(q, records, &[], vector)
    }

    /// The host supplies indexed row hits after resolving their visible workspace records.
    pub fn find_with_database_rows(&self, q: &FindQuery, records: &[PageRecord], database_rows: &[Found], vector: Option<&[f32]>) -> Result<FindResult> {
        let limit = q.limit.unwrap_or(if q.counted { 10 } else { 8 }).clamp(1, 200);
        let titles = self.find_titles(q, records, database_rows, limit)?;
        let text = q.text.trim();
        let wants_text = !q.titles_only && text.chars().count() >= 2;
        let more = if wants_text && q.phase.as_deref() != Some("titles") {
            let filter = ListQuery { filters: q.filters.clone(), limit: Some(if q.counted { limit + 4 } else { q.limit.unwrap_or(12) }), ..Default::default() };
            let search = SearchQuery { text: text.into(), mode: None, filter, passages_per_source: Some(2) };
            Some(group_more(self.search(&search, vector)?, !q.filters.is_empty()))
        } else {
            None
        };
        let pending = wants_text && more.is_none();
        let kinds = if q.counted { None } else { q.kinds.as_ref() };
        let mut found = merge(titles, more, kinds);
        found.pending = pending;
        self.fill_icons(&mut found)?;
        Ok(if q.counted { narrow(found, q) } else { found })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn bound_subject_titles_are_indexed_and_follow_changes() {
        use crate::databases::{Column, Schema};
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let schema = Schema { title_column:"title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views:vec![],
            columns:vec![Column { id:"title".into(), name:"Title".into(), kind:"title".into(), config:json!({}) }] };
        store.create_database("one", &schema).unwrap();
        store.create_database("two", &schema).unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference", "title":"Orchid source"})).unwrap()).unwrap();
        let note = store.save_note(None, None, "", "```\n# Canary note\nrest", None).unwrap();
        let canvas = store.save_canvas(None, Some("Maple canvas"), None, |_, _| Vec::new()).unwrap();
        for (db, id, kind, subject) in [("one","source-a","source",source.id.as_str()), ("two","source-b","source",source.id.as_str()), ("one","note","note",note.id.as_str()), ("one","canvas","canvas",canvas.id.as_str())] {
            store.save_database_row(db, Some(id), "A", Some(&crate::ItemRef::new(kind, subject, None)), json!({"title":"Hidden stale title"}).as_object().unwrap(), "").unwrap();
        }
        assert!(store.find_database_rows("stale", 10).unwrap().is_empty());
        assert_eq!(store.find_database_rows_by_subject_title("orch", 10).unwrap().len(), 2);
        assert_eq!(store.find_database_rows_by_subject_title("canary", 10).unwrap()[0].anchor.as_deref(), Some("row:note"));
        assert_eq!(store.find_database_rows_by_subject_title("maple", 10).unwrap()[0].anchor.as_deref(), Some("row:canvas"));
        let count: i64 = store.db().unwrap().query_row("SELECT count(*) FROM db_bound_subject_titles WHERE kind='source' AND id=?1", [&source.id], |r| r.get(0)).unwrap();
        assert_eq!(count, 1);
        store.update_source(&source.id, json!({"title":"Willow source"}).as_object().unwrap()).unwrap();
        assert!(store.find_database_rows_by_subject_title("orch", 10).unwrap().is_empty());
        assert_eq!(store.find_database_rows_by_subject_title("willow", 10).unwrap().len(), 2);
        store.save_note(Some(&note.id), None, "", "# Heron note", None).unwrap();
        assert!(store.find_database_rows_by_subject_title("canary", 10).unwrap().is_empty());
        assert_eq!(store.find_database_rows_by_subject_title("heron", 10).unwrap().len(), 1);
        store.delete_note_undoable(&note.id).unwrap();
        assert!(store.find_database_rows_by_subject_title("heron", 10).unwrap().is_empty());
        store.undo().unwrap();
        assert_eq!(store.find_database_rows_by_subject_title("heron", 10).unwrap().len(), 1);
        store.save_canvas(Some(&canvas.id), Some("Cedar canvas"), None, |_, _| Vec::new()).unwrap();
        assert!(store.find_database_rows_by_subject_title("maple", 10).unwrap().is_empty());
        assert_eq!(store.find_database_rows_by_subject_title("cedar", 10).unwrap().len(), 1);
        {
            let db = store.db().unwrap();
            db.execute_batch("INSERT INTO linked_folders(id,path,name,created_at) VALUES('folder','/tmp/folder','Folder',0);
                INSERT INTO linked_files(id,folder_id,path,name,size,mtime) VALUES('file','folder','paper.pdf','Ibis paper',1,0);
                INSERT INTO people(id,name,name_key,created_at,updated_at) VALUES('person','Falcon Author','falcon author',0,0);
                INSERT INTO venues(id,name,name_key) VALUES('venue','Lark Journal','lark journal');
                INSERT INTO topics(id,name,level) VALUES('topic','Wren Topic','topic');").unwrap();
        }
        for (id, kind, subject) in [("file-row","file","file"),("person-row","person","person"),("venue-row","venue","venue"),("topic-row","topic","topic")] {
            store.save_database_row("one", Some(id), "B", Some(&crate::ItemRef::new(kind, subject, None)), &Default::default(), "").unwrap();
        }
        for (query, id) in [("ibis","file-row"),("falcon","person-row"),("lark","venue-row"),("wren","topic-row")] {
            assert_eq!(store.find_database_rows_by_subject_title(query, 10).unwrap()[0].anchor.as_deref(), Some(format!("row:{id}").as_str()));
        }
        store.db().unwrap().execute("UPDATE linked_files SET missing_at=1 WHERE id='file'", []).unwrap();
        assert!(store.find_database_rows_by_subject_title("ibis", 10).unwrap().is_empty());
        store.trash(&[source.id.clone()], true).unwrap();
        assert!(store.find_database_rows_by_subject_title("willow", 10).unwrap().is_empty());
        store.trash(&[source.id.clone()], false).unwrap();
        assert_eq!(store.find_database_rows_by_subject_title("willow", 10).unwrap().len(), 2);
        store.delete_database_row("one", "source-a").unwrap();
        assert_eq!(store.find_database_rows_by_subject_title("willow", 10).unwrap().len(), 1);
        store.undo().unwrap();
        assert_eq!(store.find_database_rows_by_subject_title("willow", 10).unwrap().len(), 2);
        let db = store.db().unwrap();
        let mut plan = db.prepare("EXPLAIN QUERY PLAN SELECT r.id FROM db_bound_subject_fts f JOIN db_bound_subject_titles t ON t.rowid=f.rowid CROSS JOIN db_rows r INDEXED BY db_rows_bound_subject ON r.subject_kind=t.kind AND r.subject_id=t.id WHERE db_bound_subject_fts MATCH ?1").unwrap();
        let steps: Vec<String> = plan.query_map(["willow*"], |r| r.get(3)).unwrap().collect::<std::result::Result<_, _>>().unwrap();
        assert!(steps.iter().any(|step| step.contains("VIRTUAL TABLE")), "{steps:?}");
        assert!(steps.iter().any(|step| step.contains("db_rows_bound_subject")), "{steps:?}");
    }

    #[test]
    fn bound_subject_title_migration_backfills_existing_rows() {
        use crate::databases::{Column, Schema};
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let schema = Schema { title_column:"title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views:vec![],
            columns:vec![Column { id:"title".into(), name:"Title".into(), kind:"title".into(), config:json!({}) }] };
        store.create_database("db", &schema).unwrap();
        let note = store.save_note(None, None, "", "# Ancient finch", None).unwrap();
        store.save_database_row("db", Some("row"), "A", Some(&crate::ItemRef::new("note", &note.id, None)), &Default::default(), "").unwrap();
        {
            let db = store.db().unwrap();
            let triggers: Vec<String> = db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'db_bound_%'").unwrap()
                .query_map([], |row| row.get(0)).unwrap().collect::<std::result::Result<_, _>>().unwrap();
            for trigger in triggers { db.execute_batch(&format!("DROP TRIGGER \"{}\"", trigger.replace('"', "\"\""))).unwrap(); }
            db.execute_batch("DROP TABLE db_bound_subject_fts; DROP TABLE db_bound_subject_titles; DROP INDEX db_rows_bound_subject; DROP INDEX db_rows_parent_fk; PRAGMA user_version=18;").unwrap();
        }
        drop(store);
        let store = Store::open(dir.path()).unwrap();
        let rows = store.find_database_rows_by_subject_title("finch", 10).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].title, "Ancient finch");
        assert_eq!(rows[0].anchor.as_deref(), Some("row:row"));
    }

    #[test]
    fn database_row_search_migration_indexes_existing_cells() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE db_rows(id TEXT PRIMARY KEY, cells TEXT NOT NULL);
            INSERT INTO db_rows VALUES ('old', '{\"title\":\"Ancient heron\",\"number\":3}');").unwrap();
        db.execute_batch(include_str!("migrations/017_database_row_search.sql")).unwrap();
        let count: i64 = db.query_row("SELECT count(*) FROM db_row_search_fts WHERE db_row_search_fts MATCH 'heron'", [], |r| r.get(0)).unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn database_row_search_tracks_writes_schema_and_undo() {
        use crate::databases::{Column, DatabaseOp, Schema};
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let mut schema = Schema {
            title_column: "title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: vec![],
            columns: vec![
                Column { id: "title".into(), name: "Title".into(), kind: "title".into(), config: json!({}) },
                Column { id: "text".into(), name: "Text".into(), kind: "text".into(), config: json!({}) },
            ],
        };
        store.create_database("db", &schema).unwrap();
        store.save_database_row("db", Some("r"), "A", None, json!({"title":"Sparrow", "text":"Copper clouds"}).as_object().unwrap(), "").unwrap();
        let row = store.find_database_rows("copp", 10).unwrap().remove(0);
        assert_eq!((row.id.as_str(), row.anchor.as_deref(), row.title.as_str()), ("db", Some("row:r"), "Sparrow"));
        assert_eq!(store.find_database_rows("spar", 10).unwrap().len(), 1);
        let edit = |column: &str, value: serde_json::Value| DatabaseOp::SetCell {
            row_id: "r".into(), column_id: column.into(), value,
        };
        let revision = store.database("db").unwrap().unwrap().revision;
        assert!(store.apply_database_ops("db", revision, &[edit("title", json!("Finch")), edit("title", json!(12))]).is_err());
        assert!(store.find_database_rows("finch", 10).unwrap().is_empty());
        assert_eq!(store.find_database_rows("spar", 10).unwrap().len(), 1);
        store.apply_database_ops("db", revision, &[edit("title", json!("Finch"))]).unwrap();
        assert!(store.find_database_rows("spar", 10).unwrap().is_empty());
        assert_eq!(store.find_database_rows("finch", 10).unwrap().len(), 1);
        schema.columns.retain(|c| c.id != "text");
        store.save_database_schema("db", &schema).unwrap();
        assert!(store.find_database_rows("copp", 10).unwrap().is_empty());
        store.delete_database_row("db", "r").unwrap();
        assert!(store.find_database_rows("finch", 10).unwrap().is_empty());
        store.undo().unwrap();
        assert_eq!(store.find_database_rows("finch", 10).unwrap().len(), 1);
        store.redo().unwrap();
        assert!(store.find_database_rows("finch", 10).unwrap().is_empty());
    }

    fn found(title: &str) -> Found {
        Found { kind: "note".into(), id: title.into(), title: title.into(), group: "titles".into(), ..Default::default() }
    }

    #[test]
    fn ranks_exact_then_prefix_then_word_start() {
        let ranked: Vec<String> = rank("mal", vec![found("Animal studies"), found("On malaria"), found("Malaria"), found("mal")]).into_iter().map(|f| f.title).collect();
        assert_eq!(ranked, ["mal", "Malaria", "On malaria", "Animal studies"]);
    }

    #[test]
    fn finds_titles_with_bylines_and_merges_text_without_repeats() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let input: crate::SourceInput = serde_json::from_value(json!({"kind": "reference", "title": "Malaria in children", "year": 2020, "abstract": "Malaria treatment outcomes", "creators": [{"family": "Smith", "given": "A"}, {"family": "Jones"}]})).unwrap();
        let id = store.insert_source(input).unwrap().id;
        let note = store.save_note(None, None, "Malaria reading list", "Notes about malaria", None).unwrap();
        let records = [PageRecord { id: "r1".into(), kind: "page".into(), title: "Malaria project".into() }];
        let q: FindQuery = serde_json::from_value(json!({"text": "malaria", "counted": true, "phase": "titles"})).unwrap();
        let first = store.find(&q, &records, None).unwrap();
        assert!(first.pending);
        let source = first.titles.iter().find(|f| f.id == id).unwrap();
        assert_eq!(source.byline.as_deref(), Some("Smith & Jones · 2020"));
        assert_eq!(first.counts["record"], 1);
        assert!(first.titles.iter().any(|f| f.id == note.id));
        let all = store.find(&FindQuery { phase: None, ..q.clone() }, &records, None).unwrap();
        assert!(!all.pending);
        // The source matched by title is not repeated as a detail match.
        assert_eq!(all.titles.iter().filter(|f| f.id == id).count(), 1);
        let only_pages = store.find(&FindQuery { show: vec!["record".into()], ..q.clone() }, &records, None).unwrap();
        assert_eq!(only_pages.titles.iter().map(|f| f.kind.as_str()).collect::<Vec<_>>(), ["record"]);
        assert_eq!(only_pages.all, first.all);
        let in_note = store.find(&FindQuery { item: Some(ItemFilter { kind: "note".into(), id: note.id.clone(), label: "Malaria reading list".into() }), ..q }, &records, None).unwrap();
        assert!(in_note.titles.iter().all(|f| f.id == note.id));
    }

    #[test]
    fn title_matches_show_the_source_or_its_sites_icon() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let add = |title: &str, url: &str| store.insert_source(serde_json::from_value(json!({"kind": "web", "title": title, "url": url})).unwrap()).unwrap().id;
        let own = add("Favicon owned page", "https://a.example.org/one");
        let by_site = add("Favicon site page", "https://www.b.example.org/two");
        let none = add("Favicon unknown page", "https://c.example.org/three");
        let a = crate::icons::IconRef { hash: "a".repeat(64), tone: "plain".into() };
        let b = crate::icons::IconRef { hash: "b".repeat(64), tone: "dark".into() };
        store.attach_icon(&own, &a, Some("a.example.org")).unwrap();
        store.set_owner_icon("site", "b.example.org", &b, Some("b.example.org")).unwrap();
        let q: FindQuery = serde_json::from_value(json!({"text": "favicon", "phase": "titles"})).unwrap();
        let found = store.find(&q, &[], None).unwrap();
        let icon = |id: &str| found.titles.iter().find(|f| f.id == id).unwrap().site_icon.as_ref().map(|i| i["hash"].as_str().unwrap().to_string());
        assert_eq!(icon(&own), Some(a.hash.clone()), "its own icon");
        assert_eq!(icon(&by_site), Some(b.hash.clone()), "the icon its site already has");
        assert_eq!(icon(&none), None, "no icon known: the type icon shows");
        assert_eq!(found.titles.iter().find(|f| f.id == by_site).unwrap().site_icon.as_ref().unwrap()["tone"], "dark");
        // A database row bound to a source shows the source's icon.
        use crate::databases::{Column, Schema};
        let schema = Schema { title_column: "title".into(), done_column: None, roles: Default::default(), container: None, adopts: None, add_template: None, views: vec![], columns: vec![Column { id: "title".into(), name: "Title".into(), kind: "title".into(), config: json!({}) }] };
        store.create_database("db", &schema).unwrap();
        store.save_database_row("db", Some("bound"), "A", Some(&crate::ItemRef::new("source", &own, None)), json!({"title": "x"}).as_object().unwrap(), "").unwrap();
        let rows = store.find_database_rows_by_subject_title("favicon owned", 10).unwrap();
        let found = store.find_with_database_rows(&q, &[], &rows, None).unwrap();
        let row = found.titles.iter().find(|f| f.anchor.as_deref() == Some("row:bound")).unwrap();
        assert_eq!(row.site_icon.as_ref().map(|i| i["hash"].as_str().unwrap().to_string()), Some(a.hash.clone()));
    }

}
