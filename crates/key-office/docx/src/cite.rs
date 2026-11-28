//! Key citations in DOCX: hyperlinks to `key://source/<id>?cite=<items>`, as in Key's notes.

/// Host-assigned citation ids, kept stable while the document is open.
#[derive(Default, Clone, Debug)]
pub struct CiteIds {
    pub next: u64,
}

pub fn is_key_link(href: &str) -> bool {
    href.starts_with("key://source/")
}

use serde_json::Value;
use wordcraft_doc::{Document, InlineObject, Pos, StoryRef};

/// Every story: the body, then the parts (headers, notes, text boxes…).
pub fn stories(doc: &Document) -> Vec<StoryRef> {
    std::iter::once(StoryRef::Body).chain(doc.parts.keys().map(|id| StoryRef::Part(*id))).collect()
}

/// Every field's position and instruction, story by story.
pub fn all_fields(doc: &Document) -> Vec<(Pos, String)> {
    let mut out = Vec::new();
    for story in stories(doc) {
        for path in doc.para_paths(story) {
            let Some(p) = doc.para(story, &path) else { continue };
            for (off, _) in p.text.match_indices(wordcraft_doc::para::OBJ) {
                if let Some(InlineObject::Field { instr, .. }) = p.object_at(off) {
                    out.push((Pos { story, path: path.clone(), off }, instr.clone()));
                }
            }
        }
    }
    out
}

pub fn dispatch(_e: &mut crate::doc::DocEntry, _snaps: &crate::render::Snapshots, command: &str, _a: &Value) -> Result<Value, String> {
    Err(format!("`{command}` is not implemented yet"))
}
