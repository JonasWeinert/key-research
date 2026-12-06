// The contract between @key/pptx-ui and key-office-host's PPTX back-end. This file is the source of
// truth for the deck's protocol: the host's serde types (plugins/org.key.office/crates/key-office/pptx/src/protocol.rs)
// mirror it field for field (camelCase). The envelope and transport are the DOCX protocol's (Key's
// framed stdio, docs/office/host-protocol.md); requests are `{ command, args }` plus optional
// binary bytes, answers `{ ok, result }` plus optional bytes. The shared base types (`PageRect`,
// `PageSize`, `CommandState`, `CommandInfo`, `Modifiers`, `RecoveryCopy`, `RenderPrio`, the render
// calls) are the DOCX protocol's and may move into `@key/office-kit`; what is the deck's stays
// here. Additive changes only: never rename or repurpose a field.

/** A document open in the host (ids are unique across engines). */
export type DocId = number;

/** A point on a surface, points from its top left: `[x, y]`. */
export type Pt = [number, number];

/** A rectangle on a surface, points from its top left. `page` is the surface's index: the slide in
 *  Normal view, the master or layout in Slide Master view (see `ViewState.surfaces`). */
export interface PageRect {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A surface's size in points, and the area its tiles cover. */
export interface PageSize {
  w: number;
  h: number;
  /** What `render.tile` covers, in slide points: the slide itself, grown onto the pasteboard (in
   *  36 pt steps, at most a slide's size each side) when shapes reach off it. Tile `(tx, ty)` at
   *  `scale` holds the pixels from `(extent.x + tx·size/scale, extent.y + ty·size/scale)`. */
  extent?: { x: number; y: number; w: number; h: number };
}

/** The text caret. Upright: from `(x, y)` down `h`. Turned or vertical text: from `(x, y)` to `(x2, y2)`. */
export interface Caret {
  page: number;
  x: number;
  y: number;
  h: number;
  x2?: number;
  y2?: number;
  /** The colour of text typed there (`#RRGGBB`), so the caret shows on dark slides. */
  color?: string;
}

/** One part of the selection the UI draws. */
export interface Handle {
  /** A selected object's frame: `shape`, `textBox`, `placeholder`, `picture`, `table`, `chart`,
   *  `group`, `media`, `line`, `connector`, `smartArt`, `ink`, `object`. Table cells: `cell` (the one
   *  being typed in), `cells` (each selected cell). Crop mode: `crop` (the frame, its 8 marks in
   *  `resize`), `cropSource` (the whole picture), `cropShade` (each cropped-away part). Edit Points:
   *  `points` (vertices in `points`, the selected one's control handles in `adjust`). */
  kind: string;
  /** The unrotated box; it turns `rotation` degrees about its centre. */
  rect: PageRect;
  rotation?: number;
  /** The engine's shape id. */
  id?: number;
  /** The 8 resize handles as drawn (NW, N, NE, E, SE, S, SW, W). */
  resize?: Pt[];
  rotate?: Pt;
  /** Yellow adjust handles (shape adjustments, WordArt warp). */
  adjust?: Pt[];
  /** A line's two ends, and whether each is glued to a shape. */
  ends?: Pt[];
  glued?: boolean[];
  points?: Pt[];
  /** Locked: greyed handles that don't respond. */
  locked?: boolean;
  /** The box whose text is being edited: drawn dashed, no rotate handle. */
  editing?: boolean;
}

/** An input method's composition underline (`thick` under the part being converted). */
export interface Underline {
  from: Pt;
  to: Pt;
  thick: boolean;
}

export interface SelectionGeometry {
  /** `none`, `slides` (slides selected in the rail or sorter), `shapes`, `text`, `cells`. */
  kind: "none" | "slides" | "shapes" | "text" | "cells";
  /** The text caret (also at a range's focus end) on the slide; in the notes it is `notes.caret`. */
  caret: Caret | null;
  collapsed: boolean;
  /** Text selection rectangles in reading order (bounding boxes when the text is turned). */
  rects: PageRect[];
  /** Exact text selection quads when the text is turned. */
  quads?: [Pt, Pt, Pt, Pt][];
  handles?: Handle[];
  /** Selected shape ids on the current surface. */
  shapes: number[];
  /** Selected slide ids (rail / sorter), the current one included. */
  slides: number[];
  /** Where text is being edited. */
  editing?: { shape: number; cell?: [number, number]; notes: boolean };
  /** Selected text (capped at 10,000 characters). */
  text?: string;
  composition?: Underline[];
  /** Editing the notes (once `notes.view` gave their width): the caret, selection rectangles and
   *  composition underlines in the notes area's points (from its top left; `page` is 0). */
  notes?: { caret: Caret | null; rects: PageRect[]; collapsed: boolean; composition?: Underline[] };
}

/** What a drag shows besides the selection. */
export interface Feedback {
  /** Smart guides and snapping lines: vertical at x = `pos` from y = `from` to `to`, or horizontal. */
  guides?: { vertical: boolean; pos: number; from: number; to: number }[];
  marquee?: PageRect;
  /** The box a shape tool is drawing: `{rect, preset, ends?}` (`ends` for lines). */
  preview?: { rect: PageRect; preset: string; ends?: [Pt, Pt] };
  /** A freeform being drawn. */
  path?: Pt[];
  /** Connection sites under a connector end, and the one it would glue to. */
  sites?: Pt[];
  glue?: Pt;
  /** Ink being drawn: `[x, y, pressure]`. */
  ink?: [number, number, number][];
  /** A drawing guide being dragged: `[index, position]`. */
  guideDrag?: [number, number];
}

/** Formatting of the selection (`null` = mixed or none). Text fields as the DOCX protocol names them.
 *  A text range, or shapes selected (all their text, table cells included), report a value only
 *  where everything selected agrees; a caret reports the text typed there. */
export interface FormatState {
  font: string | null;
  size: number | null;
  bold: boolean | null;
  italic: boolean | null;
  /** The style as the DOCX protocol names it: `single`, `double`, `thick`, `dotted`, `dash`,
   *  `dotDash`, `dotDotDash`, `wave`, `doubleWave`, `words`… or `none`. */
  underline: string | null;
  strike: boolean | null;
  superscript: boolean | null;
  subscript: boolean | null;
  /** `#RRGGBB` (the run's resolved text colour). */
  color: string | null;
  /** `#RRGGBB`, or `none`. */
  highlight: string | null;
  align: "left" | "center" | "right" | "justify" | "distribute" | null;
  /** DeckCraft's spacing: `{lines: n}` or `{points: n}`. */
  lineSpacing: unknown;
  list: { kind: "bullet" | "number"; level: number } | null;
  lang: string | null;
  /** The selected shape (the first of several, or the one whose text is edited). */
  shape?: ShapeFormat;
  /** `painter`: Format Painter is on; `underlineColor` (`#RRGGBB` or null: the text's),
   *  `characterSpacing` (pt), `caps` (`none`|`small`|`all` or null), each where the selection agrees. */
  extra?: Record<string, unknown>;
}

export interface ShapeFormat {
  id: number;
  kind: string;
  name: string;
  /** Preset geometry (`rect`, `roundRect`…), null for custom outlines. */
  preset: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  /** `#RRGGBB`, `none`, or the fill's kind (`gradient`, `picture`, `pattern`, `group`, `background`). */
  fill: string | null;
  line: string | null;
  lineWidth: number | null;
  altText: string;
  locked: boolean;
  /** The placeholder's kind (`Title`, `Body`…), null for other shapes. */
  placeholder: string | null;
  /** How many shapes are selected. */
  count: number;
  /** A solid fill's / line's transparency (0 opaque … 1 clear). */
  fillTransparency?: number;
  lineTransparency?: number;
  /** The fill as the model has it (gradient stops, picture, pattern) for the Format Shape pane. */
  fillDetail?: unknown;
  /** The outline's `{dash, cap, join, compound, head, tail}`. */
  lineStyle?: { dash?: unknown; cap?: unknown; join?: unknown; compound?: unknown; head?: unknown; tail?: unknown };
  effects?: {
    shadow: "none" | "outer" | "inner";
    shadowProps?: { color: string; blur: number; dist: number; dir: number; sx: number; sy: number } | null;
    glow: { color: string; radius: number } | null;
    softEdges: number;
    reflection: boolean;
    reflectionProps?: unknown;
    bevel: string | null;
    threeD: boolean;
  };
  /** The text box's resolved body properties (insets, anchor, wrap, autofit, vert, columns…). */
  textBody?: Record<string, unknown>;
  /** Several shapes selected: the fields they don't share (null here; the frame's numbers are the
   *  first shape's): `fill`, `line`, `lineWidth`, `effects`, `x`, `w`, `rotation`… */
  mixed?: string[];
}

/** What a command is right now. */
export interface CommandState {
  enabled: boolean;
  reason?: string;
  checked?: boolean;
  value?: unknown;
}

/** One slide as the rail, the sorter and Key's links see it. */
export interface SlideInfo {
  /** The engine's slide id: stable while the deck is open (`slide.*` commands take it in `ids`). */
  id: number;
  /** Key's link key (`slide:<key>` anchors, `key://source/<id>#slide:<key>`): the slide's
   *  `KEY_SLIDE` tag; the file's slide id for decks Key hasn't saved yet. */
  key: string;
  index: number;
  title: string;
  layout: string;
  hidden: boolean;
  /** The section it is in (index into `sections`). */
  section: number | null;
  /** Changes whenever the slide's picture does: key thumbnails and tiles by `(id, thumbRev)`. */
  thumbRev: number;
  hasNotes: boolean;
  hasTransition?: boolean;
  hasAnimations?: boolean;
  hasComments?: boolean;
}

export interface SectionInfo {
  name: string;
  /** Its first slide's index (an empty section: where it would start). */
  start: number;
  count: number;
}

/** What the canvas shows. */
export interface ViewState {
  mode: "slides" | "slideMaster" | "handoutMaster" | "notesMaster";
  /** The surface being edited: the current slide, or the master or layout in a master view. */
  current: number;
  /** Master views: what each surface (page) is. */
  surfaces?: { kind: "master" | "layout" | "handout" | "notesMaster"; master: number; layout?: number | null; name?: string | null }[];
  /** The pointer tool: `{kind: "select"}`, `{kind: "shape", preset}`, `{kind: "textBox"}`, `{kind: "ink", mode, color, width}`. */
  tool: { kind: string; [k: string]: unknown };
  /** Drawing guides (View › Guides). */
  guides: { vertical: boolean; pos: number }[];
  snapToGrid: boolean;
  gridSpacing: number;
  smartGuides: boolean;
  extra?: Record<string, unknown>;
}

/** Engine-originated request: `{kind: "dialog", id, params}`, `{kind: "pane", id}`,
 *  `{kind: "startShow", from}`, `{kind: "message", text}`, `{kind: "pickFile", purpose}`,
 *  `{kind: "media", action, shape, ms}`. */
export interface UiRequest {
  kind: string;
  [key: string]: unknown;
}

export interface Patch {
  doc: DocId;
  /** The deck's revision (selection changes count too); tiles carry the revision they were drawn at. */
  rev: number;
  dirty: boolean;
  /** Present when the surfaces changed in number, order, size or extent. */
  pages?: PageSize[];
  /** Surfaces whose picture changed. Slides that only moved don't count: tiles are cached by slide id. */
  changedPages?: number[] | "all";
  /** Where the changed surfaces' pictures differ, in slide points (tiles start at the surface's
   *  `extent` corner); a surface changed as a whole has its whole extent here. Tiles of a changed
   *  surface that no rect touches are still right: keep them (carry them to `rev`). A slide whose
   *  picture didn't change (its notes did) isn't in `changedPages`. */
  changedRects?: PageRect[];
  /** The slides, when the list changed (order, titles, layouts, hidden, sections, thumbnails). */
  slides?: SlideInfo[];
  sections?: SectionInfo[];
  /** The current slide's index. */
  current: number;
  selection: SelectionGeometry;
  feedback?: Feedback;
  format: FormatState;
  /** States that changed since the last patch (all of them on open and `doc.state`). */
  commands?: Record<string, CommandState>;
  uiRequests?: UiRequest[];
  /** Scroll so this is visible (the caret, or the selected objects). */
  reveal?: PageRect;
  view?: ViewState;
  title?: string;
  /** The current slide's notes when they (or the current slide) changed; `slide.notes` sets them. */
  notes?: string;
  /** The notes laid out at the pane's width (`notes.view`), when that changed: their size in points
   *  and the drawing's revision (draw with `notes.render`). */
  notesLayout?: { w: number; h: number; rev: number };
  /** The current slide's spelling and grammar marks (shapes, table cells, notes) when they changed.
   *  Never waited for: paragraphs still being checked set `pending`, and their marks follow in a
   *  `doc.patch` event. The word the caret is in isn't marked while it is typed. */
  proofing?: Proofing;
}

/** Spelling (red) and grammar (blue) marks of slide `surface`. */
export interface Proofing {
  surface: number;
  marks: ProofMark[];
  pending: boolean;
}

export interface ProofMark {
  /** What `proof.*` take. */
  id: string;
  kind: "spelling" | "grammar";
  word: string;
  message: string;
  /** The language it was checked in (BCP 47). */
  lang: string;
  /** Where: a shape's text (`shape`), a table cell (`shape` + `cell`) or the notes (`notes`). */
  shape?: number;
  cell?: [number, number];
  notes?: boolean;
  /** Paragraph and characters `start..end` of that text. */
  para: number;
  start: number;
  end: number;
  /** The squiggle, a from–to pair under each line: slide points; notes points for notes marks
   *  (none until `notes.view` gave the notes' width). */
  lines: [Pt, Pt][];
  /** A grammar rule's own fixes. */
  suggestions?: string[];
}

export interface CommandInfo {
  id: string;
  label: string;
  /** `Home › Slides`, or "" for commands without a ribbon place. */
  location: string;
  /** Portable shortcut (`Mod+B`). */
  shortcut: string;
  params: string;
  mutates: boolean;
}

export interface DocInfo {
  doc: DocId;
  title: string;
  path?: string | null;
  /** `pptx`, `potx`, `ppsx`, `pptm`, `ppt`, `deckcraft`. */
  format: string;
  readOnly: boolean;
  pages: PageSize[];
  slides: SlideInfo[];
  /** What a damaged file lost as it opened. */
  damage?: { media: string[]; slides: string[]; warnings: string[] };
}

export interface RecoveryCopy {
  id: string;
  name: string;
  /** ISO 8601. */
  savedAt: string;
  path?: string;
}

export type Modifiers = { shift?: boolean; alt?: boolean; ctrl?: boolean; meta?: boolean };

/** A Key citation on a slide: a run linked to `key://source/<id>?cite=…`. */
export interface DocCitation {
  /** Stable while the deck is open. */
  id: string;
  kind: "key";
  href: string;
  text: string;
  items?: CiteItemRef[];
  noteIndex: 0;
  where: PageRect | null;
  rects?: PageRect[];
  before?: string;
  after?: string;
  /** Where it is: the slide (index and engine id), the shape, the table cell, or the notes. */
  slide: number;
  slideId: number;
  shape: number | null;
  cell?: [number, number];
  notes?: boolean;
}

/** Same shape as Key's note `CiteItem`. */
export interface CiteItemRef {
  id: string;
  locator?: string;
  label?: string;
  prefix?: string;
  suffix?: string;
  suppressAuthor?: boolean;
  authorOnly?: boolean;
  narrative?: boolean;
}

/** Key's citation data in the deck (deck tag `KEY_CITATION_DATA`), as the DOCX protocol's `CiteData`. */
export interface CiteData {
  style?: string;
  locale?: string;
  items?: unknown[];
  rendered?: string;
  links?: Record<string, { id: string; same: boolean }>;
}

export interface BibliographyEntry {
  id: string;
  html: string;
  text: string;
}

/** `query.text` and `key-office-host --extract`: one section per slide. */
export interface DeckText {
  version: 1;
  title: string | null;
  sections: {
    /** `slide:<key>`. */
    anchor: string;
    /** The slide's number, from 1. */
    number: number;
    heading: string;
    level: 1;
    paragraphs: string[];
    notes: string[];
    hidden: boolean;
    altText?: string[];
  }[];
}

export interface MasterInfo {
  index: number;
  id: number;
  name: string;
  theme: string;
  layouts: { index: number; id: number; name: string; kind: string; used: number }[];
}

export type RenderPrio = "caret" | "visible" | "prefetch" | "background";

/** Where a slide show is (`show.*`), after the call that answered it. The UI's clock drives it:
 *  `playStep` → frames at `t` into the step until `stepMs`, then `show.stepDone`; `slide` → the
 *  transition's frames (`transition: 0..1` over `durationMs`), then the first step when `playing`
 *  says it starts by itself; `end` → the black end screen; `exit` → close the show. */
export interface ShowStatus {
  show: number;
  /** The slide shown (index) and its engine id. */
  slide: number;
  slideId: number | null;
  /** The main step that plays next or is playing; `== steps` when the slide is fully built. */
  step: number;
  steps: number;
  playing: boolean;
  ended: boolean;
  action: "none" | "playStep" | "finishStep" | "stepBack" | "slide" | "end" | "exit";
  /** The slide that follows in the show (for the presenter view's Next). */
  next: number | null;
  /** The playing step's length. */
  stepMs?: number;
  /** The transition entering the slide (`action: "slide"`): `from` the slide left (null: from
   *  black); `reverse` when going back plays the left slide's transition backwards. */
  transition?: { kind: string; option: string; durationMs: number; from: number | null; reverse: boolean };
  /** Advance Slide After (with Use Timings). */
  advanceAfterMs?: number;
  /** `show.start`: the slides the show visits (hidden ones left out); absent for a custom show. */
  order?: number[];
}

type Opened = DocInfo & { patch: Patch };

/** Every PPTX host command: args → result. Binary payloads are noted. */
export interface HostCommands {
  hello: { args: {}; result: { version: string; engine: string } };
  "commands.list": { args: { format: "pptx" }; result: CommandInfo[] };

  // Decks
  /** New Presentation (`theme`, `template`: DeckCraft's starters; `size: [w, h]` points). */
  "doc.new": { args: { format: "pptx"; theme?: string; template?: string; size?: [number, number] }; result: Opened };
  "doc.open": { args: { path: string }; result: Opened };
  /** The file's bytes as the binary payload; `name` gives the format. */
  "doc.openBytes": { args: { name: string }; result: Opened };
  /** Writes `path` (default: the deck's file) atomically. Saving as `.pptx`/`.potx`/`.ppsx`/
   *  `.deckcraft` makes it the deck's file; `.pdf` and others are copies. */
  "doc.save": { args: { doc: DocId; path?: string; format?: string }; result: { path: string; bytes: number; patch: Patch } };
  /** The bytes as the binary payload: `pptx`, `potx`, `ppsx`, `deckcraft`, `pdf` (`params`: DeckCraft's
   *  PDF options), `png` (`slide`, `scale`), `outline`, `rtf`. */
  "doc.export": { args: { doc: DocId; format: string; params?: unknown; slide?: number; scale?: number }; result: { bytes: number } };
  "doc.close": { args: { doc: DocId }; result: {} };
  "doc.attach": { args: { doc: DocId }; result: Opened };
  /** Everything (all command states, the slides, the view). */
  "doc.state": { args: { doc: DocId }; result: Patch };
  /** As DOCX: the copy is taken at once and written on the writer thread, answered when written.
   *  Errors start `CHANGED_ON_DISK:`, `MISSING_ON_DISK:` or `AUTOSAVE_UNSUPPORTED:` (.ppt, .pptm:
   *  save as .pptx with `doc.save`). */
  "doc.autosave": {
    args: { doc: DocId; path?: string; expect?: { mtime: number; size: number } };
    result: { saved: false } | { saved: true; path: string; revision: number; mtime: number; size: number };
  };
  /** Clean when the deck is still the one written at `revision`; `path` becomes its file. */
  "doc.markSaved": { args: { doc: DocId; revision: number; path?: string }; result: { patch: Patch } };
  /** The deck's title property, else its first slide's title, else its first text (≤ 60 characters). */
  "doc.nameHint": { args: { doc: DocId }; result: { name: string | null } };
  /** Recovery copies of decks (`KEY_DOCX_RECOVERY_DIR`/pptx), newest first: send with `format: "pptx"`. */
  "doc.recoverable": { args: { format: "pptx" }; result: RecoveryCopy[] };
  "doc.openRecovered": { args: { id: string; format: "pptx" }; result: Opened & { recovered: RecoveryCopy } };
  "doc.discardRecovered": { args: { id: string; format: "pptx" }; result: {} };

  // Slides
  /** The slide an anchor names: `anchor: "slide:<key>"`, `key`, the engine's `id`, or (old links) `number` from 1. */
  "doc.slideOf": { args: { doc: DocId; anchor?: string; key?: string; id?: number; number?: number }; result: { index: number; id: number; key: string } };
  "slides.list": { args: { doc: DocId }; result: { slides: SlideInfo[]; sections: SectionInfo[] } };
  "masters.list": { args: { doc: DocId }; result: MasterInfo[] };
  /** A layout's (or with no `layout`, the master's) picture for galleries; binary straight RGBA8. */
  "layout.thumb": { args: { doc: DocId; master: number; layout?: number; maxW: number; maxH: number }; result: { w: number; h: number } };

  // Commands: DeckCraft's (`commands.list`) and the host's own: `picture.cropMode {value?}`,
  // `slide.setTitle {index? | id? | key?, text}`, `tool.select {tool, preset?, sticky?}`,
  // `view.prefs {snapToGrid?, gridSpacing?, smartGuides?}`. Slide operations are engine commands:
  // `slide.new {layout?, at?, title?, body?}`, `slide.duplicate`, `slide.delete`, `slide.move {from | ids, to}`,
  // `slide.hide`, `slide.layout`, `slide.go`, `slide.selectSlides`, `slide.notes {index?, text}`,
  // `section.add/rename/remove/move`.
  "cmd.run": { args: { doc: DocId; id: string; params?: unknown }; result: { value: unknown; patch: Patch } };
  /** One undo step, all or nothing. */
  "cmd.runSteps": { args: { doc: DocId; commands: { id: string; params?: unknown }[]; label?: string }; result: { values: unknown[]; patch: Patch } };
  "cmd.states": { args: { doc: DocId; ids: string[] }; result: Record<string, CommandState> };
  /** Gallery hover: drawn as if `id` ran (changed slides in `changedPages`); `null` ends it. */
  "cmd.preview": { args: { doc: DocId; id: string | null; params?: unknown }; result: { patch: Patch } };

  // Input (DeckCraft's keymap and text editing)
  /** Typed text: into the text being edited, or (one shape selected) replacing its text. */
  "input.text": { args: { doc: DocId; text: string }; result: { handled: boolean; patch: Patch } };
  /** A key the UI didn't handle, in `KeyboardEvent` terms (⌘ is `meta`). */
  "input.key": { args: { doc: DocId; key: string; code: string; mods: Modifiers }; result: { handled: boolean; command?: string; patch: Patch; clipboard?: { text: string; html: string } } };
  /** IME preedit; `active` the part being converted (characters); `text: ""` cancels it. */
  "input.compose": { args: { doc: DocId; text: string; active?: [number, number] }; result: { patch: Patch } };
  "input.commitComposition": { args: { doc: DocId; text: string }; result: { patch: Patch } };
  /** `text`/`html` from the clipboard (DeckCraft's own copies paste back as shapes or slides), or an image as the binary payload. */
  "input.paste": { args: { doc: DocId; html?: string; text?: string; imageMime?: string; mode?: "keepSource" | "textOnly" }; result: { patch: Patch } };
  /** The selection (text, shapes, or slides selected in the rail) as text and HTML. */
  "input.copy": { args: { doc: DocId; cut?: boolean }; result: { html: string; text: string; patch: Patch } };

  // Notes: a text story of their own. The pointer edits them with `story: "notes"` on
  // `pointer.*` (x, y in the notes area's points, `page` ignored); keys, typing, the input method,
  // the clipboard and `format.*` then go to them; their geometry is `selection.notes`.
  /** The notes pane's text width in points: the notes wrap at it. `ink` (`#rrggbb`): the colour
   *  text in the automatic colour is drawn in (the theme's; black when not given); the notes' own
   *  colours are kept. */
  "notes.view": { args: { doc: DocId; width: number; ink?: string }; result: { patch: Patch } };
  /** The notes drawn at `scale` device pixels per point (the pane's width by `notesLayout.h`), as
   *  straight RGBA8 over transparency in the binary. */
  "notes.render": { args: { doc: DocId; scale: number }; result: { w: number; h: number; rev: number } };

  // Pointer (surface points). `tol`: hit tolerance in points (default: 4 px at `zoom`, 1 = 100 %).
  /** `clicks` 2/3: double and triple click (they act at the release); `button` 2: the context click
   *  (selects what's under the pointer before the menu). A press on another surface makes it current. */
  "pointer.down": { args: { doc: DocId; page: number; x: number; y: number; clicks: number; button: 0 | 1 | 2; mods: Modifiers; tol?: number; zoom?: number; story?: "notes" }; result: { patch: Patch; cursor: string; capture: boolean } };
  /** With `buttons & 1`: a drag (move, resize, rotate, adjust, marquee, draw, text selection, crop);
   *  else a hover (cursor; a patch only when what it shows changed). */
  "pointer.move": { args: { doc: DocId; page: number; x: number; y: number; mods: Modifiers; buttons: number; tol?: number; zoom?: number; story?: "notes" }; result: { patch?: Patch; cursor: string } };
  "pointer.up": { args: { doc: DocId; page: number; x: number; y: number; mods: Modifiers; tol?: number; zoom?: number; story?: "notes" }; result: { patch: Patch; cursor: string } };

  // Rendering (the kit's shared renderer; tiles cover `PageSize.extent`)
  "render.tile": { args: { doc: DocId; page: number; scale: number; tx: number; ty: number; size: number; prio?: RenderPrio }; result: { rev: number; w: number; h: number } };
  /** The slide alone (as the show draws it) fitting `maxW`×`maxH`; binary RGBA8; background priority. */
  "render.thumb": { args: { doc: DocId; page: number; maxW: number; maxH: number; prio?: RenderPrio }; result: { rev: number; w: number; h: number } };
  "render.cancel": { args: { doc: DocId; tiles?: { page: number; scale: number; tx: number; ty: number }[] }; result: { cancelled: number } };
  "render.release": { args: { doc: DocId }; result: { cancelled: number } };
  "render.stats": { args: {}; result: Record<string, number> };

  // Presenting: DeckCraft's show state machine; frames drawn as the show draws them (no
  // placeholder prompts or editing chrome), shapes as their animations have them.
  /** From slide `from` (default: the show's first), or custom show `custom`. */
  "show.start": { args: { doc: DocId; from?: number; custom?: string }; result: ShowStatus };
  /** Click / → / Space: finish the playing step, else play the next, else the next slide. */
  "show.next": { args: { show: number }; result: ShowStatus };
  /** ← / Backspace: undo the last step, else the previous slide fully built. */
  "show.prev": { args: { show: number }; result: ShowStatus };
  "show.goto": { args: { show: number; slide: number }; result: ShowStatus };
  /** The playing step's time ran out (may start the next automatic step). */
  "show.stepDone": { args: { show: number }; result: ShowStatus };
  "show.status": { args: { show: number }; result: ShowStatus };
  /** The current frame fitted in `width`×`height` device pixels, as straight RGBA8 (the binary):
   *  `t` seconds into the playing step, or `transition` progress 0..1 while the slide comes in;
   *  `slide` draws another slide as it appears (the presenter view's Next); `next` the current
   *  slide as the next click leaves it, when it has a build left. */
  "show.frame": {
    args: { show: number; width: number; height: number; t?: number; transition?: number; slide?: number; next?: boolean };
    result: { w: number; h: number; slide: number; step: number; ended?: boolean };
  };
  "show.end": { args: { show: number }; result: {} };
  /** Animation Pane ▸ Play From on the canvas: where the slide's "play everything" clock starts
   *  (`from`: an effect index) and how long it runs; no show needed. */
  "show.preview": { args: { doc: DocId; slide: number; from?: number }; result: { slide: number; durationMs: number; fromMs: number } };
  /** The slide at `time` seconds on that clock (fully built past its end), as straight RGBA8. */
  "show.previewFrame": { args: { doc: DocId; slide: number; time: number; width: number; height: number }; result: { w: number; h: number; slide: number; step: number; done: boolean } };

  // Proofing (Key's: craft-proof with Key's Language data and packs, macOS's spell checker for the
  // languages they don't cover; one user dictionary and Ignore All list for every document).
  /** Check Spelling as You Type on (default) or off; no `value` toggles. */
  "proof.check": { args: { doc: DocId; value?: boolean }; result: { on: boolean; patch: Patch } };
  /** A mark's corrections, best first (may wait for the spell server). */
  "proof.suggest": { args: { doc: DocId; id: string }; result: { id: string; word: string; lang: string; suggestions: string[] } };
  /** Change: the marked word becomes `text`, one undo step; Change All: each of `changes` (marks
   *  on any slide), together one undo step. */
  "proof.replace": { args: { doc: DocId; id: string; text: string } | { doc: DocId; changes: { id: string; text: string }[] }; result: { replaced: string | number; patch: Patch } };
  /** Ignore All (this session, every document). */
  "proof.ignore": { args: { doc: DocId; id?: string; word?: string }; result: { ignored: string; patch: Patch } };
  /** Add to Dictionary (Key's, every language). */
  "proof.learn": { args: { doc: DocId; id?: string; word?: string }; result: { added: string; patch: Patch } };
  /** Every issue in the deck, checked now (the Spelling pane, F7); `suggestions` adds corrections. */
  "proof.list": {
    args: { doc: DocId; suggestions?: boolean };
    result: (Omit<ProofMark, "lines"> & { slide: number; slideId: number; shape: number | null; cell: [number, number] | null; notes: boolean; before?: string; after?: string })[];
  };

  // Queries
  "query.text": { args: { doc: DocId }; result: DeckText };
  /** Any engine query, read-only (`slide.inspect`, `document.inspect`, `shape.inspect`, `format.ruler`,
   *  `design.themes`, `transition.list`, `animation.list`, `comment.list`, `text.find`…). */
  query: { args: { doc: DocId; name: string; params?: unknown }; result: unknown };

  // Citations (Key's): the DOCX host's `cite.*` that make sense on slides.
  "cite.list": { args: { doc: DocId }; result: DocCitation[] };
  "cite.at": { args: { doc: DocId }; result: DocCitation | null };
  /** At the caret (replacing the selection), or at the end of the one selected shape's text. */
  "cite.insert": { args: { doc: DocId; href: string; text: string }; result: { id: string; patch: Patch } };
  /** Rewrites citations' texts (and addresses) in one undo step; `bibliography` rewrites the text
   *  box tagged `KEY_BIBLIOGRAPHY`. `mergeUndo` joins the previous step. */
  "cite.apply": { args: { doc: DocId; updates: { id: string; text: string; href?: string; pieces?: { text: string; href?: string }[] }[]; bibliography?: { entries: BibliographyEntry[]; hangingIndent: boolean }; mergeUndo?: boolean }; result: { patch: Patch } };
  "cite.select": { args: { doc: DocId; id: string }; result: { patch: Patch } };
  "cite.remove": { args: { doc: DocId; id: string; mergeUndo?: boolean }; result: { patch: Patch } };
  /** A text box of the entries on the current slide (or the existing bibliography rewritten). */
  "cite.insertBibliography": { args: { doc: DocId; entries: BibliographyEntry[]; hangingIndent: boolean }; result: { patch: Patch } };
  /** Part of the undo step it follows (the insert or edit whose render wrote it): undoing that step
   *  takes the data back too. The same data again changes nothing. */
  "cite.setData": { args: { doc: DocId; data: CiteData }; result: { patch: Patch } };
  "cite.getData": { args: { doc: DocId }; result: CiteData | null };
  "cite.context": { args: { doc: DocId }; result: { before: string; after: string } };
  /** Decks hold no other managers' citations: every id comes back in `skipped`. */
  "cite.convert": { args: { doc: DocId; conversions: { id: string; href: string; text: string; pieces?: { text: string; href?: string }[] }[] }; result: { skipped: string[]; patch: Patch } };
}

/** Unsolicited events (frame id 0). */
export type HostEvent =
  | { event: "doc.patch"; patch: Patch }
  /** The record a deck keeps its recovery copy in changed (its first copy; null once saved or closed). */
  | { event: "doc.recovery"; doc: DocId; id: string | null };

export type CommandName = keyof HostCommands;
export type Args<C extends CommandName> = HostCommands[C]["args"];
export type Result<C extends CommandName> = HostCommands[C]["result"];
