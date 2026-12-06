// Ideas (I1, plugins/org.key.ideas): an idea is a note whose `fields.kind` is "idea" and whose
// body quotes the highlights promoted to it (```quote source=… highlight=…), so the note links to
// each `source#highlight:<id>` (note_links.rs) as any note quoting a highlight does. These are the
// shared reads the plugin and the readers need: the ideas, and which of a source's highlights
// were promoted to which idea.
use crate::{Result, Store, e, note_title};
use serde::Serialize;

/// `fields.kind` of an idea note.
pub const IDEA_KIND: &str = "idea";

/// An idea, as the Ideas view lists it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeaSummary {
    pub id: String,
    pub title: String,
    pub updated_at: i64,
    /// Highlights it quotes, and the sources they are from.
    pub highlights: usize,
    pub sources: usize,
}

/// A highlight promoted to an idea.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Promoted {
    pub highlight_id: String,
    pub idea_id: String,
    pub idea_title: String,
}

impl Store {
    /// The workspace's ideas, most recently edited first.
    pub fn ideas(&self) -> Result<Vec<IdeaSummary>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(
                "SELECT n.id, n.title, n.body, n.updated_at,
                   (SELECT count(DISTINCT l.to_anchor) FROM links l WHERE l.from_kind = 'note' AND l.from_id = n.id AND l.to_kind = 'source' AND l.to_anchor LIKE 'highlight:%'),
                   (SELECT count(DISTINCT l.to_id) FROM links l WHERE l.from_kind = 'note' AND l.from_id = n.id AND l.to_kind = 'source' AND l.to_anchor LIKE 'highlight:%')
                 FROM notes n WHERE json_valid(n.fields) AND json_extract(n.fields, '$.kind') = ?1 ORDER BY n.updated_at DESC, n.id",
            )
            .map_err(e)?;
        let rows = statement
            .query_map([IDEA_KIND], |r| {
                let (title, body): (String, String) = (r.get(1)?, r.get(2)?);
                Ok(IdeaSummary {
                    id: r.get(0)?,
                    title: note_title(&title, &body),
                    updated_at: r.get(3)?,
                    highlights: r.get::<_, i64>(4)? as usize,
                    sources: r.get::<_, i64>(5)? as usize,
                })
            })
            .map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)
    }

    /// The source's highlights promoted to ideas, each with the idea it went to.
    pub fn promoted_highlights(&self, source_id: &str) -> Result<Vec<Promoted>> {
        let db = self.read()?;
        let mut statement = db
            .prepare(
                "SELECT DISTINCT substr(l.to_anchor, 11), n.id, n.title, n.body FROM links l JOIN notes n ON n.id = l.from_id
                 WHERE l.from_kind = 'note' AND l.to_kind = 'source' AND l.to_id = ?1 AND l.to_anchor LIKE 'highlight:%'
                   AND json_valid(n.fields) AND json_extract(n.fields, '$.kind') = ?2
                 ORDER BY n.updated_at DESC, n.id",
            )
            .map_err(e)?;
        let rows = statement
            .query_map([source_id, IDEA_KIND], |r| {
                let (title, body): (String, String) = (r.get(2)?, r.get(3)?);
                Ok(Promoted {
                    highlight_id: r.get(0)?,
                    idea_id: r.get(1)?,
                    idea_title: note_title(&title, &body),
                })
            })
            .map_err(e)?;
        rows.collect::<std::result::Result<_, _>>().map_err(e)
    }
}
