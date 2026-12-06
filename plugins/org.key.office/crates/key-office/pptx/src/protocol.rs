//! Serde types mirroring `plugins/org.key.office/ui/pptx-ui/src/engine/protocol.ts` (camelCase).
//! That file is the source of truth; keep these field for field. The envelope, `PageRect`,
//! `PageSize`, `CommandState` and the render calls are the DOCX protocol's; the rest is the deck's.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use key_office_kit::cite::CiteItemRef;

pub type DocId = u64;

/// A point on a slide (points from its top left), `[x, y]`.
pub type Pt = [f64; 2];

/// A rectangle on a surface (a slide, or a master or layout in Slide Master view), in points from
/// its top left. `page` is the surface's index.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct PageRect {
    pub page: usize,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A surface's size in points, and the area its tiles cover (`extent`, slide points, the slide
/// itself or more when shapes reach onto the pasteboard).
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct PageSize {
    pub w: f64,
    pub h: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extent: Option<Extent>,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Extent {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Caret {
    pub page: usize,
    /// The caret's top.
    pub x: f64,
    pub y: f64,
    /// Its length; with `x2`/`y2` (rotated or vertical text) its bottom end instead.
    pub h: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x2: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y2: Option<f64>,
    /// The colour of the text typed there (`#RRGGBB`), so the caret shows on dark slides.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// The width of the character after the caret on its line (Vim's block caret covers it).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<f64>,
}

/// One part of the selection the UI draws.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Handle {
    /// A selected object's frame: `shape`, `textBox`, `placeholder`, `picture`, `table`, `chart`,
    /// `group`, `media`, `line`, `connector`, `smartArt`, `ink`, `object`. Table cells: `cell`
    /// (the cell being typed in), `cells` (a selected cell). Crop mode: `crop` (the frame),
    /// `cropSource` (the whole picture), `cropShade` (each cropped-away part). Edit Points:
    /// `points` (the outline's vertices in `points`, the selected one's control handles in
    /// `adjust`).
    pub kind: String,
    /// The unrotated box (rotation about its centre is `rotation`).
    pub rect: PageRect,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
    /// The shape's id (engine `ShapeId`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<u32>,
    /// The 8 resize handles as drawn: NW, N, NE, E, SE, S, SW, W (index = `pointer` handle).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resize: Option<Vec<Pt>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotate: Option<Pt>,
    /// Yellow adjust handles (shape adjustments, WordArt warp).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub adjust: Option<Vec<Pt>>,
    /// A line's two ends, and whether each is glued to a shape.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ends: Option<Vec<Pt>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glued: Option<Vec<bool>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub points: Option<Vec<Pt>>,
    /// Locked: greyed handles that don't respond.
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub locked: bool,
    /// The box whose text is being edited: drawn dashed, no rotate or adjust handles.
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub editing: bool,
}

/// An input method's composition underline, `thick` under the part being converted.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Underline {
    pub from: Pt,
    pub to: Pt,
    pub thick: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SelectionGeometry {
    /// `none`, `slides` (only slides selected, in the rail or sorter), `shapes`, `text` (a caret or
    /// range in a shape, a cell or the notes), `cells` (table cells).
    pub kind: String,
    /// The text caret (also at the focus end of a range); none in the notes (the UI edits them).
    pub caret: Option<Caret>,
    pub collapsed: bool,
    /// Text selection rectangles, in reading order (their bounding boxes when the text is turned:
    /// `quads` are exact).
    pub rects: Vec<PageRect>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quads: Option<Vec<[Pt; 4]>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handles: Option<Vec<Handle>>,
    /// Selected shape ids on the current surface.
    pub shapes: Vec<u32>,
    /// Selected slide ids (rail / sorter), the current one included.
    pub slides: Vec<u64>,
    /// Where text is being edited: `{shape, cell?: [r, c], notes}`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub editing: Option<Value>,
    /// Selected text (capped at 10,000 characters).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub composition: Option<Vec<Underline>>,
    /// Editing the notes (with `notes.view` given): `{caret, rects, collapsed, composition?}` in
    /// the notes area's points (`page` 0).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<Value>,
}

/// What a drag shows besides the selection: smart guides, the marquee, the shape being drawn,
/// connection sites.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Feedback {
    /// Smart guides and snapping lines: vertical at `pos` from `from` to `to` (y), or horizontal.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub guides: Vec<GuideLine>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub marquee: Option<PageRect>,
    /// The box a shape tool is drawing, its preset, and (lines) its two ends.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<Value>,
    /// A freeform being drawn.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub path: Vec<Pt>,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub sites: Vec<Pt>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glue: Option<Pt>,
    /// Ink being drawn: points with pressure.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub ink: Vec<[f64; 3]>,
    /// A drawing guide being dragged: its index and where it is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guide_drag: Option<(usize, f64)>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct GuideLine {
    pub vertical: bool,
    pub pos: f64,
    pub from: f64,
    pub to: f64,
}

/// Formatting of the selection (`null` = mixed or none). Text fields as the DOCX protocol names
/// them; `shape` is the selected shape's.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FormatState {
    pub font: Option<String>,
    pub size: Option<f64>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<String>,
    pub strike: Option<bool>,
    pub superscript: Option<bool>,
    pub subscript: Option<bool>,
    pub color: Option<String>,
    pub highlight: Option<String>,
    pub align: Option<String>,
    pub line_spacing: Option<Value>,
    pub list: Option<ListState>,
    pub lang: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape: Option<ShapeFormat>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra: Option<BTreeMap<String, Value>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ListState {
    pub kind: String,
    pub level: u32,
}

/// The selected shape (the first one when several are): what the Shape Format tab and the Format
/// pane show.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShapeFormat {
    pub id: u32,
    pub kind: String,
    pub name: String,
    /// The preset geometry (`rect`, `roundRect`…), none for custom outlines and pictures.
    pub preset: Option<String>,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub rotation: f64,
    pub flip_h: bool,
    pub flip_v: bool,
    /// `#RRGGBB`, `none`, or the fill's kind (`gradient`, `picture`, `pattern`) when it is not a colour.
    pub fill: Option<String>,
    pub line: Option<String>,
    pub line_width: Option<f64>,
    pub alt_text: String,
    pub locked: bool,
    pub placeholder: Option<String>,
    /// How many shapes are selected.
    pub count: usize,
    /// A solid fill's or line's transparency (0 opaque … 1 clear).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub fill_transparency: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub line_transparency: Option<f64>,
    /// The fill as the model has it (gradient stops, picture, pattern), for the Format Shape pane.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub fill_detail: Option<Value>,
    /// The outline's `{dash, cap, join, compound, head, tail}`.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub line_style: Option<Value>,
    /// `{shadow: none|outer|inner, shadowProps?, glow: {color, radius}|null, softEdges, reflection,
    /// reflectionProps?, bevel, threeD}`.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub effects: Option<Value>,
    /// The text box's resolved body properties (insets, anchor, wrap, autofit, direction, columns).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub text_body: Option<Value>,
    /// With several shapes selected: the fields they don't share (those are null, or the first
    /// shape's for the frame's numbers).
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub mixed: Vec<String>,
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

/// One slide as the rail, the sorter and Key's links see it.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SlideInfo {
    /// The engine's slide id: stable while the deck is open (`slide.*` commands take it in `ids`).
    pub id: u64,
    /// Key's link key (`slide:<key>` anchors): the slide's `KEY_SLIDE` tag, kept in the file.
    pub key: String,
    pub index: usize,
    pub title: String,
    pub layout: String,
    pub hidden: bool,
    /// The section it starts or is in (index into `sections`), none without sections.
    pub section: Option<usize>,
    /// Changes whenever the slide's picture does: cache its thumbnail and tiles by `(id, thumbRev)`.
    pub thumb_rev: u64,
    pub has_notes: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub has_transition: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub has_animations: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub has_comments: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct SectionInfo {
    pub name: String,
    /// The first slide's index (a section with no slides has the index where it would start).
    pub start: usize,
    pub count: usize,
}

/// What the canvas shows: slides, or a master view's surfaces.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ViewState {
    /// `slides`, `slideMaster`, `handoutMaster` or `notesMaster`.
    pub mode: String,
    /// The surface being edited: the current slide, or (master views) the master or layout.
    pub current: usize,
    /// Master views: what each surface is (`{kind: "master"|"layout"|"handout"|"notesMaster", master, layout?, name}`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub surfaces: Option<Vec<Value>>,
    /// The active pointer tool: `select`, `shape` (+ `preset`), `textBox`, `ink`.
    pub tool: Value,
    pub guides: Vec<Value>,
    pub snap_to_grid: bool,
    pub grid_spacing: f64,
    pub smart_guides: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra: Option<BTreeMap<String, Value>>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Patch {
    pub doc: DocId,
    pub rev: u64,
    pub dirty: bool,
    /// Present when the surfaces (slides) changed in number, size or extent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pages: Option<Vec<PageSize>>,
    /// Surfaces whose picture changed (re-request their visible tiles). Slides only moved don't
    /// count: tiles are cached by slide id.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changed_pages: Option<ChangedPages>,
    /// Where the changed surfaces' pictures differ, in slide points (a surface changed as a whole:
    /// its extent). Tiles of a changed surface that no rect touches are still good.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changed_rects: Option<Vec<PageRect>>,
    /// The slides when the list changed (order, titles, layouts, hidden, sections, thumbnails).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slides: Option<Vec<SlideInfo>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sections: Option<Vec<SectionInfo>>,
    /// The current slide's index.
    pub current: usize,
    pub selection: SelectionGeometry,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feedback: Option<Feedback>,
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
    /// The current slide's notes when they changed (plain text; `slide.notes` sets them).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// The notes as laid out at the notes pane's width (`notes.view`), when that changed: draw
    /// them with `notes.render` at `rev`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes_layout: Option<crate::notes::NotesLayout>,
    /// The current slide's spelling and grammar marks (shapes, cells, notes), when they changed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub proofing: Option<crate::spell::Proofing>,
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

/// A citation on a slide.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocCitation {
    pub id: String,
    /// `key` (Key's run link); other managers have no citations in decks.
    pub kind: String,
    pub href: Option<String>,
    pub text: String,
    pub items: Option<Vec<CiteItemRef>>,
    /// One link per work: the group id its links carry.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub group: Option<String>,
    /// The older one-link form: written per work when next rewritten.
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub legacy: bool,
    /// Its links no longer match it: rewritten at the next refresh.
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub repair: bool,
    /// 0: on a slide; slides have no notes numbering.
    pub note_index: u32,
    #[serde(rename = "where")]
    pub where_: Option<PageRect>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rects: Option<Vec<PageRect>>,
    pub before: Option<String>,
    pub after: Option<String>,
    /// Where it is: the slide (index and id), the shape, the table cell, or the notes.
    pub slide: usize,
    pub slide_id: u64,
    pub shape: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cell: Option<[usize; 2]>,
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub notes: bool,
}
