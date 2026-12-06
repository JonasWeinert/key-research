// Cross-references between items (notes, sources and their pages or highlights, canvases,
// workspace records) and the canvases that hold them. Links are rewritten by whoever owns
// them: a note on every save (from its Markdown), a canvas on every save (its cards and
// connectors). Titles are read from the items when links are listed, so a rename follows
// by id; deleting an item drops the links it wrote and marks links to it as broken.
use super::{Result, Store, e, new_id, now_ms};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use std::collections::HashMap;

pub const NOTE: &str = "note";
pub const SOURCE: &str = "source";
pub const CANVAS: &str = "canvas";
pub const RECORD: &str = "record";
// Files in linked folders: `super::linked::FILE`.

/// An item, or a place inside one: `page:3`, `highlight:<id>`, `heading:<slug>`, `node:<id>`.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct ItemRef {
    pub kind: String,
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
}
impl ItemRef {
    pub fn new(kind: &str, id: &str, anchor: Option<&str>) -> Self {
        Self { kind: kind.into(), id: id.into(), anchor: anchor.map(String::from) }
    }
}

/// One link as its owner writes it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct LinkInput {
    pub from: ItemRef,
    pub to: ItemRef,
    pub label: Option<String>,
    pub context: Option<String>,
}

/// One end of a listed link, with what the item is called now.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkEnd {
    pub kind: String,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
    pub title: String,
    /// The source's kind (pdf, web …) or the record's, for an icon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// "p. 4" or the highlighted text, when the link points inside the item.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub anchor_label: Option<String>,
    pub exists: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub id: i64,
    pub from: LinkEnd,
    pub to: LinkEnd,
    /// The canvas a connector was drawn on, when it is not the link's own start.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via: Option<LinkEnd>,
    pub label: Option<String>,
    pub context: Option<String>,
    pub broken: bool,
    pub created_at: i64,
}

/// A note or canvas that uses a highlight, with the words it quotes there.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HighlightUse {
    pub kind: String,
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemLinks {
    pub outgoing: Vec<Link>,
    pub backlinks: Vec<Link>,
}

/// Something a link can point at, as offered by the link picker.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkTarget {
    #[serde(flatten)]
    pub item: ItemRef,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Highlights carry the source's title and their colour.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<i64>,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasSummary {
    pub id: String,
    pub title: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Canvas {
    pub id: String,
    pub title: String,
    pub doc: Json,
    pub created_at: i64,
    pub updated_at: i64,
}

impl Store {
    /// Replaces every link `owner` wrote. Links to items that do not exist are kept, broken.
    pub fn replace_links(&self, owner: &ItemRef, links: &[LinkInput]) -> Result<()> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        write_links(&tx, owner, links)?;
        tx.commit().map_err(e)
    }

    /// A note's links as read from the version saved at `version` (its updated_at); a newer
    /// save writes its own.
    pub fn replace_note_links(&self, note_id: &str, version: i64, links: &[LinkInput]) -> Result<()> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let current: Option<i64> = tx
            .query_row("SELECT updated_at FROM notes WHERE id = ?", [note_id], |r| r.get(0))
            .optional()
            .map_err(e)?;
        if current != Some(version) {
            return Ok(());
        }
        write_links(&tx, &ItemRef::new(NOTE, note_id, None), links)?;
        tx.commit().map_err(e)
    }

    /// What an item links to and what links to it.
    pub fn item_links(&self, kind: &str, id: &str) -> Result<ItemLinks> {
        let db = self.read()?;
        let mut titles = Titles::new(&db);
        let outgoing = query_links(&db, "from_kind = ?1 AND from_id = ?2", kind, id, &mut titles)?;
        let mut backlinks = query_links(&db, "to_kind = ?1 AND to_id = ?2", kind, id, &mut titles)?;
        // A source's own notes quote and mention it all the time; they are not news.
        let own_notes: Vec<String> = if kind == SOURCE {
            let mut statement = db.prepare("SELECT id FROM notes WHERE source_id = ?").map_err(e)?;
            let rows = statement.query_map([id], |r| r.get::<_, String>(0)).map_err(e)?;
            rows.collect::<std::result::Result<_, _>>().map_err(e)?
        } else {
            Vec::new()
        };
        backlinks.retain(|link| {
            !(link.from.kind == kind && link.from.id == id) && !(link.from.kind == NOTE && own_notes.contains(&link.from.id))
        });
        Ok(ItemLinks { outgoing, backlinks })
    }

    /// Where a highlight is used: notes that link to it or quote its words (the source's own
    /// notes included) and canvases that hold it, one entry per note or canvas.
    pub fn highlight_uses(&self, source_id: &str, highlight_id: &str) -> Result<Vec<HighlightUse>> {
        let db = self.read()?;
        let payload: Option<String> = db
            .query_row("SELECT payload FROM annotations WHERE id = ?1 AND source_id = ?2", params![highlight_id, source_id], |r| r.get(0))
            .optional()
            .map_err(e)?;
        let text = payload
            .and_then(|p| serde_json::from_str::<Json>(&p).ok())
            .and_then(|p| p.get("text").and_then(Json::as_str).map(String::from))
            .unwrap_or_default();
        let probe = quote_probe(&text);
        let anchor = format!("highlight:{highlight_id}");
        let encoded = anchor.replace(':', "%3A");
        let mut titles = Titles::new(&db);
        let links = query_links(&db, "to_kind = ?1 AND to_id = ?2 AND broken_at IS NULL", SOURCE, source_id, &mut titles)?;
        let mut uses: Vec<HighlightUse> = Vec::new();
        let push = |uses: &mut Vec<HighlightUse>, item: HighlightUse| {
            if !uses.iter().any(|u| u.kind == item.kind && u.id == item.id) {
                uses.push(item);
            }
        };
        for link in links {
            let quoted = !probe.is_empty() && link.context.as_deref().is_some_and(|c| fold_text(c).contains(&probe));
            if link.to.anchor.as_deref() != Some(anchor.as_str()) && !quoted {
                continue;
            }
            let owner = link.via.as_ref().unwrap_or(&link.from);
            push(&mut uses, HighlightUse { kind: owner.kind.clone(), id: owner.id.clone(), title: owner.title.clone(), context: link.context.clone() });
        }
        let mut statement = db.prepare("SELECT id, title, body FROM notes WHERE source_id = ?1 ORDER BY updated_at DESC").map_err(e)?;
        let rows = statement
            .query_map([source_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))
            .map_err(e)?;
        for row in rows {
            let (id, title, body) = row.map_err(e)?;
            let quoted = !probe.is_empty() && fold_text(&body).contains(&probe);
            if !quoted && !body.contains(&anchor) && !body.contains(&encoded) {
                continue;
            }
            let context = quoted.then(|| text.split_whitespace().collect::<Vec<_>>().join(" "));
            push(&mut uses, HighlightUse { kind: NOTE.into(), id, title: note_title(&title, &body), context });
        }
        Ok(uses)
    }

    /// Items whose title (or a highlight's text) matches, for the link picker. Empty text
    /// lists the most recently edited of each kind.
    pub fn link_targets(&self, text: &str, kinds: &[String], limit: usize) -> Result<Vec<LinkTarget>> {
        let db = self.read()?;
        let pattern = format!("%{}%", text.trim().replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
        let wants = |kind: &str| kinds.is_empty() || kinds.iter().any(|k| k == kind);
        let limit = limit.max(1) as i64;
        let mut out = Vec::new();
        if wants(NOTE) {
            let mut statement = db
                .prepare(
                    "SELECT id, title, body, source_id, updated_at FROM notes
                     WHERE title LIKE ?1 ESCAPE '\\' OR (title = '' AND body LIKE ?1 ESCAPE '\\')
                     ORDER BY updated_at DESC LIMIT ?2",
                )
                .map_err(e)?;
            let rows = statement
                .query_map(params![pattern, limit], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, i64>(4)?))
                })
                .map_err(e)?;
            for row in rows {
                let (id, title, body, source, updated_at) = row.map_err(e)?;
                out.push(LinkTarget {
                    item: ItemRef::new(NOTE, &id, None),
                    title: note_title(&title, &body),
                    detail: source.map(|_| "source note".into()),
                    context: None,
                    color: None,
                    page: None,
                    updated_at,
                });
            }
        }
        if wants(SOURCE) {
            let mut statement = db
                .prepare(
                    "SELECT id, title, kind, updated_at FROM sources
                     WHERE trashed_at IS NULL AND (title LIKE ?1 ESCAPE '\\' OR coalesce(short_title, '') LIKE ?1 ESCAPE '\\' OR creators LIKE ?1 ESCAPE '\\')
                     ORDER BY updated_at DESC LIMIT ?2",
                )
                .map_err(e)?;
            let rows = statement
                .query_map(params![pattern, limit], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?)))
                .map_err(e)?;
            for row in rows {
                let (id, title, kind, updated_at) = row.map_err(e)?;
                out.push(LinkTarget {
                    item: ItemRef::new(SOURCE, &id, None),
                    title: or_untitled(&title, "Untitled"),
                    detail: Some(kind),
                    context: None,
                    color: None,
                    page: None,
                    updated_at,
                });
            }
        }
        if wants(CANVAS) {
            let mut statement = db
                .prepare("SELECT id, title, updated_at FROM canvases WHERE title LIKE ?1 ESCAPE '\\' ORDER BY updated_at DESC LIMIT ?2")
                .map_err(e)?;
            let rows = statement
                .query_map(params![pattern, limit], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))
                .map_err(e)?;
            for row in rows {
                let (id, title, updated_at) = row.map_err(e)?;
                out.push(LinkTarget {
                    item: ItemRef::new(CANVAS, &id, None),
                    title: or_untitled(&title, "Untitled canvas"),
                    detail: None,
                    context: None,
                    color: None,
                    page: None,
                    updated_at,
                });
            }
        }
        if wants(super::linked::FILE) {
            // Files of tracked folders by name; the folder's name shows beside it.
            let mut statement = db
                .prepare(
                    "SELECT f.id, f.name, f.path, d.name, f.mtime FROM linked_files f JOIN linked_folders d ON d.id = f.folder_id
                     WHERE f.missing_at IS NULL AND d.tracked = 1 AND f.name LIKE ?1 ESCAPE '\\'
                     ORDER BY f.mtime DESC LIMIT ?2",
                )
                .map_err(e)?;
            let rows = statement
                .query_map(params![pattern, limit], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?))
                })
                .map_err(e)?;
            for row in rows {
                let (id, name, path, folder, mtime) = row.map_err(e)?;
                let dir = path.rsplit_once('/').map(|(d, _)| format!("{folder}/{d}")).unwrap_or(folder);
                out.push(LinkTarget {
                    item: ItemRef::new(super::linked::FILE, &id, None),
                    detail: Some(super::linked::file_kind(&name).into()),
                    title: name,
                    context: Some(dir),
                    color: None,
                    page: None,
                    updated_at: mtime,
                });
            }
        }
        // Headings of indexed documents (their passages of kind 'heading'): a link to the
        // section. Only when something was typed.
        if wants(super::linked::FILE) && !text.trim().is_empty() {
            let mut statement = db
                .prepare(
                    "SELECT f.id, f.name, c.text, c.section, f.mtime FROM chunks c INDEXED BY chunks_file_headings
                     JOIN linked_files f ON f.id = c.file_id JOIN linked_folders d ON d.id = f.folder_id
                     WHERE c.kind = 'heading' AND c.file_id IS NOT NULL AND f.missing_at IS NULL AND d.tracked = 1 AND c.text LIKE ?1 ESCAPE '\\'
                     ORDER BY f.mtime DESC, c.seq LIMIT ?2",
                )
                .map_err(e)?;
            let rows = statement
                .query_map(params![pattern, limit], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, i64>(4)?))
                })
                .map_err(e)?;
            for row in rows {
                let (id, name, heading, anchor, mtime) = row.map_err(e)?;
                // A document's heading, or a deck's slide.
                let Some(anchor) = anchor.filter(|a| a.starts_with("heading:") || a.starts_with("slide:")) else { continue };
                let detail = if anchor.starts_with("slide:") { "slide" } else { "heading" };
                out.push(LinkTarget {
                    item: ItemRef::new(super::linked::FILE, &id, Some(&anchor)),
                    title: heading,
                    detail: Some(detail.into()),
                    context: Some(name),
                    color: None,
                    page: None,
                    updated_at: mtime,
                });
            }
        }
        // Headings of the library's documents (a source whose file is a Word, OpenDocument or
        // RTF document): a link to the source at that section.
        if wants(SOURCE) && !text.trim().is_empty() {
            let mut statement = db
                .prepare(
                    "SELECT s.id, s.title, c.text, c.section, s.updated_at FROM chunks c INDEXED BY chunks_source_headings
                     JOIN sources s ON s.id = c.source_id
                     WHERE c.kind = 'heading' AND c.source_id IS NOT NULL AND (c.section LIKE 'heading:%' OR c.section LIKE 'slide:%') AND s.trashed_at IS NULL AND c.text LIKE ?1 ESCAPE '\\'
                     ORDER BY s.updated_at DESC, c.seq LIMIT ?2",
                )
                .map_err(e)?;
            let rows = statement
                .query_map(params![pattern, limit], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?))
                })
                .map_err(e)?;
            for row in rows {
                let (id, title, heading, anchor, updated_at) = row.map_err(e)?;
                let detail = if anchor.starts_with("slide:") { "slide" } else { "heading" };
                out.push(LinkTarget {
                    item: ItemRef::new(SOURCE, &id, Some(&anchor)),
                    title: heading,
                    detail: Some(detail.into()),
                    context: Some(or_untitled(title.as_deref().unwrap_or(""), "Untitled")),
                    color: None,
                    page: None,
                    updated_at,
                });
            }
        }
        // Tags and collections only when asked for by kind (the pickers that link to them).
        if kinds.iter().any(|k| k == "tag") {
            let mut statement = db.prepare("SELECT t.value, count(*) FROM sources s, json_each(s.tags) t WHERE s.trashed_at IS NULL AND t.type='text' AND t.value LIKE ?1 ESCAPE '\\' GROUP BY t.value ORDER BY count(*) DESC, t.value LIMIT ?2").map_err(e)?;
            let rows = statement.query_map(params![pattern, limit], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))).map_err(e)?;
            for row in rows {
                let (tag, count) = row.map_err(e)?;
                out.push(LinkTarget { item: ItemRef::new("tag", &tag, None), title: tag, detail: Some(format!("{count} {}", if count == 1 { "source" } else { "sources" })), context: None, color: None, page: None, updated_at: 0 });
            }
        }
        if kinds.iter().any(|k| k == "collection") {
            let mut statement = db.prepare("SELECT c.id, c.name, (SELECT count(*) FROM source_collections sc WHERE sc.collection_id=c.id) FROM collections c WHERE c.name LIKE ?1 ESCAPE '\\' ORDER BY c.position, c.name LIMIT ?2").map_err(e)?;
            let rows = statement.query_map(params![pattern, limit], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))).map_err(e)?;
            for row in rows {
                let (id, name, count) = row.map_err(e)?;
                out.push(LinkTarget { item: ItemRef::new("collection", &id, None), title: name, detail: Some(format!("{count} {}", if count == 1 { "source" } else { "sources" })), context: None, color: None, page: None, updated_at: 0 });
            }
        }
        // People, journals and topics by name; without text only when asked for by kind.
        for kind in [super::graph::PERSON, super::graph::VENUE, super::graph::TOPIC] {
            if !wants(kind) || (text.trim().is_empty() && !kinds.iter().any(|k| k == kind)) {
                continue;
            }
            for (id, title, detail) in Store::graph_targets(&db, &pattern, kind, limit)? {
                out.push(LinkTarget { item: ItemRef::new(kind, &id, None), title, detail: detail.or_else(|| Some(kind.into())), context: None, color: None, page: None, updated_at: 0 });
            }
        }
        // Without text, highlights come only when asked for by name (the most recent first).
        if wants("highlight") && (!text.trim().is_empty() || kinds.iter().any(|k| k == "highlight")) {
            let mut statement = db
                .prepare(
                    "SELECT a.id, a.source_id, a.payload, a.updated_at, s.title FROM annotations a JOIN sources s ON s.id = a.source_id
                     WHERE s.trashed_at IS NULL AND (json_extract(a.payload, '$.text') LIKE ?1 ESCAPE '\\' OR json_extract(a.payload, '$.comment') LIKE ?1 ESCAPE '\\')
                     ORDER BY a.updated_at DESC LIMIT ?2",
                )
                .map_err(e)?;
            let rows = statement
                .query_map(params![pattern, limit], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, String>(4)?))
                })
                .map_err(e)?;
            for row in rows {
                let (id, source, payload, updated_at, source_title) = row.map_err(e)?;
                let payload: Json = serde_json::from_str(&payload).unwrap_or_default();
                let anchor = format!("highlight:{id}");
                out.push(LinkTarget {
                    item: ItemRef::new(SOURCE, &source, Some(&anchor)),
                    title: highlight_text(&payload).unwrap_or_else(|| "Highlight".into()),
                    detail: Some("highlight".into()),
                    context: Some(or_untitled(&source_title, "Untitled")),
                    color: payload.get("color").and_then(Json::as_str).map(String::from),
                    page: highlight_page(&payload),
                    updated_at,
                });
            }
        }
        Ok(out)
    }

    // ── Canvases ────────────────────────────────────────────

    pub fn canvases(&self) -> Result<Vec<CanvasSummary>> {
        let db = self.read()?;
        let mut statement = db.prepare("SELECT id, title, created_at, updated_at FROM canvases ORDER BY updated_at DESC").map_err(e)?;
        statement
            .query_map([], |r| Ok(CanvasSummary { id: r.get(0)?, title: r.get(1)?, created_at: r.get(2)?, updated_at: r.get(3)? }))
            .map_err(e)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(e)
    }

    pub fn canvas(&self, id: &str) -> Result<Option<Canvas>> {
        self.read()?
            .query_row("SELECT id, title, doc, created_at, updated_at FROM canvases WHERE id = ?", [id], read_canvas)
            .optional()
            .map_err(e)
    }

    /// Creates (without an id) or replaces a canvas. `title` or `doc` left out keep what is
    /// stored; a saved `doc` replaces the links the canvas owns with `links(id, doc)`. What a
    /// canvas's cards and connectors link is the canvas plugin's (org.key.canvas, `links.rs`);
    /// the table is shared, since links, search and databases read canvases' titles.
    pub fn save_canvas(&self, id: Option<&str>, title: Option<&str>, doc: Option<&Json>, links: impl FnOnce(&str, &Json) -> Vec<LinkInput>) -> Result<Canvas> {
        let now = now_ms();
        let id = id.map(String::from).unwrap_or_else(new_id);
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        let doc_text = doc.map(Json::to_string);
        tx.execute(
            "INSERT INTO canvases(id, title, doc, created_at, updated_at) VALUES (?1, coalesce(?2, ''), coalesce(?3, '{}'), ?4, ?4)
             ON CONFLICT(id) DO UPDATE SET title = coalesce(?2, title), doc = coalesce(?3, doc), updated_at = ?4",
            params![id, title, doc_text, now],
        )
        .map_err(e)?;
        let canvas = tx
            .query_row("SELECT id, title, doc, created_at, updated_at FROM canvases WHERE id = ?", [&id], read_canvas)
            .map_err(e)?;
        if doc.is_some() {
            write_links(&tx, &ItemRef::new(CANVAS, &id, None), &links(&id, &canvas.doc))?;
        }
        // A canvas that was deleted and comes back (undo) mends the links to it.
        mend_links_to(&tx, CANVAS, &id)?;
        tx.commit().map_err(e)?;
        Ok(canvas)
    }

    pub fn delete_canvas(&self, id: &str) -> Result<()> {
        let db = self.db()?;
        let tx = db.unchecked_transaction().map_err(e)?;
        tx.execute("DELETE FROM canvases WHERE id = ?", [id]).map_err(e)?;
        forget_item(&tx, CANVAS, id)?;
        tx.commit().map_err(e)
    }
}

/// Drops the links an item wrote and marks links to it broken. Used by every delete path.
pub(crate) fn forget_item(db: &Connection, kind: &str, id: &str) -> Result<()> {
    db.execute("DELETE FROM links WHERE owner_kind = ?1 AND owner_id = ?2", params![kind, id]).map_err(e)?;
    db.execute(
        "UPDATE links SET broken_at = ?3 WHERE to_kind = ?1 AND to_id = ?2 AND broken_at IS NULL",
        params![kind, id, now_ms()],
    )
    .map_err(e)?;
    Ok(())
}

pub(crate) fn mend_links_to(db: &Connection, kind: &str, id: &str) -> Result<()> {
    db.execute("UPDATE links SET broken_at = NULL WHERE to_kind = ?1 AND to_id = ?2 AND to_anchor IS NULL AND broken_at IS NOT NULL", params![kind, id])
        .map_err(e)?;
    Ok(())
}

/// Marks links to an item broken while it is away (a linked file that disappeared).
pub(crate) fn break_links_to(db: &Connection, kind: &str, id: &str) -> Result<()> {
    db.execute("UPDATE links SET broken_at = ?3 WHERE to_kind = ?1 AND to_id = ?2 AND broken_at IS NULL", params![kind, id, now_ms()]).map_err(e)?;
    Ok(())
}

/// Links to a source's highlights follow the highlights: broken once one is deleted,
/// whole again if it comes back.
pub(crate) fn sync_highlight_links(db: &Connection, source_id: &str) -> Result<()> {
    let missing = "substr(to_anchor, 11) NOT IN (SELECT id FROM annotations WHERE source_id = ?1)";
    db.execute(
        &format!("UPDATE links SET broken_at = ?2 WHERE to_kind = 'source' AND to_id = ?1 AND to_anchor LIKE 'highlight:%' AND broken_at IS NULL AND {missing}"),
        params![source_id, now_ms()],
    )
    .map_err(e)?;
    db.execute(
        &format!("UPDATE links SET broken_at = NULL WHERE to_kind = 'source' AND to_id = ?1 AND to_anchor LIKE 'highlight:%' AND broken_at IS NOT NULL AND NOT {missing}"),
        params![source_id],
    )
    .map_err(e)?;
    Ok(())
}

pub(crate) fn write_links(db: &Connection, owner: &ItemRef, links: &[LinkInput]) -> Result<()> {
    let now = now_ms();
    let mut prepared = links.to_vec();
    for link in &mut prepared {
        // A source merged into another is linked as the one it became.
        if link.to.kind == SOURCE {
            link.to.id = crate::journal::resolve_source(db, &link.to.id)?;
        }
        if link.from.kind == SOURCE {
            link.from.id = crate::journal::resolve_source(db, &link.from.id)?;
        }
    }
    // Keep the links that are already there as they are (same place, same ends): a row that
    // many others point back at gains one link, not a rewrite of all of them.
    type Stored = (String, String, Option<String>, String, String, Option<String>, Option<String>, Option<String>);
    let mut stored: std::collections::HashMap<i64, (i64, Stored)> = std::collections::HashMap::new();
    {
        let mut read = db
            .prepare_cached("SELECT seq,id,from_kind,from_id,from_anchor,to_kind,to_id,to_anchor,label,context FROM links WHERE owner_kind = ?1 AND owner_id = ?2")
            .map_err(e)?;
        let mut rows = read.query(params![owner.kind, owner.id]).map_err(e)?;
        while let Some(r) = rows.next().map_err(e)? {
            let seq: i64 = r.get(0).map_err(e)?;
            let link: Stored = (r.get(2).map_err(e)?, r.get(3).map_err(e)?, r.get(4).map_err(e)?, r.get(5).map_err(e)?, r.get(6).map_err(e)?, r.get(7).map_err(e)?, r.get(8).map_err(e)?, r.get(9).map_err(e)?);
            // Two links at one place (never written so) are both rewritten.
            if stored.insert(seq, (r.get(1).map_err(e)?, link)).is_some() {
                stored.insert(seq, (-1, Default::default()));
            }
        }
    }
    let mut fresh: Vec<(usize, &LinkInput)> = Vec::new();
    for (seq, link) in prepared.iter().enumerate() {
        let wanted: Stored = (link.from.kind.clone(), link.from.id.clone(), link.from.anchor.clone(), link.to.kind.clone(), link.to.id.clone(), link.to.anchor.clone(), link.label.clone(), link.context.clone());
        match stored.get(&(seq as i64)) {
            Some((id, old)) if *id >= 0 && *old == wanted => { stored.remove(&(seq as i64)); }
            _ => fresh.push((seq, link)),
        }
    }
    if stored.values().any(|(id, _)| *id < 0) {
        db.prepare_cached("DELETE FROM links WHERE owner_kind = ?1 AND owner_id = ?2").map_err(e)?.execute(params![owner.kind, owner.id]).map_err(e)?;
        fresh = prepared.iter().enumerate().collect();
    } else if !stored.is_empty() {
        let ids = serde_json::to_string(&stored.values().map(|(id, _)| *id).collect::<Vec<_>>()).map_err(e)?;
        db.prepare_cached("DELETE FROM links WHERE id IN (SELECT value FROM json_each(?1))").map_err(e)?.execute([ids]).map_err(e)?;
    }
    let resolved = if owner.kind == "row" {
        Some(link_ends_exist(db, &fresh.iter().map(|(_, link)| link.to.clone()).collect::<Vec<_>>())?)
    } else {
        None
    };
    let count = i64::try_from(fresh.len()).map_err(e)?;
    let first_id = if count == 0 {
        0
    } else {
        db.prepare_cached("UPDATE link_id_counter SET next_id=next_id+?1 WHERE id=1 RETURNING next_id-?1")
            .map_err(e)?
            .query_row([count], |r| r.get::<_, i64>(0))
            .map_err(e)?
    };
    let mut insert = db
        .prepare_cached(
            "INSERT INTO links(id, owner_kind, owner_id, from_kind, from_id, from_anchor, to_kind, to_id, to_anchor, label, context, seq, broken_at, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        )
        .map_err(e)?;
    for (n, (seq, link)) in fresh.iter().enumerate() {
        let (seq, link) = (*seq, *link);
        let exists = match &resolved {
            Some(ends) => ends[n],
            None => target_exists(db, &link.to)?,
        };
        let broken = (!exists).then_some(now);
        insert
            .execute(params![
                first_id + n as i64,
                owner.kind,
                owner.id,
                link.from.kind,
                link.from.id,
                link.from.anchor,
                link.to.kind,
                link.to.id,
                link.to.anchor,
                link.label,
                link.context,
                seq as i64,
                broken,
                now
            ])
            .map_err(e)?;
    }
    Ok(())
}

/// Adds `links` after an owner's `first_seq` links, leaving those as they are (a row that others
/// keep pointing back at). `owner_part` is what each new link's `owner_part` says.
pub(crate) fn append_links(db: &Connection, owner: &ItemRef, first_seq: usize, links: &[LinkInput], owner_part: Option<&str>) -> Result<()> {
    if links.is_empty() {
        return Ok(());
    }
    let now = now_ms();
    let exists = link_ends_exist(db, &links.iter().map(|link| link.to.clone()).collect::<Vec<_>>())?;
    let count = i64::try_from(links.len()).map_err(e)?;
    let first_id = db
        .prepare_cached("UPDATE link_id_counter SET next_id=next_id+?1 WHERE id=1 RETURNING next_id-?1")
        .map_err(e)?
        .query_row([count], |r| r.get::<_, i64>(0))
        .map_err(e)?;
    let mut insert = db
        .prepare_cached(
            "INSERT INTO links(id, owner_kind, owner_id, from_kind, from_id, from_anchor, to_kind, to_id, to_anchor, label, context, seq, broken_at, created_at, owner_part)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        )
        .map_err(e)?;
    for (n, link) in links.iter().enumerate() {
        insert
            .execute(params![
                first_id + n as i64,
                owner.kind,
                owner.id,
                link.from.kind,
                link.from.id,
                link.from.anchor,
                link.to.kind,
                link.to.id,
                link.to.anchor,
                link.label,
                link.context,
                (first_seq + n) as i64,
                (!exists[n]).then_some(now),
                now,
                owner_part
            ])
            .map_err(e)?;
    }
    Ok(())
}

fn target_exists(db: &Connection, item: &ItemRef) -> Result<bool> {
    if item.kind == RECORD {
        if let Some(row) = item.anchor.as_deref().and_then(|a| a.strip_prefix("row:")) {
            return db.query_row("SELECT EXISTS(SELECT 1 FROM db_rows WHERE database_id=?1 AND id=?2)", params![item.id,row], |r|r.get(0)).map_err(e);
        }
    }
    let table = match item.kind.as_str() {
        NOTE => "notes",
        SOURCE => "sources",
        CANVAS => "canvases",
        super::graph::PERSON => "people",
        super::graph::VENUE => "venues",
        super::graph::TOPIC => "topics",
        super::linked::FILE => {
            return db
                .query_row("SELECT EXISTS(SELECT 1 FROM linked_files WHERE id = ? AND missing_at IS NULL)", [&item.id], |r| r.get(0))
                .map_err(e);
        }
        // Records live in the workspace's other database; the host checks those.
        _ => return Ok(true),
    };
    let exists: bool = db
        .query_row(&format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id = ?)"), [&item.id], |r| r.get(0))
        .map_err(e)?;
    if !exists {
        return Ok(false);
    }
    match item.anchor.as_deref().and_then(|a| a.strip_prefix("highlight:")) {
        Some(highlight) if item.kind == SOURCE => db
            .query_row("SELECT EXISTS(SELECT 1 FROM annotations WHERE id = ?1 AND source_id = ?2)", params![highlight, item.id], |r| r.get(0))
            .map_err(e),
        _ => Ok(true),
    }
}

fn query_links(
    db: &Connection,
    filter: &str,
    kind: &str,
    id: &str,
    titles: &mut Titles,
) -> Result<Vec<Link>> {
    Ok(query_link_records(db, filter, kind, id, titles)?
        .into_iter()
        .map(|(link, _)| link)
        .collect())
}
fn query_link_records(
    db: &Connection,
    filter: &str,
    kind: &str,
    id: &str,
    titles: &mut Titles,
) -> Result<Vec<(Link, Option<String>)>> {
    let mut statement = db.prepare(&format!(
        "SELECT l.id,l.owner_kind,l.owner_id,l.from_kind,l.from_id,l.from_anchor,l.to_kind,l.to_id,l.to_anchor,l.label,l.context,l.broken_at,l.created_at,l.owner_part,l.seq,r.cells,r.subject_kind,r.subject_id,d.schema
         FROM links l LEFT JOIN db_rows r ON l.owner_kind='row' AND r.id=l.owner_id
         LEFT JOIN db_databases d ON d.id=r.database_id
         WHERE {filter} ORDER BY l.owner_kind,l.owner_id,l.seq"
    )).map_err(e)?;
    let rows = statement
        .query_map(params![kind, id], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                ItemRef {
                    kind: r.get(1)?,
                    id: r.get(2)?,
                    anchor: None,
                },
                ItemRef {
                    kind: r.get(3)?,
                    id: r.get(4)?,
                    anchor: r.get(5)?,
                },
                ItemRef {
                    kind: r.get(6)?,
                    id: r.get(7)?,
                    anchor: r.get(8)?,
                },
                r.get::<_, Option<String>>(9)?,
                r.get::<_, Option<String>>(10)?,
                r.get::<_, Option<i64>>(11)?,
                r.get::<_, i64>(12)?,
                r.get::<_, Option<String>>(13)?,
                r.get::<_, i64>(14)?,
                r.get::<_, Option<String>>(15)?,
                r.get::<_, Option<String>>(16)?,
                r.get::<_, Option<String>>(17)?,
                r.get::<_, Option<String>>(18)?,
            ))
        })
        .map_err(e)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(e)?;
    let mut links = Vec::with_capacity(rows.len());
    let mut schemas = HashMap::<String, crate::databases::Schema>::new();
    let mut cells_by_row = HashMap::<String, Json>::new();
    let mut canonical = HashMap::<String, String>::new();
    let mut consumed = HashMap::<(String, ItemRef, String), usize>::new();
    for (
        id,
        owner,
        from,
        to,
        mut label,
        context,
        broken_at,
        created_at,
        column_id,
        seq,
        cells,
        subject_kind,
        subject_id,
        schema,
    ) in rows
    {
        let mut active_column = None;
        if owner.kind == "row" {
            let (Some(cells), Some(schema)) = (cells, schema) else {
                continue;
            };
            if !schemas.contains_key(&from.id) {
                schemas.insert(from.id.clone(), serde_json::from_str(&schema).map_err(e)?);
            }
            if !cells_by_row.contains_key(&owner.id) {
                cells_by_row.insert(owner.id.clone(), serde_json::from_str(&cells).map_err(e)?);
            }
            let schema = &schemas[&from.id];
            let cells = &cells_by_row[&owner.id];
            // Legacy links have no column id. Match them to currently active cells,
            // consuming duplicate references once per column, so deleted columns are hidden.
            if seq == 0 && subject_kind.is_some() && subject_id.is_some() && column_id.is_none() {
                let mut subject = ItemRef {
                    kind: subject_kind.unwrap(),
                    id: subject_id.unwrap(),
                    anchor: None,
                };
                if subject.kind == SOURCE {
                    if !canonical.contains_key(&subject.id) {
                        canonical.insert(
                            subject.id.clone(),
                            crate::journal::resolve_source(db, &subject.id)?,
                        );
                    }
                    subject.id = canonical[&subject.id].clone();
                }
                if subject != to {
                    continue;
                }
                label = Some("Subject".into());
                active_column = None;
            } else {
                let mut candidates = Vec::new();
                // Relation values, and links attached to any column (`$links`).
                for column in schema.columns.iter() {
                    if column_id
                        .as_ref()
                        .is_some_and(|part| part != &format!("{}/{}", from.id, column.id))
                    {
                        continue;
                    }
                    let mut matches = 0;
                    let own = if column.kind == "relation" { cells.get(&column.id).and_then(Json::as_array) } else { None };
                    let attached = cells.get(crate::databases::CELL_LINKS).and_then(|l| l.get(&column.id)).and_then(Json::as_array);
                    if own.is_some() || attached.is_some() {
                        for value in own.into_iter().flatten().chain(attached.into_iter().flatten()) {
                            let Ok(mut item) = serde_json::from_value::<ItemRef>(value.clone())
                            else {
                                continue;
                            };
                            if item.kind == SOURCE && item.id != to.id {
                                if !canonical.contains_key(&item.id) {
                                    canonical.insert(
                                        item.id.clone(),
                                        crate::journal::resolve_source(db, &item.id)?,
                                    );
                                }
                                item.id = canonical[&item.id].clone();
                            }
                            if item == to {
                                matches += 1;
                            }
                        }
                    }
                    let key = (owner.id.clone(), to.clone(), column.id.clone());
                    if consumed.get(&key).copied().unwrap_or(0) < matches {
                        candidates.push((column, key));
                    }
                }
                let selected = candidates
                    .iter()
                    .position(|(column, _)| label.as_deref() == Some(&column.name))
                    .or_else(|| (!candidates.is_empty()).then_some(0));
                let Some(selected) = selected else { continue };
                let (column, key) = &candidates[selected];
                *consumed.entry(key.clone()).or_default() += 1;
                label = Some(column.name.clone());
                active_column = Some(column.id.clone());
            }
        }
        let via = (owner.kind != "row" && (owner.kind != from.kind || owner.id != from.id))
            .then(|| titles.end(&owner, None))
            .transpose()?;
        let from = titles.end(&from, None)?;
        let to = titles.end(&to, label.as_deref())?;
        let broken = broken_at.is_some() || !to.exists;
        links.push((
            Link {
                id,
                from,
                to,
                via,
                label,
                context,
                broken,
                created_at,
            },
            active_column,
        ));
    }
    Ok(links)
}

/// Looks items up once per listing.
struct Titles<'a> {
    db: &'a Connection,
    seen: HashMap<(String, String), Option<(String, Option<String>)>>,
}
impl<'a> Titles<'a> {
    fn new(db: &'a Connection) -> Self {
        Self { db, seen: HashMap::new() }
    }

    fn end(&mut self, item: &ItemRef, label: Option<&str>) -> Result<LinkEnd> {
        let key = (item.kind.clone(), item.id.clone());
        if !self.seen.contains_key(&key) {
            let found = lookup(self.db, &item.kind, &item.id)?;
            self.seen.insert(key.clone(), found);
        }
        let found = self.seen[&key].clone();
        let unknown = item.kind == RECORD;
        let (title, detail) = found.clone().unwrap_or_else(|| (label.filter(|l| !l.trim().is_empty()).unwrap_or("Missing item").to_string(), None));
        let (anchor_label, anchor_exists) = anchor_label(self.db, item)?;
        Ok(LinkEnd {
            kind: item.kind.clone(),
            id: item.id.clone(),
            anchor: item.anchor.clone(),
            title,
            detail,
            anchor_label,
            exists: (found.is_some() || unknown) && anchor_exists,
        })
    }
}

fn lookup(db: &Connection, kind: &str, id: &str) -> Result<Option<(String, Option<String>)>> {
    match kind {
        NOTE => db
            .query_row("SELECT title, body FROM notes WHERE id = ?", [id], |r| Ok(note_title(&r.get::<_, String>(0)?, &r.get::<_, String>(1)?)))
            .optional()
            .map(|t| t.map(|t| (t, None)))
            .map_err(e),
        SOURCE => db
            .query_row("SELECT title, kind FROM sources WHERE id = ?", [id], |r| {
                Ok((or_untitled(&r.get::<_, String>(0)?, "Untitled"), Some(r.get::<_, String>(1)?)))
            })
            .optional()
            .map_err(e),
        CANVAS => db
            .query_row("SELECT title FROM canvases WHERE id = ?", [id], |r| Ok((or_untitled(&r.get::<_, String>(0)?, "Untitled canvas"), None)))
            .optional()
            .map_err(e),
        super::graph::PERSON => db
            .query_row("SELECT name FROM people WHERE id = ?", [id], |r| Ok((r.get::<_, String>(0)?, Some(super::graph::PERSON.to_string()))))
            .optional()
            .map_err(e),
        super::graph::VENUE => db
            .query_row("SELECT name, type FROM venues WHERE id = ?", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)))
            .optional()
            .map_err(e),
        super::graph::TOPIC => db
            .query_row("SELECT name, level FROM topics WHERE id = ?", [id], |r| Ok((r.get::<_, String>(0)?, Some(r.get::<_, String>(1)?))))
            .optional()
            .map_err(e),
        // A file that disappeared reads as missing, under the link's own text.
        super::linked::FILE => db
            .query_row("SELECT name FROM linked_files WHERE id = ? AND missing_at IS NULL", [id], |r| {
                let name: String = r.get(0)?;
                Ok((name.clone(), Some(super::linked::file_kind(&name).to_string())))
            })
            .optional()
            .map_err(e),
        _ => Ok(None),
    }
}

fn anchor_label(db: &Connection, item: &ItemRef) -> Result<(Option<String>, bool)> {
    let Some(anchor) = item.anchor.as_deref() else { return Ok((None, true)) };
    if item.kind == RECORD {
        if let Some(row_id) = anchor.strip_prefix("row:") {
            let found: Option<(String,String)> = db.query_row("SELECT d.schema,r.cells FROM db_rows r JOIN db_databases d ON d.id=r.database_id WHERE r.database_id=?1 AND r.id=?2", params![item.id,row_id], |r| Ok((r.get(0)?,r.get(1)?))).optional().map_err(e)?;
            return match found {
                Some((schema,cells)) => {
                    let schema: crate::databases::Schema = serde_json::from_str(&schema).map_err(e)?;
                    let cells: Json = serde_json::from_str(&cells).map_err(e)?;
                    let title = cells.get(&schema.title_column).and_then(Json::as_str).filter(|s| !s.trim().is_empty()).unwrap_or("Untitled row");
                    Ok((Some(title.into()),true))
                },
                None => Ok((Some("Missing row".into()),false)),
            };
        }
    }
    if let Some(page) = anchor.strip_prefix("page:").and_then(|p| p.parse::<i64>().ok()) {
        return Ok((Some(format!("p. {}", page + 1)), true));
    }
    if let Some(highlight) = anchor.strip_prefix("highlight:") {
        let payload: Option<String> = db
            .query_row("SELECT payload FROM annotations WHERE id = ?", [highlight], |r| r.get(0))
            .optional()
            .map_err(e)?;
        let payload = payload.and_then(|p| serde_json::from_str::<Json>(&p).ok());
        return Ok((Some(payload.as_ref().and_then(highlight_text).unwrap_or_else(|| "Highlight".into())), payload.is_some()));
    }
    if let Some(heading) = anchor.strip_prefix("heading:").or_else(|| anchor.strip_prefix("slide:")) {
        // A document's heading (a deck's slide title) reads as it is written, once it is indexed.
        let query = match item.kind.as_str() {
            super::linked::FILE => Some("SELECT text FROM chunks INDEXED BY chunks_file_headings WHERE file_id = ?1 AND kind = 'heading' AND section = ?2 LIMIT 1"),
            SOURCE => Some("SELECT text FROM chunks INDEXED BY chunks_source_headings WHERE source_id = ?1 AND kind = 'heading' AND source_id IS NOT NULL AND section = ?2 LIMIT 1"),
            _ => None,
        };
        if let Some(query) = query {
            let text: Option<String> = db.query_row(query, params![item.id, anchor], |r| r.get(0)).optional().map_err(e)?;
            if let Some(text) = text {
                return Ok((Some(text), true));
            }
        }
        // Before then: the slug as words, or the slide.
        return Ok((Some(if anchor.starts_with("slide:") { "Slide".to_string() } else { heading.replace('-', " ") }), true));
    }
    Ok((None, true))
}

fn read_canvas(r: &rusqlite::Row) -> rusqlite::Result<Canvas> {
    let doc: String = r.get(2)?;
    Ok(Canvas { id: r.get(0)?, title: r.get(1)?, doc: serde_json::from_str(&doc).unwrap_or_else(|_| Json::Object(Default::default())), created_at: r.get(3)?, updated_at: r.get(4)? })
}

fn or_untitled(title: &str, fallback: &str) -> String {
    let title = title.trim();
    if title.is_empty() { fallback.into() } else { title.into() }
}

/// A note's title, or its first line of text when it has none.
pub fn note_title(title: &str, body: &str) -> String {
    if !title.trim().is_empty() {
        return title.trim().into();
    }
    let line = body
        .lines()
        .map(|l| l.trim().trim_start_matches(['#', '>', '-', '*', ' ']).trim())
        .find(|l| !l.is_empty() && !l.starts_with("```"))
        .unwrap_or("");
    let line: String = line.chars().take(80).collect();
    if line.is_empty() { "Untitled note".into() } else { line }
}

/// Lower case, quotes and markup dropped, whitespace as single spaces: how a quote is compared.
fn fold_text(text: &str) -> String {
    let kept: String = text.chars().filter(|c| !matches!(c, '“' | '”' | '"' | '‘' | '’' | '*' | '_' | '`' | '\\')).collect();
    kept.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// The opening words of a highlight: enough to recognise a quote of it, short enough to survive
/// a trimmed or lightly edited quote. Empty for passages too short to tell apart.
fn quote_probe(text: &str) -> String {
    let folded = fold_text(text);
    if folded.chars().count() < 12 { String::new() } else { folded.chars().take(48).collect::<String>().trim_end().to_string() }
}

fn highlight_text(payload: &Json) -> Option<String> {
    let text = ["text", "comment"].iter().find_map(|k| payload.get(*k).and_then(Json::as_str).filter(|t| !t.trim().is_empty()))?;
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    Some(if text.chars().count() > 120 { format!("{}…", text.chars().take(119).collect::<String>()) } else { text })
}

fn highlight_page(payload: &Json) -> Option<i64> {
    payload
        .pointer("/anchor/pages/0/page")
        .or_else(|| payload.pointer("/range/start/page"))
        .and_then(Json::as_i64)
}

impl Store {
    /// Resolves a batch in one query. Workspace record titles are supplied by the host,
    /// which owns that separate database; row anchors are resolved here.
    pub fn resolve_item_refs(&self, refs: &[ItemRef]) -> Result<Vec<LinkEnd>> {
        let db = self.read()?;
        resolve_item_refs_in(&db, refs)
    }

    /// Resolve workspace records using the same record list supplied to `find` by the host.
    pub fn resolve_item_refs_with_records(
        &self,
        refs: &[ItemRef],
        records: &[crate::find::PageRecord],
    ) -> Result<Vec<LinkEnd>> {
        let mut ends = self.resolve_item_refs(refs)?;
        let records: HashMap<_, _> = records
            .iter()
            .map(|record| (record.id.as_str(), record))
            .collect();
        for end in &mut ends {
            if end.kind == RECORD {
                if let Some(record) = records.get(end.id.as_str()) {
                    end.title = or_untitled(&record.title, "Untitled");
                    end.detail = Some(record.kind.clone());
                } else {
                    end.exists = false;
                }
            }
        }
        Ok(ends)
    }
}

/// Whether each end exists, as `resolve_item_refs_in` would say, without its titles: a
/// database row is looked up directly (a big paste names thousands), anything else resolved.
fn link_ends_exist(db: &Connection, refs: &[ItemRef]) -> Result<Vec<bool>> {
    fn row_of(r: &ItemRef) -> Option<&str> {
        (r.kind == RECORD).then(|| r.anchor.as_deref().and_then(|a| a.strip_prefix("row:"))).flatten()
    }
    let others: Vec<ItemRef> = refs.iter().filter(|r| row_of(r).is_none()).cloned().collect();
    let mut others = resolve_item_refs_in(db, &others)?.into_iter().map(|end| end.exists);
    let mut row = db.prepare_cached("SELECT 1 FROM db_rows WHERE database_id=?1 AND id=?2").map_err(e)?;
    refs.iter()
        .map(|r| match row_of(r) {
            Some(id) => row.exists(params![r.id, id]).map_err(e),
            None => Ok(others.next().unwrap_or(false)),
        })
        .collect()
}

pub(crate) fn resolve_item_refs_in(db: &Connection, refs: &[ItemRef]) -> Result<Vec<LinkEnd>> {
    if refs.is_empty() {
        return Ok(Vec::new());
    }
    let encoded = serde_json::to_string(refs).map_err(e)?;
    let mut stmt = db.prepare_cached(
        "SELECT j.value, s.title, s.kind, n.title, n.body, c.title, p.name, v.name, v.type, t.name, t.level, f.name,
                r.cells, d.schema, a.payload,
                CASE WHEN json_extract(j.value,'$.kind')='source' THEN (SELECT text FROM chunks WHERE source_id=s.id AND kind='heading' AND section=json_extract(j.value,'$.anchor') LIMIT 1)
                     WHEN json_extract(j.value,'$.kind')='file' THEN (SELECT text FROM chunks WHERE file_id=f.id AND kind='heading' AND section=json_extract(j.value,'$.anchor') LIMIT 1) END,
                co.name,
                CASE WHEN json_extract(j.value,'$.kind')='tag' THEN (SELECT count(*) FROM sources ts, json_each(ts.tags) tt WHERE ts.trashed_at IS NULL AND tt.value=json_extract(j.value,'$.id')) END
         FROM json_each(?1) j
         LEFT JOIN collections co ON json_extract(j.value,'$.kind')='collection' AND co.id=json_extract(j.value,'$.id')
         LEFT JOIN sources s ON json_extract(j.value,'$.kind')='source' AND s.id=json_extract(j.value,'$.id') AND s.trashed_at IS NULL
         LEFT JOIN notes n ON json_extract(j.value,'$.kind')='note' AND n.id=json_extract(j.value,'$.id')
         LEFT JOIN canvases c ON json_extract(j.value,'$.kind')='canvas' AND c.id=json_extract(j.value,'$.id')
         LEFT JOIN people p ON json_extract(j.value,'$.kind')='person' AND p.id=json_extract(j.value,'$.id')
         LEFT JOIN venues v ON json_extract(j.value,'$.kind')='venue' AND v.id=json_extract(j.value,'$.id')
         LEFT JOIN topics t ON json_extract(j.value,'$.kind')='topic' AND t.id=json_extract(j.value,'$.id')
         LEFT JOIN linked_files f ON json_extract(j.value,'$.kind')='file' AND f.id=json_extract(j.value,'$.id') AND f.missing_at IS NULL
         LEFT JOIN db_rows r ON json_extract(j.value,'$.kind')='record' AND r.database_id=json_extract(j.value,'$.id') AND r.id=substr(json_extract(j.value,'$.anchor'),5) AND json_extract(j.value,'$.anchor') LIKE 'row:%'
         LEFT JOIN db_databases d ON d.id=r.database_id
         LEFT JOIN annotations a ON json_extract(j.value,'$.kind')='source' AND a.source_id=s.id AND a.id=substr(json_extract(j.value,'$.anchor'),11) AND json_extract(j.value,'$.anchor') LIKE 'highlight:%'
         ORDER BY CAST(j.key AS INTEGER)") .map_err(e)?;
    let mut rows = stmt.query([encoded]).map_err(e)?;
    let mut out = Vec::with_capacity(refs.len());
    while let Some(r) = rows.next().map_err(e)? {
        let item: ItemRef = serde_json::from_str(&r.get::<_, String>(0).map_err(e)?).map_err(e)?;
        let get = |i| r.get::<_, Option<String>>(i).map_err(e);
        let source = get(1)?;
        let source_kind = get(2)?;
        let note = get(3)?;
        let body = get(4)?;
        let canvas = get(5)?;
        let person = get(6)?;
        let venue = get(7)?;
        let venue_type = get(8)?;
        let topic = get(9)?;
        let topic_level = get(10)?;
        let file = get(11)?;
        let found = match item.kind.as_str() {
            SOURCE => source.map(|s| (or_untitled(&s, "Untitled"), source_kind)),
            NOTE => note.map(|s| (note_title(&s, body.as_deref().unwrap_or("")), None)),
            CANVAS => canvas.map(|s| (or_untitled(&s, "Untitled canvas"), None)),
            super::graph::PERSON => person.map(|s| (s, Some("person".into()))),
            super::graph::VENUE => venue.map(|s| (s, venue_type)),
            super::graph::TOPIC => topic.map(|s| (s, topic_level)),
            "collection" => get(16)?.map(|s| (s, Some("collection".into()))),
            "tag" => r.get::<_, Option<i64>>(17).map_err(e)?.filter(|n| *n > 0).map(|_| (item.id.clone(), Some("tag".into()))),
            super::linked::FILE => file.map(|s| {
                let detail = Some(super::linked::file_kind(&s).to_string());
                (s, detail)
            }),
            _ => None,
        };
        let mut exists = found.is_some() || item.kind == RECORD;
        let (title, detail) = found.unwrap_or_else(|| ("Missing item".into(), None));
        let mut label = None;
        if let Some(anchor) = item.anchor.as_deref() {
            if item.kind == RECORD && anchor.starts_with("row:") {
                match (get(12)?, get(13)?) {
                    (Some(cells), Some(schema)) => {
                        let schema: crate::databases::Schema =
                            serde_json::from_str(&schema).map_err(e)?;
                        let cells: Json = serde_json::from_str(&cells).map_err(e)?;
                        label = Some(
                            cells
                                .get(&schema.title_column)
                                .and_then(Json::as_str)
                                .filter(|s| !s.trim().is_empty())
                                .unwrap_or("Untitled row")
                                .to_string(),
                        );
                    }
                    _ => {
                        label = Some("Missing row".into());
                        exists = false;
                    }
                }
            } else if let Some(page) = anchor
                .strip_prefix("page:")
                .and_then(|p| p.parse::<i64>().ok())
            {
                label = Some(format!("p. {}", page + 1));
            } else if anchor.starts_with("highlight:") && item.kind == SOURCE {
                let payload = get(14)?.and_then(|s| serde_json::from_str::<Json>(&s).ok());
                exists &= payload.is_some();
                label = Some(
                    payload
                        .as_ref()
                        .and_then(highlight_text)
                        .unwrap_or_else(|| "Highlight".into()),
                );
            } else if let Some(heading) = anchor
                .strip_prefix("heading:")
                .or_else(|| anchor.strip_prefix("slide:"))
            {
                label = Some(get(15)?.unwrap_or_else(|| {
                    if anchor.starts_with("slide:") {
                        "Slide".into()
                    } else {
                        heading.replace('-', " ")
                    }
                }));
            }
        }
        out.push(LinkEnd {
            kind: item.kind,
            id: item.id,
            anchor: item.anchor,
            title,
            detail,
            anchor_label: label,
            exists,
        });
    }
    Ok(out)
}

/// Points every link to highlight `from` (on source `from_source`) at highlight `to` on
/// `to_source` instead: the links table and the Markdown of the notes that write them
/// (`key://source/<id>#highlight:<id>` mentions and ```quote fences). The journal sees the rows
/// it changes through `recorder`, so the merge or move that calls this is undone with them.
pub(crate) fn rewrite_highlight(db: &Connection, recorder: &mut crate::journal::Recorder, from_source: &str, from: &str, to_source: &str, to: &str) -> Result<()> {
    let (old_anchor, new_anchor) = (format!("highlight:{from}"), format!("highlight:{to}"));
    let links: Vec<String> = {
        let mut statement = db.prepare("SELECT id FROM links WHERE to_kind = 'source' AND to_id = ?1 AND to_anchor = ?2").map_err(e)?;
        statement.query_map(params![from_source, old_anchor], |r| r.get::<_, i64>(0)).map_err(e)?.map(|r| r.map(|id| id.to_string())).collect::<std::result::Result<_, _>>().map_err(e)?
    };
    let notes: Vec<(String, String)> = {
        let mut statement = db.prepare("SELECT id, body FROM notes WHERE instr(body, ?1) > 0").map_err(e)?;
        statement.query_map([from], |r| Ok((r.get(0)?, r.get(1)?))).map_err(e)?.collect::<std::result::Result<_, _>>().map_err(e)?
    };
    let rewritten: Vec<(String, String)> = notes.into_iter().filter_map(|(id, body)| rewrite_note(&body, from_source, from, to_source, to).map(|b| (id, b))).collect();
    recorder.watch_in(db, "links", "id", &links)?;
    recorder.watch_in(db, "notes", "id", &rewritten.iter().map(|(id, _)| id.clone()).collect::<Vec<_>>())?;
    db.execute(
        "UPDATE links SET to_id = ?3, to_anchor = ?4, broken_at = NULL WHERE to_kind = 'source' AND to_id = ?1 AND to_anchor = ?2",
        params![from_source, old_anchor, to_source, new_anchor],
    )
    .map_err(e)?;
    let now = now_ms();
    for (id, body) in rewritten {
        db.execute("UPDATE notes SET body = ?2, updated_at = ?3, indexed_at = NULL WHERE id = ?1", params![id, body, now]).map_err(e)?;
    }
    Ok(())
}

/// A note's Markdown with its references to highlight `from` turned to `to`; `None` when it has none.
fn rewrite_note(body: &str, from_source: &str, from: &str, to_source: &str, to: &str) -> Option<String> {
    let mention = |source: &str, id: &str| format!("{}source/{source}#highlight:{id}", crate::note_links::LINK_SCHEME);
    let mut out = body.replace(&mention(from_source, from), &mention(to_source, to));
    let fenced = format!("highlight=\"{from}\"");
    if out.contains(&fenced) {
        out = out
            .split_inclusive('\n')
            .map(|line| {
                if crate::note_links::fence(line).is_some() && line.contains(&fenced) {
                    line.replace(&fenced, &format!("highlight=\"{to}\"")).replace(&format!("source=\"{from_source}\""), &format!("source=\"{to_source}\""))
                } else {
                    line.to_string()
                }
            })
            .collect();
    }
    (out != body).then_some(out)
}
