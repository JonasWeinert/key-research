//! Annotation model v2 (roadmap F2), the core `annotations` table's typed payload, which
//! org.key.annotations owns.
//!
//! A v2 payload is the JSON every reader writes, with these fields made explicit:
//! - `v: 2`;
//! - `kind`: highlight, underline, strike, ink, region or bookmark;
//! - `color`: a palette entry's id (org.key.annotations' `palette` collection, F3);
//! - `anchor`: a tagged union on `anchor.kind`: `pdf-text` (`pages[{page, bounds}]`), `region`
//!   (`x, y, width, height`, optional `page`), `ink` (`strokes`), `text-quote` (`selectors` or
//!   `quote`, with `prefix`/`suffix`) and `time` (`start`, optional `end`). The web reader's
//!   `web` anchor is its text-quote anchor and keeps its name; readers may contribute other kinds
//!   through the `annotation.anchor` seam, which are kept as written;
//! - `tags` (strings) and `mergedFrom` (the ids of annotations merged into this one).
//!
//! Every other field a reader wrote (`range`, `text`, `comment`, `documentId`, `createdAt`, …)
//! is kept, so the readers read v2 payloads as they read v1 ones. v1 payloads are upgraded when
//! they are read ([`upgrade`]) and stored as v2 the next time they are written. A v1 PDF
//! highlight with no `anchor` is anchored by its top-level `range` (PDFium character indexes):
//! that is its pdf-text anchor's old form, and [`Annotation::anchor_kind`] says so.
//!
//! `kind` and `color` are also columns, kept in step on every write, so `annotation.query`
//! filters without parsing payloads.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json, json};

use rusqlite::params_from_iter;

use crate::{Result, Store, e};

pub const VERSION: u64 = 2;

/// What an annotation is.
pub const KINDS: &[&str] = &["highlight", "underline", "strike", "ink", "region", "bookmark"];
/// The anchor kinds Key's readers write; other kinds come from the `annotation.anchor` seam.
pub const ANCHOR_KINDS: &[&str] = &["pdf-text", "region", "ink", "text-quote", "time", "web", "epub-cfi"];
/// The palette entry an annotation with no colour takes (the readers' default).
pub const DEFAULT_COLOR: &str = "orange";

/// The typed view of a v2 payload; unknown fields are kept in `rest`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Annotation {
    pub id: String,
    pub v: u64,
    pub kind: String,
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<Json>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub merged_from: Vec<String>,
    #[serde(flatten)]
    pub rest: Map<String, Json>,
}

impl Annotation {
    /// The anchor's kind; `pdf-text` for a v1 PDF highlight anchored by its `range`.
    pub fn anchor_kind(&self) -> Option<&str> {
        match self.anchor.as_ref().and_then(|a| a.get("kind")).and_then(Json::as_str) {
            Some(kind) => Some(kind),
            None if self.rest.contains_key("range") => Some("pdf-text"),
            None => None,
        }
    }

    /// The page an annotation starts on (zero-based), where it has one.
    pub fn page(&self) -> Option<i64> {
        let anchor = self.anchor.as_ref();
        anchor
            .and_then(|a| a["pages"].get(0)?["page"].as_i64())
            .or_else(|| anchor.and_then(|a| a["page"].as_i64()))
            .or_else(|| self.rest.get("range").and_then(|r| r["start"]["page"].as_i64()))
    }
}

/// A v1 colour as a palette id: the readers showed yellow as orange.
fn palette_id(color: Option<&str>) -> String {
    match color.map(str::trim) {
        None | Some("") => DEFAULT_COLOR.into(),
        Some("yellow") => DEFAULT_COLOR.into(),
        Some(other) => other.into(),
    }
}

/// A v1 payload as v2 (a v2 payload unchanged): `v`, `kind`, `color` as a palette id, the
/// anchor's `kind`, `tags` and `mergedFrom`. Nothing a reader wrote is removed.
pub fn upgrade(payload: Json) -> Json {
    let Json::Object(mut object) = payload else { return payload };
    if object.get("v").and_then(Json::as_u64) == Some(VERSION) {
        return Json::Object(object);
    }
    let anchor_kind = object.get("anchor").and_then(|a| a.get("kind")).and_then(Json::as_str).map(str::to_string);
    // A PDF anchor of the reader's first form, `{version: 1, pages}`, is pdf-text.
    if anchor_kind.is_none() {
        if let Some(Json::Object(anchor)) = object.get_mut("anchor") {
            if anchor.contains_key("pages") {
                anchor.insert("kind".into(), json!("pdf-text"));
            }
        }
    }
    let kind = match object.get("kind").and_then(Json::as_str) {
        Some(kind) if KINDS.contains(&kind) => kind.to_string(),
        _ if anchor_kind.as_deref() == Some("region") => "region".into(),
        _ => "highlight".into(),
    };
    let color = palette_id(object.get("color").and_then(Json::as_str));
    object.insert("v".into(), json!(VERSION));
    object.insert("kind".into(), json!(kind));
    object.insert("color".into(), json!(color));
    for list in ["tags", "mergedFrom"] {
        if !object.get(list).is_some_and(Json::is_array) {
            object.insert(list.into(), json!([]));
        }
    }
    Json::Object(object)
}

fn number(anchor: &Json, field: &str) -> Result<f64> {
    anchor.get(field).and_then(Json::as_f64).filter(|n| n.is_finite()).ok_or_else(|| format!("The anchor's {field} must be a number"))
}

fn check_anchor(anchor: &Json) -> Result<()> {
    let kind = anchor.get("kind").and_then(Json::as_str).ok_or("An annotation's anchor needs a kind")?;
    match kind {
        "pdf-text" => {
            let pages = anchor.get("pages").and_then(Json::as_array).ok_or("A pdf-text anchor needs pages")?;
            for page in pages {
                if page.get("page").and_then(Json::as_i64).is_none_or(|p| p < 0) {
                    return Err("A pdf-text anchor's page must be a page number".into());
                }
                if page.get("bounds").is_some_and(|b| !b.is_array()) {
                    return Err("A pdf-text anchor's bounds must be a list".into());
                }
            }
        }
        "region" => {
            for field in ["x", "y", "width", "height"] {
                number(anchor, field)?;
            }
            if number(anchor, "width")? < 0.0 || number(anchor, "height")? < 0.0 {
                return Err("A region anchor cannot have a negative size".into());
            }
        }
        "ink" => {
            if !anchor.get("strokes").is_some_and(Json::is_array) {
                return Err("An ink anchor needs strokes".into());
            }
        }
        "text-quote" | "web" => {
            let quoted = anchor.get("quote").and_then(Json::as_str).is_some_and(|q| !q.trim().is_empty());
            if !quoted && !anchor.get("selectors").is_some_and(Json::is_array) {
                return Err("A text-quote anchor needs a quote or selectors".into());
            }
        }
        "time" => {
            let start = number(anchor, "start")?;
            if start < 0.0 || anchor.get("end").and_then(Json::as_f64).is_some_and(|end| end < start) {
                return Err("A time anchor must start at or after 0 and end after it starts".into());
            }
        }
        // A contributed kind: a short lower-case name, kept as written.
        other => {
            if other.is_empty() || other.len() > 64 || !other.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.') {
                return Err(format!("{other:?} is not an anchor kind"));
            }
        }
    }
    Ok(())
}

/// A payload as stored: upgraded to v2 and checked. Refuses what no reader could show.
pub fn validate(payload: Json) -> Result<Annotation> {
    let payload = upgrade(payload);
    if !payload.is_object() {
        return Err("An annotation must be an object".into());
    }
    let annotation: Annotation = serde_json::from_value(payload).map_err(|e| format!("Annotation: {e}"))?;
    if annotation.id.trim().is_empty() || annotation.id.len() > 200 {
        return Err("Annotation is missing an id".into());
    }
    if !KINDS.contains(&annotation.kind.as_str()) {
        return Err(format!("{:?} is not an annotation kind", annotation.kind));
    }
    if annotation.color.trim().is_empty() || annotation.color.len() > 64 {
        return Err("An annotation's colour must name a palette entry".into());
    }
    // An anchor of no kind is a reader's older form (upgrade gives the PDF one its kind): kept.
    if let Some(anchor) = annotation.anchor.as_ref().filter(|a| a.get("kind").is_some()) {
        check_anchor(anchor)?;
    }
    if annotation.tags.iter().chain(&annotation.merged_from).any(|t| t.trim().is_empty()) {
        return Err("An annotation's tags and merged ids cannot be empty".into());
    }
    Ok(annotation)
}

impl Annotation {
    pub fn to_json(&self) -> Json {
        serde_json::to_value(self).unwrap_or(Json::Null)
    }
}

/// Which annotations a bulk change takes: by id, by source, by colour; at least one is given.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    #[serde(default)]
    pub ids: Vec<String>,
    #[serde(default)]
    pub source_ids: Vec<String>,
    #[serde(default)]
    pub from: Option<String>,
}

impl Selection {
    fn sql(&self) -> Result<(String, Vec<String>)> {
        if self.ids.is_empty() && self.source_ids.is_empty() && self.from.is_none() {
            return Err("Name the annotations: ids, sourceIds or a colour".into());
        }
        let mut clauses = Vec::new();
        let mut values = Vec::new();
        let mut list = |column: &str, items: &[String]| {
            if !items.is_empty() {
                clauses.push(format!("{column} IN ({})", vec!["?"; items.len()].join(",")));
                values.extend(items.iter().cloned());
            }
        };
        list("id", &self.ids);
        list("source_id", &self.source_ids);
        if let Some(from) = &self.from {
            clauses.push("color = ?".into());
            values.push(from.clone());
        }
        Ok((clauses.join(" AND "), values))
    }
}

impl Store {
    /// Gives the selected annotations another palette entry (`annotation.recolor`); the count.
    pub fn recolor_annotations(&self, selection: &Selection, to: &str) -> Result<usize> {
        let to = to.trim();
        if to.is_empty() || to.len() > 64 {
            return Err("Recolour to a palette entry".into());
        }
        let (filter, mut values) = selection.sql()?;
        let db = self.db()?;
        let sql = format!(
            "UPDATE annotations SET color = ?, payload = json_set(payload, '$.color', ?), updated_at = ? WHERE json_valid(payload) AND color <> ? AND {filter}"
        );
        let mut all = vec![to.to_string(), to.to_string(), crate::now_ms().to_string(), to.to_string()];
        all.append(&mut values);
        db.execute(&sql, params_from_iter(all)).map_err(e)
    }

    /// The source each selected annotation is on (to tell their views).
    pub fn annotation_sources(&self, ids: &[String]) -> Result<Vec<String>> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let db = self.db()?;
        let mut statement = db
            .prepare(&format!("SELECT DISTINCT source_id FROM annotations WHERE id IN ({})", vec!["?"; ids.len()].join(",")))
            .map_err(e)?;
        statement.query_map(params_from_iter(ids), |r| r.get(0)).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)
    }
}

/// `annotation.query`: annotations across the workspace's sources, filtered.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    /// Palette entry ids.
    #[serde(default)]
    pub colors: Vec<String>,
    /// Words in the quote or the comment (all of them, in any order).
    #[serde(default)]
    pub text: Option<String>,
    /// Tags on the annotation (its `tags`, or a link from it to the tag).
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub kinds: Vec<String>,
    /// Source ids.
    #[serde(default)]
    pub sources: Vec<String>,
    /// `updated` (newest first, the default) or `source` (by source title, then place).
    #[serde(default)]
    pub sort: Option<String>,
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub offset: Option<u32>,
}

/// One annotation found, with its source.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub source_id: String,
    pub source_title: String,
    pub page: Option<i64>,
    pub annotation: Json,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryPage {
    pub items: Vec<Found>,
    pub total: usize,
}

fn escape_like(text: &str) -> String {
    text.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")
}

impl Store {
    /// Annotations matching every filter given (`annotation.query`); trashed sources' are left out.
    pub fn query_annotations(&self, query: &Query) -> Result<QueryPage> {
        let mut clauses = vec!["s.trashed_at IS NULL".to_string()];
        let mut values: Vec<String> = Vec::new();
        let mut list = |column: &str, items: &[String], clauses: &mut Vec<String>, values: &mut Vec<String>| {
            if !items.is_empty() {
                clauses.push(format!("{column} IN ({})", vec!["?"; items.len()].join(",")));
                values.extend(items.iter().cloned());
            }
        };
        list("a.color", &query.colors, &mut clauses, &mut values);
        list("a.kind", &query.kinds, &mut clauses, &mut values);
        list("a.source_id", &query.sources, &mut clauses, &mut values);
        for word in query.text.as_deref().unwrap_or_default().split_whitespace().take(16) {
            clauses.push("(coalesce(json_extract(a.payload, '$.text'), '') LIKE ? ESCAPE '\\' OR coalesce(json_extract(a.payload, '$.comment'), '') LIKE ? ESCAPE '\\')".into());
            let pattern = format!("%{}%", escape_like(word));
            values.push(pattern.clone());
            values.push(pattern);
        }
        if !query.tags.is_empty() {
            let marks = vec!["?"; query.tags.len()].join(",");
            clauses.push(format!(
                "(EXISTS (SELECT 1 FROM json_each(a.payload, '$.tags') t WHERE t.value IN ({marks}))
                  OR EXISTS (SELECT 1 FROM links l WHERE l.from_kind = 'source' AND l.from_id = a.source_id AND l.from_anchor = 'highlight:' || a.id AND l.to_kind = 'tag' AND l.to_id IN ({marks})))"
            ));
            values.extend(query.tags.iter().cloned());
            values.extend(query.tags.iter().cloned());
        }
        let filter = clauses.join(" AND ");
        let db = self.db()?;
        let total: i64 = db
            .query_row(&format!("SELECT count(*) FROM annotations a JOIN sources s ON s.id = a.source_id WHERE json_valid(a.payload) AND {filter}"), params_from_iter(&values), |r| r.get(0))
            .map_err(e)?;
        let order = match query.sort.as_deref() {
            Some("source") => "s.title COLLATE NOCASE, s.id, coalesce(json_extract(a.payload, '$.anchor.pages[0].page'), json_extract(a.payload, '$.range.start.page'), json_extract(a.payload, '$.anchor.start'), 0), coalesce(json_extract(a.payload, '$.range.start.index'), 0), a.id",
            _ => "a.updated_at DESC, a.id",
        };
        let limit = query.limit.unwrap_or(200).clamp(1, 2000);
        let offset = query.offset.unwrap_or(0);
        let mut statement = db
            .prepare(&format!(
                "SELECT a.source_id, coalesce(s.title, ''), a.payload FROM annotations a JOIN sources s ON s.id = a.source_id
                 WHERE json_valid(a.payload) AND {filter} ORDER BY {order} LIMIT {limit} OFFSET {offset}"
            ))
            .map_err(e)?;
        let rows = statement
            .query_map(params_from_iter(&values), |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))
            .map_err(e)?;
        let mut items = Vec::new();
        for row in rows {
            let (source_id, source_title, payload) = row.map_err(e)?;
            let annotation = upgrade(serde_json::from_str(&payload).map_err(e)?);
            let page = serde_json::from_value::<Annotation>(annotation.clone()).ok().and_then(|a| a.page());
            items.push(Found { source_id, source_title, page, annotation });
        }
        Ok(QueryPage { items, total: total as usize })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v1_payloads_read_as_v2_and_keep_what_readers_wrote() {
        // The PDF reader's v1 highlight, anchored by its range, in the colour it showed as orange.
        let pdf = json!({"id":"a","documentId":"h","range":{"start":{"page":2,"index":4},"end":{"page":2,"index":9}},"text":"quote","color":"yellow","createdAt":"t","updatedAt":"t"});
        let a = validate(pdf.clone()).unwrap();
        assert_eq!((a.v, a.kind.as_str(), a.color.as_str(), a.anchor_kind(), a.page()), (2, "highlight", "orange", Some("pdf-text"), Some(2)));
        assert_eq!(a.to_json()["range"], pdf["range"]);
        assert_eq!(a.to_json()["documentId"], "h");
        // Its anchored form gains the pdf-text kind and keeps its pages.
        let anchored = validate(json!({"id":"b","color":"blue","anchor":{"version":1,"pages":[{"page":0,"bounds":[]}]}})).unwrap();
        assert_eq!((anchored.anchor_kind(), anchored.color.as_str()), (Some("pdf-text"), "blue"));
        assert_eq!(anchored.anchor.as_ref().unwrap()["version"], 1);
        // Media and web anchors keep their kinds; a region is a region annotation.
        let region = validate(json!({"id":"c","documentId":"s","anchor":{"kind":"region","x":0.1,"y":0.2,"width":0.3,"height":0.4},"text":"","color":"green","createdAt":1,"updatedAt":1})).unwrap();
        assert_eq!((region.kind.as_str(), region.anchor_kind()), ("region", Some("region")));
        let web = validate(json!({"id":"d","anchor":{"version":1,"kind":"web","selectors":[]},"color":"pink"})).unwrap();
        assert_eq!(web.anchor_kind(), Some("web"));
        // Upgrading twice changes nothing.
        assert_eq!(upgrade(a.to_json()), a.to_json());
    }

    #[test]
    fn v2_payloads_are_checked() {
        let ok = json!({"id":"a","v":2,"kind":"underline","color":"note-blue","anchor":{"kind":"time","start":1.0,"end":2.0},"tags":["method"],"mergedFrom":["x"]});
        let a = validate(ok.clone()).unwrap();
        assert_eq!((a.kind.as_str(), a.tags.clone(), a.merged_from.clone()), ("underline", vec!["method".to_string()], vec!["x".to_string()]));
        let bad = |patch: Json| {
            let mut p = ok.clone();
            p.as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
            validate(p).is_err()
        };
        assert!(bad(json!({"kind":"scribble"})));
        assert!(bad(json!({"anchor":{"kind":"time","start":3.0,"end":2.0}})));
        assert!(bad(json!({"anchor":{"kind":"region","x":0,"y":0,"width":-1,"height":1}})));
        assert!(bad(json!({"anchor":{"kind":"pdf-text","pages":[{"page":-1}]}})));
        assert!(bad(json!({"anchor":{"kind":"text-quote"}})));
        assert!(bad(json!({"anchor":{"kind":"Not A Kind"}})));
        assert!(!bad(json!({"anchor":{"note":"an older reader's own form"}})));
        assert!(bad(json!({"tags":[""]})));
        assert!(bad(json!({"id":""})));
        // A contributed anchor kind is kept as written.
        assert!(!bad(json!({"anchor":{"kind":"org.example.score-bar","bar":12}})));
    }

    #[test]
    fn stored_annotations_keep_kind_and_colour_columns_and_recolour_in_bulk() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let source = store.insert_source(serde_json::from_value(json!({"kind":"reference","title":"T"})).unwrap()).unwrap().id;
        store
            .apply_annotations(&source, &[json!({"id":"a","color":"yellow","range":{"start":{"page":0,"index":0}}}), json!({"id":"b","color":"blue","anchor":{"kind":"region","x":0,"y":0,"width":1,"height":1}})], &[])
            .unwrap();
        let columns = |id: &str| store.db().unwrap().query_row("SELECT kind, color FROM annotations WHERE id = ?", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).unwrap();
        assert_eq!(columns("a"), ("highlight".into(), "orange".into()));
        assert_eq!(columns("b"), ("region".into(), "blue".into()));
        assert!(store.annotations(&source).unwrap().iter().all(|a| a["v"] == 2));
        assert!(store.recolor_annotations(&Selection::default(), "green").is_err());
        let changed = store.recolor_annotations(&Selection { from: Some("orange".into()), ..Default::default() }, "green").unwrap();
        assert_eq!(changed, 1);
        assert_eq!(columns("a").1, "green");
        let read = store.annotations(&source).unwrap();
        assert_eq!(read.iter().find(|a| a["id"] == "a").unwrap()["color"], "green");
        assert_eq!(store.annotation_sources(&["b".into()]).unwrap(), vec![source]);
    }

    #[test]
    fn query_filters_by_colour_text_tags_kinds_and_sources() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path()).unwrap();
        let source = |title: &str| store.insert_source(serde_json::from_value(json!({"kind":"reference","title":title})).unwrap()).unwrap().id;
        let (alpha, beta) = (source("Alpha"), source("Beta"));
        store
            .apply_annotations(&alpha, &[
                json!({"id":"a1","text":"Sampling forty sites","comment":"method","color":"blue","tags":["method"],"range":{"start":{"page":3,"index":0}}}),
                json!({"id":"a2","text":"A 50% rise","color":"orange","range":{"start":{"page":1,"index":0}}}),
            ], &[])
            .unwrap();
        store.apply_annotations(&beta, &[json!({"id":"b1","text":"Forty is enough","color":"blue","anchor":{"kind":"region","x":0,"y":0,"width":1,"height":1}})], &[]).unwrap();
        let ids = |q: Query| store.query_annotations(&q).unwrap().items.into_iter().map(|f| f.annotation["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        let sorted = |mut v: Vec<String>| {
            v.sort();
            v
        };
        assert_eq!(sorted(ids(Query { colors: vec!["blue".into()], ..Default::default() })), ["a1", "b1"]);
        assert_eq!(sorted(ids(Query { text: Some("FORTY".into()), ..Default::default() })), ["a1", "b1"]);
        assert_eq!(ids(Query { text: Some("forty method".into()), ..Default::default() }), ["a1"]);
        assert_eq!(ids(Query { text: Some("50%".into()), ..Default::default() }), ["a2"]);
        assert_eq!(ids(Query { kinds: vec!["region".into()], ..Default::default() }), ["b1"]);
        assert_eq!(ids(Query { tags: vec!["method".into()], ..Default::default() }), ["a1"]);
        assert_eq!(ids(Query { sources: vec![beta.clone()], ..Default::default() }), ["b1"]);
        // By source, then place.
        let page = store.query_annotations(&Query { sort: Some("source".into()), ..Default::default() }).unwrap();
        assert_eq!(page.total, 3);
        assert_eq!(page.items.iter().map(|f| (f.source_title.as_str(), f.annotation["id"].as_str().unwrap(), f.page)).collect::<Vec<_>>(), [("Alpha", "a2", Some(1)), ("Alpha", "a1", Some(3)), ("Beta", "b1", None)]);
        let first = store.query_annotations(&Query { sort: Some("source".into()), limit: Some(1), offset: Some(1), ..Default::default() }).unwrap();
        assert_eq!((first.total, first.items[0].annotation["id"].as_str()), (3, Some("a1")));
        // A tag linked to the highlight counts too.
        store.db().unwrap().execute("INSERT INTO links(owner_kind, owner_id, from_kind, from_id, from_anchor, to_kind, to_id, created_at) VALUES ('source', ?1, 'source', ?1, 'highlight:a2', 'tag', 'growth', 0)", [&alpha]).unwrap();
        assert_eq!(ids(Query { tags: vec!["growth".into()], ..Default::default() }), ["a2"]);
    }
}
