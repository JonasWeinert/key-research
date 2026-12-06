//! Serde types mirroring `packages/key-docx-ui/src/engine/protocol.ts` (camelCase). That file is
//! the source of truth; keep these field for field.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub type DocId = u64;

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct PageRect {
    pub page: usize,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct PageSize {
    pub w: f32,
    pub h: f32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Caret {
    pub page: usize,
    pub x: f32,
    pub y: f32,
    pub h: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rtl: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slant: Option<f32>,
    /// The width of the character after the caret on its line (Vim's block caret covers it).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<f32>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct SelectionGeometry {
    pub caret: Option<Caret>,
    pub collapsed: bool,
    pub rects: Vec<PageRect>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handles: Option<Vec<Handle>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Handle {
    /// "picture" | "shape" | "textBox" | "chart" | "equation" | "tableMove" | "tableResize" | "cell" | "column" | "crop"
    /// | "cropSource" | "cropShade" | "tableOutline" | "guideV" | "guideH"
    pub kind: String,
    pub rect: PageRect,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f32>,
}

/// Formatting at the caret (`null` = mixed).
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FormatState {
    pub font: Option<String>,
    pub size: Option<f32>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<String>,
    pub strike: Option<bool>,
    pub double_strike: Option<bool>,
    pub superscript: Option<bool>,
    pub subscript: Option<bool>,
    pub small_caps: Option<bool>,
    pub all_caps: Option<bool>,
    pub color: Option<String>,
    pub highlight: Option<String>,
    pub style: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub char_style: Option<Option<String>>,
    pub align: Option<String>,
    pub line_spacing: Option<f32>,
    pub list: Option<ListState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lang: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra: Option<BTreeMap<String, Value>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ListState {
    pub kind: String,
    pub level: u32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct CommandState {
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum ChangedPages {
    List(Vec<usize>),
    All(String),
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Patch {
    pub doc: DocId,
    pub rev: u64,
    pub dirty: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pages: Option<Vec<PageSize>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changed_pages: Option<ChangedPages>,
    /// With `changedPages` as a list: the areas (page points) that changed on those pages; tiles
    /// not touching them are still good. Absent with `changedPages: "all"`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changed_rects: Option<Vec<PageRect>>,
    pub selection: SelectionGeometry,
    pub format: FormatState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commands: Option<BTreeMap<String, CommandState>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ui_requests: Option<Vec<Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reveal: Option<PageRect>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view: Option<ViewState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// Find highlights when they changed: `{rects, match, current, count}` (`match[i]`: the match
    /// rect `i` belongs to; `current`: the selected match), `null` once they are off.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub find: Option<Value>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ViewState {
    pub mode: String,
    pub zoom: f32,
    pub show_marks: bool,
    pub rulers: bool,
    pub gridlines: bool,
    pub navigation_pane: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_movement: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dark_page: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra: Option<BTreeMap<String, Value>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CommandInfo {
    pub id: String,
    pub label: String,
    pub location: String,
    pub shortcut: String,
    pub params: String,
    pub mutates: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocInfo {
    pub doc: DocId,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub format: String,
    pub read_only: bool,
    pub pages: Vec<PageSize>,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Modifiers {
    #[serde(default)]
    pub shift: bool,
    #[serde(default)]
    pub alt: bool,
    #[serde(default)]
    pub ctrl: bool,
    #[serde(default)]
    pub meta: bool,
}

/// Shared with every engine (the kit's).
pub use key_office_kit::cite::CiteItemRef;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocCitation {
    pub id: String,
    pub kind: String,
    /// For kind "other": the manager that wrote it, when known (RefWorks, Papers, Paperpile…).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub manager: Option<String>,
    /// Round-trip mode: the manager a Key citation is saved back as ("Zotero", "Word"…).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub href: Option<String>,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub items: Option<Vec<CiteItemRef>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub embedded: Option<Vec<Value>>,
    pub note_index: u32,
    #[serde(rename = "where")]
    pub where_: Option<PageRect>,
    /// Every rectangle of its text (a citation can wrap or run onto the next page).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rects: Option<Vec<PageRect>>,
    /// Text of its paragraph just before and after it (the Citations pane's snippet).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after: Option<String>,
    /// A Key citation with one link per work: its group id, kept when it is written again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// The older one-link form (written as one link per work when next written).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub legacy: bool,
    /// Its links no longer match it (works deleted, split or edited by hand): the next render
    /// rewrites them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub repair: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BibliographyEntry {
    pub id: String,
    pub html: String,
    pub text: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BibliographyUpdate {
    pub entries: Vec<BibliographyEntry>,
    #[serde(default)]
    pub hanging_indent: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Hover {
    pub kind: String,
    pub rect: PageRect,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub href: Option<String>,
    #[serde(rename = "citationId", skip_serializing_if = "Option::is_none")]
    pub citation_id: Option<String>,
    /// A tracked change's or comment's author and date (ISO 8601).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    /// A tracked change: "Inserted", "Deleted", "Formatted", "Moved", "Moved from".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(rename = "commentId", skip_serializing_if = "Option::is_none")]
    pub comment_id: Option<u32>,
    /// A field's name (`PAGE`, `REF`…).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    /// A note reference: "footnote" or "endnote".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}
