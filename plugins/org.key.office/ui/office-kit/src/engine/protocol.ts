// The office editors' shared contract with key-office-host: one envelope for every engine (DOCX
// through WordCraft, PPTX through DeckCraft): documents, commands and their states, patches with
// selection geometry, input, pointer, rendering, queries and Key's citations. Slides are pages.
// Each engine package adds its own commands to `HostCommands` (declaration merging, e.g.
// @key/docx-ui's `engine/protocol.ts`). The host's serde types mirror it field for field
// (camelCase). Transport: Key's framed stdio protocol (docs/office/host-protocol.md); every request
// is `{ command, args }` plus optional binary bytes, every answer `{ ok, result }` plus optional
// bytes. Additive changes only (new optional fields, new commands); never rename or repurpose a field.

/** A document open in the host. */
export type DocId = number;

/** A rectangle in page points (origin: the page's top left). */
export interface PageRect {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageSize {
  /** Points. */
  w: number;
  h: number;
  /** What `render.tile` covers, in page points, when it isn't the page (a slide's shapes reaching
   *  onto the pasteboard): tile `(tx, ty)` at `scale` holds the pixels from
   *  `(extent.x + tx·size/scale, extent.y + ty·size/scale)`. */
  extent?: { x: number; y: number; w: number; h: number };
}

export interface Caret {
  page: number;
  x: number;
  /** Top of the caret, points. */
  y: number;
  h: number;
  /** Right-to-left text at the caret (the caret's flag points left). */
  rtl?: boolean;
  /** Italic slant to draw the caret with, radians (0 when upright). */
  slant?: number;
  /** Turned or vertical text (PPTX): the caret runs from `(x, y)` to `(x2, y2)`, `h` long. */
  x2?: number;
  y2?: number;
  /** The colour of text typed there (`#RRGGBB`, document colour), so the caret shows on dark slides. */
  color?: string;
  /** Width of the character after the caret on its line, points (Vim's block caret covers it). */
  next?: number;
}

export interface SelectionGeometry {
  /** Collapsed selection: the caret; otherwise the focus end's caret. */
  caret: Caret | null;
  collapsed: boolean;
  /** Highlight rectangles for a range selection, in document order. */
  rects: PageRect[];
  /** Object, table-cell or column selection handles the UI draws (e.g. a picture's frame). */
  handles?: Handle[];
  /** Selected text (capped at 10,000 characters), for the mini toolbar, Define, search. */
  text?: string;
}

export interface Handle {
  /** `tableMove`/`tableResize`: the handle's own square. `crop`: the crop frame of the picture in
   *  crop mode; `cropSource` its whole source and `cropShade` the cropped-away parts around the
   *  frame. Drag feedback: `tableOutline` where a moved or resized table goes, `guideV`/`guideH`
   *  where a dragged border goes (zero width or height). */
  kind: "picture" | "shape" | "textBox" | "chart" | "equation" | "tableMove" | "tableResize" | "cell" | "column" | "crop" | "cropSource" | "cropShade" | "tableOutline" | "guideV" | "guideH"
    // Slides (PPTX): object frames, table cells, Edit Points.
    | "placeholder" | "table" | "group" | "media" | "line" | "connector" | "smartArt" | "ink" | "object" | "cells" | "points";
  rect: PageRect;
  /** Rotation in degrees for rotated objects (about the rect's centre). */
  rotation?: number;
  /** The shape's id (PPTX). */
  id?: number;
  /** Yellow adjust handles, page points (shape adjustments, WordArt warp). */
  adjust?: [number, number][];
  /** A line's two ends, page points (its frame has no resize grips then). */
  ends?: [number, number][];
  /** The box whose text is being edited: drawn dashed, no rotate grip. */
  editing?: boolean;
  /** Locked: grips greyed. */
  locked?: boolean;
}

/** Formatting at the caret or across the selection (`null` = mixed). */
export interface FormatState {
  font: string | null;
  size: number | null;
  bold: boolean | null;
  italic: boolean | null;
  underline: string | null; // "none", "single", "double", "wavy", …
  strike: boolean | null;
  doubleStrike: boolean | null;
  superscript: boolean | null;
  subscript: boolean | null;
  smallCaps: boolean | null;
  allCaps: boolean | null;
  color: string | null; // "#RRGGBB" or "auto"
  highlight: string | null;
  style: string | null; // paragraph style name
  charStyle?: string | null;
  align: "left" | "center" | "right" | "justify" | "distribute" | null;
  lineSpacing: number | null;
  list: { kind: "bullet" | "number" | "multilevel"; level: number } | null;
  /** Language tag at the caret (proofing). */
  lang?: string | null;
  /** Free-form extras the host adds without a protocol change (keep UI tolerant). */
  extra?: Record<string, unknown>;
}

/** What a command is right now. */
export interface CommandState {
  enabled: boolean;
  /** Why it is disabled (tooltip). */
  reason?: string;
  /** Toggle commands (Bold, Show/Hide ¶, Track Changes…). */
  checked?: boolean;
  /** Commands with a current value (zoom, view mode, style…). */
  value?: unknown;
}

export interface Patch {
  doc: DocId;
  /** Document revision after the call; tiles carry the revision they were drawn at. */
  rev: number;
  dirty: boolean;
  /** Present when the page count or a page size changed. */
  pages?: PageSize[];
  /** Pages whose picture changed (re-request their visible tiles). `"all"` after zoom-like changes. */
  changedPages?: number[] | "all";
  /** What changed on `changedPages`, page points (optional): the UI re-requests only tiles these touch;
   *  a changed page without a rect here is redrawn whole. */
  changedRects?: PageRect[];
  selection: SelectionGeometry;
  format: FormatState;
  /** States that changed since the last patch (send all on `doc.state`). */
  commands?: Record<string, CommandState>;
  /** Requests the engine makes of the UI: open a dialog, show a message, ask a question. */
  uiRequests?: UiRequest[];
  /** Scroll so this rectangle is visible (caret moved by a command, Go To, Find…). */
  reveal?: PageRect;
  /** View settings when they changed. */
  view?: ViewState;
  /** Document title/name when it changed. */
  title?: string;
  /** Find highlights when they changed (every match of the search, while highlighting is on:
   *  the Navigation pane's search, Find's Reading Highlight); `null` once they are off. */
  find?: FindHighlights | null;
}

export interface FindHighlights {
  rects: PageRect[];
  /** `match[i]`: the match rect `i` belongs to. */
  match: number[];
  /** The selected match, if one is. */
  current: number | null;
  count: number;
}

export interface ViewState {
  /** DOCX: print … focus; PPTX: normal, sorter, notes (Notes Page), reading. */
  mode: "print" | "web" | "draft" | "read" | "outline" | "focus" | "normal" | "sorter" | "notes" | "reading";
  zoom: number; // 1 = 100 %
  showMarks: boolean;
  rulers: boolean;
  gridlines: boolean;
  navigationPane: boolean;
  /** Pages side by side ("one", "multiple", "width"). */
  pageMovement?: "vertical" | "sideToSide";
  darkPage?: boolean;
  extra?: Record<string, unknown>;
}

/** Engine-originated request (engine `push_ui_request`), e.g. `{ kind: "dialog", id: "format.font", … }`. */
export interface UiRequest {
  kind: string;
  [key: string]: unknown;
}

export interface CommandInfo {
  id: string;
  label: string;
  /** `Home › Font` — tab and group in the ribbon, or `File`, or "" for hidden commands. */
  location: string;
  /** Portable shortcut (`Mod+B`). `Mod` = ⌘ on macOS. */
  shortcut: string;
  /** Parameter description (`{"size": number}`). */
  params: string;
  mutates: boolean;
}

export interface DocInfo {
  doc: DocId;
  title: string;
  path?: string;
  format: string; // "docx", "dotx", "doc", "odt", "rtf", "md", …
  readOnly: boolean;
  pages: PageSize[];
}

/** A crash recovery copy (`doc.recoverable`). */
export interface RecoveryCopy {
  id: string;
  /** The file's name, or "Untitled draft". */
  name: string;
  savedAt: string;
  /** The file it was opened from or saved to. */
  path?: string;
}

export type Modifiers = { shift?: boolean; alt?: boolean; ctrl?: boolean; meta?: boolean };

/** A citation found in the document (Key's, or another manager's). */
export interface DocCitation {
  /** Stable while the document is open (host-assigned). */
  id: string;
  /** Who wrote it. "other": a citation field from a manager the host recognises but doesn't read
   *  (RefWorks, Papers, Paperpile, Sciwheel, JabRef…); `manager` names it when known. */
  kind: "key" | "zotero" | "mendeley" | "endnote" | "citavi" | "word" | "other";
  manager?: string;
  /** Round-trip mode: the manager a Key citation is saved back as ("Zotero", "Word"…). */
  origin?: string;
  /** For Key citations: the link address (`key://source/<id>?cite=…`). */
  href?: string;
  /** The text shown in the document. */
  text: string;
  /** Works cited, when the host can tell (Key: from the address; Zotero: from the field JSON). */
  items?: CiteItemRef[];
  /** CSL-JSON items embedded in the citation (Zotero/Mendeley), for import into the library. */
  embedded?: unknown[];
  /** 0 = main text; ≥1 = the footnote/endnote number it sits in. */
  noteIndex: number;
  where: PageRect | null;
  /** Every rectangle of its text (it may wrap or run onto the next page). */
  rects?: PageRect[];
  /** Its paragraph's text just before and after it (up to 60 characters each). */
  before?: string;
  after?: string;
  /** Decks: the slide it is on (0-based; `where` is on that slide unless it is in the notes). */
  slide?: number;
  /** Decks: it is in the slide's speaker notes. */
  notes?: boolean;
  /** Key citations with one link per work: the group id their links carry (kept when written again). */
  group?: string;
  /** The older one-link form: written as one link per work when next written. */
  legacy?: boolean;
  /** Its links no longer match it (works deleted, split or edited by hand): rewrite them. */
  repair?: boolean;
}

/** One piece of a written citation, as Rust (key-citation-links) cuts it: one link per work. */
export interface CitationPiece {
  text: string;
  href?: string;
  works?: number[];
}

/** Same shape as Key's note `CiteItem` (renderer/cite.ts). */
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

/** Every host command: args → result. Binary payloads are noted. */
export interface HostCommands {
  hello: { args: {}; result: { version: string; engine: string } };
  /** Without a document the router goes by `format` (DOCX when absent). */
  "commands.list": { args: { format?: string }; result: CommandInfo[] };

  // Documents
  /** A new document: `format` picks the engine (`"pptx"`; DOCX without), `template` a template file. */
  "doc.new": { args: { template?: string; format?: string }; result: DocInfo & { patch: Patch } };
  /** Opens a file the host reads itself. */
  "doc.open": { args: { path: string; password?: string }; result: DocInfo & { patch: Patch } };
  /** Opens bytes sent as the binary payload (`name` gives the format). */
  "doc.openBytes": { args: { name: string; password?: string }; result: DocInfo & { patch: Patch } };
  /** Saves to `path` (default: where it was opened) atomically; `format` from the extension unless given. */
  "doc.save": { args: { doc: DocId; path?: string; format?: string }; result: { path: string; patch: Patch } };
  /** Answers with the file's bytes as the binary payload (export, Save As in a sandbox). */
  "doc.export": { args: { doc: DocId; format: string }; result: { bytes: number } };
  "doc.close": { args: { doc: DocId }; result: {} };
  /** A document the host already has open (a command made it: UI request `openDocument`): what `doc.open` answers. */
  "doc.attach": { args: { doc: DocId }; result: DocInfo & { patch: Patch } };
  /** Full state (all command states) — on open, after reconnect, when unsure. */
  "doc.state": { args: { doc: DocId }; result: Patch };
  /** Key's autosave: the copy is taken at once, written atomically on the host's writer thread,
   *  answered when written. Not dirty and already saved at `path` → `{ saved: false }`. `expect`:
   *  the file as Key last saw it; errors start `CHANGED_ON_DISK:`, `MISSING_ON_DISK:` or (a format
   *  it doesn't write: .doc, Markdown…) `AUTOSAVE_UNSUPPORTED:`. Follow with `doc.markSaved`. */
  "doc.autosave": {
    args: { doc: DocId; path?: string; expect?: { mtime: number; size: number } };
    result: { saved: false } | { saved: true; path: string; revision: number; mtime: number; size: number };
  };
  /** After a written autosave: clean when nothing changed since `revision`; the document's file is `path` now. */
  "doc.markSaved": { args: { doc: DocId; revision: number; path?: string }; result: { patch: Patch } };
  /** Recovery copies an earlier run left (needs `KEY_DOCX_RECOVERY_DIR`), newest first. */
  "doc.recoverable": { args: { format?: string }; result: RecoveryCopy[] };
  /** Opens a recovery copy as a new, dirty document (its original file as `path` when known). */
  "doc.openRecovered": { args: { id: string; format?: string }; result: DocInfo & { patch: Patch; recovered: RecoveryCopy } };
  /** What a new document would be called: its title property, else its first line (≤ 60 characters); null while it has neither. */
  "doc.nameHint": { args: { doc: DocId }; result: { name: string | null } };
  "doc.discardRecovered": { args: { id: string; format?: string }; result: {} };

  // Commands
  "cmd.run": { args: { doc: DocId; id: string; params?: unknown }; result: { value: unknown; patch: Patch } };
  /** Runs commands as one undo step, all or nothing (a dialog's OK): on an error nothing is applied. */
  "cmd.runSteps": { args: { doc: DocId; commands: { id: string; params?: unknown }[] }; result: { values: unknown[]; patch: Patch } };
  // Proofing both editors answer alike (the office kit's, plugins/org.key.office/crates/key-office/kit/src/proof.rs).
  /** The proofing languages the Language dialog lists (`also`: a document's own, when not among
   *  them), with how each is spelled: Key's dictionaries, macOS's spell checker, or not at all. */
  "proof.languages": { args: { doc: DocId; also?: string[] }; result: { languages: { tag: string; check: "dictionary" | "system" | "browser" | "none" }[] } };
  /** Key's user dictionary (every document and deck reads it, Add to Dictionary writes it). */
  "proof.dictionary": { args: { doc: DocId; add?: string[]; remove?: string[] }; result: { words: string[]; file: string | null } };
  /** States for these commands (ribbon tab shown, menu opened). */
  "cmd.states": { args: { doc: DocId; ids: string[] }; result: Record<string, CommandState> };
  /** Live preview (gallery hover): renders as if `id` ran, without changing the document. `null` id ends it. */
  "cmd.preview": { args: { doc: DocId; id: string | null; params?: unknown }; result: { patch: Patch } };

  // Input
  "input.text": { args: { doc: DocId; text: string }; result: { patch: Patch } };
  /** A key the UI did not handle itself, in `KeyboardEvent.code`/`key` terms; the host's keymap decides. */
  "input.key": { args: { doc: DocId; key: string; code: string; mods: Modifiers; repeat?: boolean }; result: { handled: boolean; command?: string; patch: Patch; /** Set when the key ran Copy or Cut: what to put on the system clipboard. */ clipboard?: { html: string; text: string; rtf?: string } } };
  /** IME preedit (marked text) and its caret; `text: ""` clears it. */
  "input.compose": { args: { doc: DocId; text: string; cursor: number }; result: { patch: Patch } };
  "input.commitComposition": { args: { doc: DocId; text: string }; result: { patch: Patch } };
  /** Paste: `html`/`text`/`rtf` and/or an image as the binary payload. */
  "input.paste": { args: { doc: DocId; html?: string; text?: string; rtf?: string; imageMime?: string; mode?: "keepSource" | "merge" | "textOnly" }; result: { patch: Patch } };
  /** Copy/cut: the selection as html, text and rtf. */
  "input.copy": { args: { doc: DocId; cut?: boolean }; result: { html: string; text: string; rtf?: string; patch: Patch } };

  // Pointer (page points; `zoom`: the zoom shown, for engines whose hits allow a few screen px)
  "pointer.down": { args: { doc: DocId; page: number; x: number; y: number; clicks: number; button: 0 | 1 | 2; mods: Modifiers; zoom?: number }; result: { patch: Patch; cursor?: string; capture?: boolean } };
  "pointer.move": { args: { doc: DocId; page: number; x: number; y: number; mods: Modifiers; buttons: number; zoom?: number }; result: { patch?: Patch; cursor?: string; hover?: Hover; /** Handles the pointer shows (a table's move and resize handles under it). */ handles?: Handle[] } };
  "pointer.up": { args: { doc: DocId; page: number; x: number; y: number; mods: Modifiers; zoom?: number }; result: { patch: Patch } };

  // Rendering
  /** Tile `size`×`size` px at `scale` px/pt; binary payload: straight RGBA8, row-major, `w`×`h`. */
  "render.tile": { args: { doc: DocId; page: number; scale: number; tx: number; ty: number; size: number; dark?: boolean; prio?: RenderPrio }; result: { rev: number; w: number; h: number } };
  /** Page thumbnail fitting `maxW`×`maxH` px; binary RGBA8 (background priority). */
  "render.thumb": { args: { doc: DocId; page: number; maxW: number; maxH: number; prio?: RenderPrio }; result: { rev: number; w: number; h: number } };
  /** Waiting tiles and thumbnails the view no longer shows answer "Cancelled": `tiles` by place,
   *  `thumbs` by page (`true`: every waiting thumbnail); neither: all of the document's work. */
  "render.cancel": { args: { doc: DocId; tiles?: { page: number; scale: number; tx: number; ty: number }[]; thumbs?: number[] | true }; result: { cancelled: number } };
  /** The document is put away (a background tab): its waiting work and cached tiles go. */
  "render.release": { args: { doc: DocId }; result: { cancelled: number } };
  "render.stats": { args: {}; result: Record<string, number> };

  /** Named styles, for the ribbon's style gallery (engines with styles). */
  "query.styles": { args: { doc: DocId }; result: { name: string; kind: "paragraph" | "character" | "table" | "list" | "linked"; quick: boolean; builtIn: boolean; inUse: boolean }[] };
  "query.fonts": { args: {}; result: { family: string; installed: boolean; cloud?: boolean }[] };
  /** Generic: any engine `query.*`/inspector the UI needs without a protocol change. */
  query: { args: { doc: DocId; name: string; params?: unknown }; result: unknown };

  // Citations (Key)
  "cite.list": { args: { doc: DocId }; result: DocCitation[] };
  /** Inserts a Key citation at the selection (replacing it) and returns its id. `note` 1/2: in a new
   *  footnote/endnote at the selection (note styles), one undo step. */
  "cite.insert": { args: { doc: DocId; href: string; text: string; note?: 0 | 1 | 2 }; result: { id: string; patch: Patch } };
  /** Moves citations into new footnotes (`note` 1) or endnotes (2) at their place, or back into the
   *  text (0) at the note mark, removing a note that held only the citation (Zotero's style-class
   *  switch). One undo step. */
  "cite.place": { args: { doc: DocId; ids: string[]; note: 0 | 1 | 2 }; result: { patch: Patch } };
  /** Selects a citation's text (Check References › Show, the edit popover); reveals it. */
  "cite.select": { args: { doc: DocId; id: string }; result: { patch: Patch } };
  /** Removes a citation (and a note that held only it). */
  "cite.remove": { args: { doc: DocId; id: string; mergeUndo?: boolean }; result: { patch: Patch } };
  /** The citation at the caret or around the selection, if any. */
  "cite.at": { args: { doc: DocId }; result: DocCitation | null };
  /** Rewrites citation texts in one undo step (after a batch format), optionally their addresses.
   *  `mergeUndo`: join the previous undo step (the insert or edit this render follows). */
  "cite.apply": { args: { doc: DocId; updates: { id: string; text: string; href?: string; pieces?: CitationPiece[] }[]; bibliography?: BibliographyUpdate; mergeUndo?: boolean }; result: { patch: Patch } };
  /** Inserts the bibliography block at the selection (one per document; anchored by bookmark `_Key_Bibliography`). */
  "cite.insertBibliography": { args: { doc: DocId; entries: BibliographyEntry[]; hangingIndent: boolean }; result: { patch: Patch } };
  /** Replaces foreign citations with Key citations (ids from `cite.list`). */
  "cite.convert": { args: { doc: DocId; conversions: { id: string; href: string; text: string; pieces?: CitationPiece[] }[] }; result: { patch: Patch; skipped?: string[] } };
  /** Stores Key's document citation data (style, locale, CSL-JSON of cited works) in a custom XML part. */
  "cite.setData": { args: { doc: DocId; data: CiteData }; result: {} };
  "cite.getData": { args: { doc: DocId }; result: CiteData | null };
  /** Round-trip mode off: the citations are saved as Key's from now on. */
  "cite.useKeyFormat": { args: { doc: DocId }; result: { was: string | null } };
  "cite.setFormat": { args: { doc: DocId; format: "key" | "zotero" | "endnote" }; result: { format: string; changed: boolean; roundTrip?: RoundTripInfo | null } };
  /** Text of the paragraph around the selection (up to 80 characters each side), for the finder's header. */
  "cite.context": { args: { doc: DocId }; result: { before: string; after: string } };
}

/** Key's citation data stored in the document. Unknown fields are kept as they are. */
export interface CiteData {
  style?: string;
  locale?: string;
  /** CSL-JSON of the works cited (so the document can be formatted without the library). */
  items?: unknown[];
  /** Fingerprint of the last render written to the document (skip rewriting it on open). */
  rendered?: string;
  /** The user's answers to “likely in your library” (Confirm / Not the same), by work identity
   *  (`doi:…`, `t:…`): the library work it is (`same`) or isn't. Kept so they survive a save. */
  links?: Record<string, { id: string; same: boolean }>;
  /** Set by the host (never stored): the document came with another manager's citations, which
   *  are Key citations while it is open and are saved back in that manager's format. */
  roundTrip?: RoundTripInfo;
}

/** A document in round-trip mode (DOCX: Zotero, Mendeley, Word, EndNote; weak: Citavi, Papers…). */
export interface RoundTripInfo {
  format: "zotero" | "mendeley" | "word" | "endnote" | "citavi" | "other";
  /** "Zotero", "Mendeley", "Word", "EndNote", "Citavi", "Papers"… */
  manager: string;
  /** full: edits and new citations are the manager's; partial (EndNote): new citations lack its
   *  record; weak: its citations stay as they are and new ones are Key's. */
  support: "full" | "partial" | "weak";
  converted: number;
  kept: number;
  /** One line to show ("Zotero document — citations stay Zotero-compatible."). */
  notice?: string;
  /** The document's own style (a CSL id or Word's style name), and Key's id for it. */
  docStyle?: string;
  styleId?: string;
}

export interface BibliographyEntry {
  id: string;
  /** Formatted entry as HTML (`<i>`, `<b>`, `<sup>`, `<span style="font-variant:small-caps">`). */
  html: string;
  text: string;
}
export interface BibliographyUpdate {
  entries: BibliographyEntry[];
  hangingIndent: boolean;
}

export interface Hover {
  /** `footnote`: a footnote or endnote reference (`note` says which), `text` the note's text;
   *  `revision`: a tracked change (`action`, `author`, `date`, `text` the changed text);
   *  `comment`: commented text (`text` the comment); `field`: a field (`text` its code);
   *  `citation`: Key's citation (`href`) or another manager's (`citationId`). */
  kind: "link" | "citation" | "comment" | "revision" | "field" | "footnote";
  rect: PageRect;
  text?: string;
  href?: string;
  citationId?: string;
  author?: string;
  /** ISO 8601. */
  date?: string;
  action?: "Inserted" | "Deleted" | "Formatted" | "Moved" | "Moved from";
  commentId?: number;
  /** A field's name (`PAGE`, `REF`…). */
  field?: string;
  note?: "footnote" | "endnote";
}

/** Unsolicited events (frame id 0). */
export type HostEvent =
  | { event: "doc.patch"; patch: Patch } // async change: autosave state, recovery, proofing finished
  | { event: "doc.closed"; doc: DocId }
  /** The record a document keeps its recovery copy in changed (its first copy; null once saved). */
  | { event: "doc.recovery"; doc: DocId; id: string | null }
  | { event: "log"; level: "info" | "warn" | "error"; message: string };

export type CommandName = keyof HostCommands;
export type Args<C extends CommandName> = HostCommands[C]["args"];
export type Result<C extends CommandName> = HostCommands[C]["result"];

/** A render request's priority, best first: the tile under the caret, visible, prefetch, background. */
export type RenderPrio = "caret" | "visible" | "prefetch" | "background";

