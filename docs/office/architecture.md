# Key DOCX editor: architecture

The office host as a whole (one process for DOCX and PPTX, where each part lives, why) is
[office-architecture.md](office-architecture.md); this page is the DOCX editor in it.

```
Key renderer (React)                Electron main             key-office-host (Rust, native)
┌──────────────────────────┐  IPC   ┌─────────────┐  stdio    ┌──────────────────────────────┐
│ @key/docx-ui             │◀──────▶│ OfficeHost  │◀─────────▶│ Sessions (wordcraft-engine)  │
│  DocxEditor              │        │ (framed,    │  frames   │ layout → display list        │
│   ├ Ribbon / QAT / panes │        │  like       │           │ render tiles (vello_cpu)     │
│   ├ DocumentView (tiles, │        │  RustHost)  │           │ hit test, caret, selection   │
│   │  caret, selection)   │        └─────────────┘           │ keymap, IME, commands        │
│   ├ InputSink (IME)      │                                  │ file IO (atomic save)        │
│   │                      │                                  │ (+ PPTX sessions, deckcraft) │
│   └ Citations (provider  │── Key's cite/library APIs ──▶ key-desktop-host (key-cite)       │
│      from the host app)  │                                  └──────────────────────────────┘
└──────────────────────────┘
```

## Principles

1. **One round trip per keystroke.** Every mutating call (`cmd.run`, `input.*`, `pointer.*`)
   answers with a `Patch`: the new revision, the selection geometry, the formatting state at the
   caret, which commands changed state, and which pages changed. The UI draws the caret and
   selection from the patch at once and asks only for the tiles it shows that changed.
2. **The engine draws pages, the UI draws everything else.** Pages arrive as RGBA tiles (512 px
   squares at a scale). Caret, selection, find highlights, drag feedback, table and object handles
   are drawn by the UI from geometry the host sends (page points).
3. **Commands are the only verbs.** The ribbon, shortcuts, menus, dialogs and the command search
   all run engine command ids (`font.bold`, `para.alignCenter`, …). Commands the egui front end
   implemented itself (`ui.*`: dialogs, panes) are implemented by the Key UI; their engine work
   still goes through engine commands.
4. **Citations are Key's.** A citation is a hyperlink with the same address as in Key's notes
   (`key://source/<id>?cite=<items>`), its text the formatted citation. The host lists and
   rewrites citations; the host app formats them with key-cite in one batch per document.
   Zotero, Mendeley, EndNote and Word citations are kept as they are and can be converted.
5. **Shared text model later.** Key will move notes, DOCX and possibly LaTeX onto one shared
   `key-text-model`. Keep the UI's document-facing code behind `EngineClient` and keep
   citation logic format-independent (`CiteItem` is the same type as in notes).

## Coordinates

Page geometry is in points with the origin at the page's top left. 100 % shows pages at 96 dpi
like Word and Key's PDF reader: CSS px = points × zoom × 4/3, and tile scale (device pixels per
point) is that × `devicePixelRatio`. Use `editor.toClient(rect)` / `editor.caretRect()` rather
than doing this maths yourself.

## A keystroke's cost

Layout is incremental in Print Layout (`crates/layout/src/incr.rs`): the layout cache keeps the
last pass's walk state at the first block of each page, and the next layout of the edited
document resumes a dozen blocks before the first edited block and stops at the first page whose
starting state is the old one's, taking the old pages from there; headers and footers of pages
whose inputs didn't change are handed back too. Anything it doesn't model (other views, edits
outside the body, linked text boxes, floats above their anchors, balanced columns, vertical
sections) lays the document out in full. `WORDCRAFT_VERIFY_INCREMENTAL=1` checks every
incremental layout against a full one (a difference panics); `WORDCRAFT_NO_INCREMENTAL=1` turns it
off. The host hashes page prints field by field to find the changed pages, and builds a page's
draw items once for all its tiles.
