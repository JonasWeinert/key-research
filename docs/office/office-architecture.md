# Office editors in Key: one host, one frame (DOCX + PPTX)

Status: decided by the office spike (branch `office-spike`, commit e13a298f), 2026-11-29; wave 0
carried out the same day (see "Wave 0: as built" below). The spike's own code (`crates/key-office-host/`,
`spike/drive.py`, `spike/build-variants.sh`, `spike/ui-surface.py`) stays on that branch.

The question: Key edits DOCX through `key-docx` (Key's WordCraft fork: native host
`key-docx-host`, TS UI `@key/docx-ui`). PPTX is next, on `key-pptx` (Key's DeckCraft fork). How do
the two share the host and the editor frame, with nothing done twice and resources spent once, as
in the PDF pipeline, while both forks stay cheap to merge from upstream?

## Decision

1. **One host process, `key-office-host`**, links both engines: wordcraft (key-docx) and
   deckcraft (key-pptx). It shares the framing, the dev WebSocket, the router, **one render queue
   with one worker pool, one tile cache and one byte budget**, idle trimming, priorities and
   extraction. One worker is kept for the caret's and visible tiles, workers drawing thumbnails
   run at utility QoS, and the DOCX back-end opens files on opener threads, off the command
   thread that answers typing (see [host-protocol.md](host-protocol.md)). There is no separate `key-pptx-host`.
2. **Both forks pin the same craft-libs revision**, and Key checks this. With one revision the
   combined graph has each of its 46 craft-libs crates once. With two, 10 of them (craft-pdf,
   craft-drawingml, craft-opc, craft-xml, …) would be built twice.
3. **The office frame is Key's code and lives in Key's repository.** The forks go back to
   *upstream plus engine patches*: `plugins/org.key.office/crates/key-office/` holds the kit, the DOCX and PPTX
   back-ends and the host binary, and `apps/key-office/packages/` holds `office-kit`, `docx-ui`
   and `pptx-ui`. The fallback, if the forks must stay self-contained, is a third repository
   `key-office-kit` (see Options).
4. **`@key/office-kit`** (TS) holds the generic editor frame: the ribbon framework, controls,
   dialog kit, pane column, canvas tile store and IME sink, transport, controller base, icons and
   the citation UI. `@key/docx-ui` and `@key/pptx-ui` are thin on top of it. Measured: 51 % of
   today's `@key/docx-ui` moves into the kit.
5. **PPTX citations** are a run hyperlink to Key's address (`key://source/<id>?cite=…`, the same
   as notes and DOCX). The data goes in tags (`p:custDataLst` → `ppt/tags/tagN.xml`): deck tag
   `KEY_CITATION_DATA` (CSL-JSON of document-only works), a shape tag listing that shape's
   citation ids, and a slide tag `KEY_SLIDE` that gives each slide a stable id for links. The
   spike proves that all of it survives key-pptx's writer and reader.

## Wave 0: as built

| Path | Package | What |
|---|---|---|
| `plugins/org.key.office/crates/key-office/Cargo.toml` | workspace | Its own workspace (like `key-desktop-host`), with the union of the forks' patches this graph uses (krilla, epaint_default_fonts) and a lock that began as the union of the forks' locks, so the DOCX graph has exactly key-docx's versions |
| `plugins/org.key.office/crates/key-office/kit` | `key-office-kit` | Framing (`ipc.rs`), dev WebSocket (`ws.rs`), router (`host.rs`: `Backend`, `Router`, `run_stdio`, `host.engines`, the merged `host_priority_table`), the one renderer (`render.rs`: `Snap`/`TileSource`, queue, priorities, supersede/cancel/release, the LRU tile cache in anonymous mappings, idle trim, stats) and the document id allocator (`render::Ids`: ids from 1, unique across engines, each with its owner), `Settings` (recovery folder, author, app name, Language packs from the `KEY_DOCX_*` variables), `lower_priority` |
| `plugins/org.key.office/crates/key-office/docx` | `key-office-docx` | The DOCX back-end: key-docx's `crates/key-host` minus the plumbing (cite, managers, package workarounds, queries, states, pointer, keys, crop, hover, spelling provider, extraction, `Core`). `Core::new` takes the kit's renderer and allocates ids from it; its tiles are a `TileSource` (`render.rs`, with the per-page draw items) |
| `plugins/org.key.office/crates/key-office/pptx` | `key-office-pptx` | The PPTX back-end, the spike's: `doc.new {format: "pptx"}`, `doc.open`, `doc.openBytes`, `doc.state`, `cmd.run`, `commands.list`, `doc.save`, `doc.close`, `query.text`, tiles, thumbnails (per-slide revisions from `Arc<Slide>` identity) and `--extract`; `tests/citations.rs` is the spike's round trip |
| `plugins/org.key.office/crates/key-office/macspell` | `key-office-macspell` | macOS's spell checker (was `key-docx-macspell`) |
| `plugins/org.key.office/crates/key-office/host` | `key-office-host` (bin) | stdio, `--dev-ws`, `--extract` (by extension); `tests/office.rs`: a document and a deck in one host and one cache |
| `plugins/org.key.office/ui/docx-ui` | `@key/docx-ui` | key-docx's `packages/key-docx-ui`, an npm workspace member now; its dev harness runs `key-office-host --dev-ws` from this checkout |
| `docs/office/` | | key-docx's `docs/key/` and this document |

History: `crates/key-host`, `crates/key-macspell`, `packages/key-docx-ui` and `docs/key` came with
their history (`git filter-repo --path … --path-rename …` on a clone of key-docx main at
10f5957c, merged with `--allow-unrelated-histories`), then a commit that only renames the files
that moved into the kit and host, so `git log --follow` and `git blame` reach the fork's commits.
The fork keeps upstream plus engine patches (`docs/key/engine-changes.md`, a short `KEY.md`).

Electron: `main/office-host.ts` (`OfficeHost`, was `DocxHost`) runs `key-office-host`
(`KEY_OFFICE_HOST_EXECUTABLE`, packaged as `backend/key-office-host`); DOCX tabs and the
renderer's port protocol are unchanged, PPTX tabs come in wave 1. `build-backend.mjs` checks the
craft-libs lockstep (`vendor-update.mjs check craft-libs`) and builds the host with
`CRAFT_I18N_DIR`.

Measured after the move (release, `CRAFT_I18N_DIR` set in both; footprint, RSS in brackets):

| | key-docx-host (before) | key-office-host |
|---|---|---|
| Binary | 69.4 MB | 93.4 MB |
| `key-citations.docx` open and drawn (`drive.py`) | 25.6 MB (59.8) | 26.6 MB (60.9) |
| Two processes (DOCX host + a host with only the small / big deck) | 60 MB / 115 MB (120 / 176 RSS) | one process: 51 MB / 106 MB (89 / 144 RSS) |
| Key, two long EndNote documents open (`bench-docx.cjs`, 2 runs each) | 411–424 MB | 427–432 MB |
| Typing in the 208-page document: round trip / caret p50 | 5.4–5.8 / 18.4–19.2 ms | 5.6–5.7 / 18.9 ms |

Again with decks in Key (release, `bench-docx.cjs` with `--deck`: the two EndNote documents, then
presmethods.pptx opened beside them and typed in; 3 runs; office host footprint, RSS in brackets):

| | Before | After the picture fix (key-pptx `images::decode_for`, `release_unused_pictures`) |
|---|---|---|
| Typing in the 208-page document: round trip / caret p50 | 5.7 / 18.7 ms | 5.4–5.7 / 18.9–19.0 ms |
| Office host, two documents open | 434 MB (538) | 415–423 MB (533–535) |
| … and the deck open and drawn | 600 MB (709) | 418–426 MB (541–542) |
| … after typing on its slide / idle | 669 / 683 MB | 485–495 / 450–459 MB |
| Deck: slide / rail drawn; typing round trip / caret p50 | 690 / 699 ms; 4.7 / 21.5 ms | 532 / 541–543 ms; 4.8–5.1 / 21.9 ms |

The deck's slide 1 is a 324 KB metafile layout picture: the six render workers each decoded their
own copy (+225 MB for one slide, the freed copies resident) and a closed deck's pictures stayed
in DeckCraft's 512 MB cache. Now one thread decodes and the others wait, `doc.close` releases the
closed deck's pictures and the PPTX back-end trims them to 48 MB once drawing has idled 20 s.
Typing on a slide grows the shared tile cache to its 64 MB budget (trimmed when idle), as typing
in a document does.

Differences from the plan: document ids come from one allocator (no 2⁴⁰ split); the PPTX
command thread blocks on its queue (the DOCX back-end's idle tick trims the shared cache), and
`doc.close` releases a document in its engine, not in the router.

## Wave 1: decks in Key (pptx-key)

| Path | What |
|---|---|
| `main/office-host.ts` | `WORD_EXTENSIONS`, `PRESENTATION_EXTENSIONS`, `officeKind(path)`; `recoverable()` lists both engines' copies, each with its `format` (requests without a document say `format: "pptx"` for decks); `thumbnail(path, edge)` draws a deck's first slide (`doc.open`, `render.thumb`, `doc.close`) for `key:thumbnail` |
| `main/index.ts` | Document tabs carry `format`; New Presentation (File menu, the sidebar's create menu, the editor's File › New), Open Document… lists decks, Save As and Export Presentation per kind, print through `doc.export {format: "pdf"}`, recovery per engine, Finder/Dock decks open in tabs, tab kind `presentation` |
| `main/document-files.ts` | A new deck's first save is `<title>.pptx` in Documents; `.ppt` is read-only like `.doc` |
| `renderer/office/` (was `renderer/docx`) | `DocumentPane` picks the editor by kind (`DocxEditor` or `@key/pptx-ui`'s `PptxEditor`); autosave, banners, recovery, reveal and residency are shared; `reveal.ts` `revealInDeck` (`slide:<key>` through `revealSlide`, a passage through `query.text`) |
| `crates/key-store` | Deck extensions are kind `document`; search and link labels take `slide:` anchors; the [[ picker lists slides |
| `crates/key-index` | `DocumentSection.notes`; `chunk_document` puts every slide in the picker and its notes in its passages |
| `scripts/smoke-pptx.cjs`, `scripts/lib/pptx.cjs` | A hand-written deck through the flows above |

## Wave 2: the PPTX host to DOCX's standard (pptx-host, P4)

| Area | As built |
|---|---|
| Spelling | The kit's `proof` module, which every engine shares. It holds macOS's spell checker (moved from the DOCX back-end, which now installs it as WordCraft's provider), Language packs (`configure`), Ignore All and Add to Dictionary (one list and one user dictionary per process), and a proofing worker (`Proofer`) that checks paragraphs off the command threads. The PPTX back-end's `patch.proofing` carries the current slide's marks (shapes, cells, notes) with their squiggles. Patches never wait: checks still running set `pending`, and their results go out as `doc.patch` events on the idle tick, which runs every 60 ms while a check is pending. Commands: `proof.suggest/replace/ignore/learn/list/check` |
| Notes | A second text story. `notes.view {width, ink?}` lays the notes out at the pane's width in DeckCraft's text engine (the notes master's style, 12 pt), and `notes.render` draws them: text in the automatic colour in `ink` (the pane's theme text colour, black when not given; a theme change sends it again and the notes are drawn anew), colours the notes set as they are. `pointer.* {story: "notes"}`, keys, typing, IME and `format.*` edit them; the host handles the line keys (↑↓, Home/End, ⌘←/→). Geometry goes out in `selection.notes` and `notesLayout` |
| changedRects | Per changed slide, the boxes (outline, effects, text overflow, table rows) of the shapes that changed, came, went or moved in z-order, plus the shapes whose editing began or ended. The whole extent goes out when the master, layout, background or colours change. A slide whose picture didn't change (a notes edit) keeps its tile revision and isn't in `changedPages` |
| Crop | Crop mode works on turned and flipped pictures, in the picture's own space |
| `cite.setData` | Part of the undo step it follows. The same data again is no edit |
| Format state | Mixed (null) values across a text range or several shapes, text colour, highlight, underline style names, and for shapes: fill and line transparency, the fill's detail, line style, effects, text body and `mixed` |
| Presenting | `show.start/next/prev/goto/stepDone/status/frame/end` on DeckCraft's `ShowState`. Frames are drawn as in the show (no prompts or chrome), with animation state at `t` and transitions composited |
| Citations | Runs linked to Key's address carry their text's colour and underline (drawn as text, not as links) |

Engine change (key-pptx `key/p4`, local): `render::shape_extent` made public.

## Wave 2: citations and presenting (pptx-key)

| Path | What |
|---|---|
| `plugins/org.key.office/ui/pptx-ui/src/citations/` | `PptxCitationTarget`: the kit's `CitationTarget` on the deck's `cite.*` (no footnotes, no other managers; Bibliography makes a "References" slide at the end unless the deck has the bibliography box); the Citations group on Insert; `caret.left/right` as `text.move`; `citeInNotes` (`text.edit {notes}` then Insert Citation) |
| `plugins/org.key.office/ui/pptx-ui/src/notes/NotesPane.tsx` | `@` after a space and ⌃⌘C open Key's finder in the notes; notes holding citations are written as one `cmd.runSteps` edit of the changed range, so their links stay |
| `plugins/org.key.office/ui/office-kit` | `DocCitation.slide/notes` carried into `CitationInfo.slide/inNotes` (the pane says "slide 3 · notes"); `HostIntegration.present` |
| `apps/key/src/main/slide-show.ts`, `renderer/show/` | Slide Show, From Current Slide, Rehearse Timings: the show window full screen (simple full screen on macOS) on the display Key's window is not on, the presenter view on Key's display (current and next slide, notes, timer, clock, slide strip, black/white, laser, swap displays). The audience window owns the show through the host's `show.*` (frames as RGBA, transitions and steps on the UI's clock) and falls back to slide-by-slide PNGs on a host without it; the presenter view sends commands through the main process. Ending puts the deck at the slide it ended on; a rehearsal offers to keep the timings (`cmd.runSteps` of `transition.timing` + `show.setup {useTimings}`) |
| `apps/key/src/main/index.ts` | File › Print Presentation (slides, notes pages, handouts) and Export Presentation › PDF, Notes Pages / Handouts through `doc.export {format: "pdf", params}`; `print-document` takes `layout`/`perPage` |
| `renderer/office/DocumentInfo.tsx` | A deck's Info: its properties (`file.properties`), slides, hidden slides, sections, words on slides and in notes, dates, where it is kept |

## Wave 2: PowerPoint's editor surface (pptx-ui, P5)

| Area | As built |
|---|---|
| Shared bodies | `office-kit/src/dialogs/shared/` (Font, Paragraph, Tabs, Language, Find / Replace, Symbol, Link, Date and Time, Paste Special, Chart, SmartArt) and `office-kit/src/panes/{fill-line,threads}.tsx`, bound per editor; Word unchanged |
| Dialogs | Every DeckCraft dialog with a ribbon entry, plus PowerPoint's own (`pptx-ui/src/dialogs/{shared,design,format}`); a command run without its input opens its dialog, engine requests (`font`, `paragraph`, `tabs`, `columns`, `dateTime`, `photoAlbum`, `themeColors`, `themeFonts`, `sizePosition`) open by id |
| Panes | Format Shape, Format Background, Selection, Animation, Comments (`pptx-ui/src/panes`); Design Ideas off |
| Galleries | Themes, variants and quick styles in the deck's own colours and fonts; transitions, animations, picture styles, recolours from the engine's lists |
| Canvas | Turned carets and selection quads, input-method underlines, drawing tools, drag feedback, gridlines, guides; pasteboard content; untouched tiles kept through `changedRects` (offset by the extent) |
| Host wave 2 in the UI | Notes story, proofing marks and menu, `proof.list` Spelling, the richer format state on the ribbon and in Format Shape |
| Key | The editor is a lazy chunk (`DocumentPane.tsx`); `revealSlide` asks `doc.slideOf` for keys the slide list doesn't know |
| Sweep | `office-kit/dev/sweep-kit.mjs` with docx-ui's and pptx-ui's `dev/sweep.mjs` on it |

## Wave 2 backlog (W-BACKLOG, pptx-host)

| Area | As built |
|---|---|
| Enabled = runs | DeckCraft's `enabled` for Regroup (the objects the latest Ungroup freed, one selected; it now regroups them under the old name), Delete Layout (unused, not the only one), Edit Photo Album (a slide of an album), Previous / Next Comment, Poster Frame (a video), animation Timing / Effect Options (an animated selection), the Animation Painter (an animated shape), SmartArt Promote / Demote / Remove / Add Picture (a node selected); Split Cells on a plain cell asks for rows × columns (`splitCells`, `table.split {rows, cols}`); parameters that name a target still run (`cmd::names_its_target`). The host steps the ribbon's Previous / Next Comment from the comment they last went to (`DocEntry.comment_at`) and reports `proof.check` with the states |
| SmartArt | Node commands act on the selected node (a shape of the graphic or the paragraph typed in) and keep it selected |
| Slides from Outline | Decks without a Title and Content layout use the layout with a title and a body placeholder, else text boxes |
| Animation preview | Animation Pane ▸ Play From / Play All: `show.preview {doc, slide, from?}` and `show.previewFrame {doc, slide, time, width, height}` (the slide on one "play everything" clock, no show), played in a layer over the slide on the canvas (`pptx-ui/src/canvas/preview.ts`); any click, key, slide change or edit stops it |
| Dialog state | `document.inspect` lists `customShows`, the current slide's `headerFooter` and the edited surface's `placeholders`; Custom Shows, Header & Footer and the placeholder dialogs start from them (the select-all probe is gone) |
| Presenting | Show and preview frames on the shared render workers; the presenter view's Next shows the current slide's next build (`show.frame {next: true}`); Morph between any two slides the show shows (`render::render_morph`) |
| Pointer modes | Set Transparent Color (one click on the selected picture), Draw Table (each drag on a table splits the cells it crosses; a box dragged on an empty area draws a one-cell table there, previewed as a rectangle, and a click there puts the pencil away) and the table Eraser (each click merges across a border) are host modes (`pptx/src/modes.rs`): the command without parameters toggles one, its state is `checked`, Esc / another tool / crop ends it, the pencil's line shows as a line preview |
| Canvas | Slide squiggles keep 3.5 CSS px at any zoom (`Decoration.thickness`); the notes are the controller's second story (`EditorController.setStory`: focus and caret popovers go to the notes while they are edited), replacing the instance overrides |
| Spelling | Change All is one undo step across slides (`proof.replace {changes: [{id, text}]}`) |

Gaps left: the canvas preview draws the
slide as the show does (no placeholder prompts while it plays); View › New Window stays declined
in Word documents (decisions, 2026-11-29).

## What the spike built and proved

`crates/key-office-host/` (its own Cargo workspace, like `key-desktop-host`):

- `kit/` (`key-host-kit`): Key's framing (key-docx's `ipc.rs`, moved unchanged), the dev
  WebSocket (key-docx's `ws.rs`, with the host as a parameter), a **render queue and cache over a
  `TileSource`/`Snap` trait** (key-docx's `render.rs` with the engine taken out), and a `Router`.
  The router answers `render.*` itself and sends other commands to the engine that owns the `doc`,
  or that opens the path's extension.
- `src/docx.rs`: key-docx-host's `Core` unchanged (sessions, patches, citations, autosave,
  recovery). Its tiles come from the shared renderer, which reads the snapshots `Core` publishes.
- `src/pptx.rs`: deckcraft `Session`s behind the same seam, with a minimal command set (`doc.open`,
  `cmd.run`, `doc.save`, `doc.close`, `query.text`, `commands.list`) plus tiles and thumbnails.
  Slides are pages. **Per-slide revisions come from `Arc<Slide>` identity**: deckcraft's history
  shares unchanged slides, so an edit invalidates only the slides it touched.
- `--extract <path>` for DOCX (key-docx's extraction) and PPTX: one section per slide with
  `anchor`, title, body paragraphs and `notes`.
- `tests/pptx_citations.rs`: a citation on a slide round-trips through PPTX, covering the run link,
  shape tags, deck tags and slide tags. Status: **passes**.
- `spike/drive.py` drives any host over stdio and measures it. `spike/build-variants.sh` builds
  the combined host, a PPTX-only host and a DOCX-only host. `spike/ui-surface.py` sizes the UI.
- `vendor/key-pptx`: a spike submodule. Its pin is a **local, unpushed** commit on the fork's
  `office-spike` branch that moves craft-libs from 8fa4db64 to key-docx's 0b8bbaf4 (30 commits
  ahead, fast-forward). deckcraft-engine builds there unchanged.

The combined host opens a .docx and a .pptx in one process and renders a tile, a thumbnail and a
cached tile of each. It then runs `slide.new` on the deck: slide 0's tile is not rendered again.

### Measurements

Apple Silicon, 12 cores, release profile of both forks (`opt-level 3`, thin LTO, 16 codegen units),
no `CRAFT_I18N_DIR` or `CRAFT_FONTS_DIR`. Memory is macOS physical footprint (`footprint`; RSS in
brackets). The documents are key-docx's `key-citations.docx` fixture and a two-slide python-pptx
deck. "Big" is a real 9-slide, 8.6 MB lecture deck.

| | DOCX host (fork, today) | DOCX-only host (kit) | PPTX-only host (kit) | **Two processes** | **Combined** |
|---|---|---|---|---|---|
| Binary | 66.1 MB | 66.5 MB | 32.6 MB | 99.1 MB | **90.4 MB** (−8.7 MB) |
| Relink after a change (thin LTO) | — | 129 s | 57 s | 186 s | **136 s** |
| Footprint, started, idle | 2.8 MB | 3.0 MB | 2.3 MB | 5.3 MB | **3.5 MB** |
| Footprint, docx + pptx open and drawn | 25.6 MB | 25.6 MB | 31.7 MB | 57.3 MB (85.4 RSS) | **46.1 MB** (68.0 RSS), −20 % |
| … with the big deck | | | 89.1 MB | 114.7 MB | **105.5 MB** |
| … all closed, 25 s idle | 24.6 MB | 24.6 MB | 30.7 MB | 55.3 MB | **44.0 MB** |
| Render workers | 6 | 6 | 6 | 12 on 12 cores | **6, shared by priority** |
| Tile cache budget | 64 MiB | | | 2 × 64 MiB | **64 MiB** |

Latency, combined host:

| Step | DOCX | PPTX (small / big deck) |
|---|---|---|
| Open | 31–41 ms | 3–5 ms / 22–24 ms |
| First 512 px tile at scale 2 | 1–19 ms | 100–170 ms (first use loads deckcraft's fonts) |
| Same tile again | 0.3–1.7 ms (cache) | 0.3–0.4 ms |
| Thumbnail (240 px) | 0.4–37 ms | 0.4–1.2 ms |
| `slide.new` round trip | | 0.2–0.9 ms; unchanged slides keep their tiles |
| `--extract` (6 decks, 5 real) | 0 ms, 14 MB peak | 10–80 ms, 12–60 MB peak |

How to read the numbers:

- The combined process costs less than two separate ones on every axis: ~11 MB less footprint with
  documents open, 8.7 MB less binary, half the render threads, one cache budget, one relink.
- Most of the remaining footprint after closing is per-engine state that a single process does not
  remove yet: **two font databases** (wordcraft-fonts and deckcraft-fonts each load the system's
  fonts) and the code pages. The next saving is one font store shared through craft-libs
  (`craft-font-store`), not process layout.
- A DOCX-only kit host matches today's host (66.5 vs 66.1 MB, same footprint), so the kit adds
  nothing measurable.
- Dependency graph of the combined host: 467 packages, one craft-libs revision, two patches
  (krilla for craft-pdf, and egui's default font, which deckcraft-fonts uses as its last-resort
  face). The forks differ on 48 crates.io versions; Cargo unifies or duplicates them as each fork
  already does.

### Toolchain and features

- Key and key-docx pin Rust 1.97.0. deckcraft states `rust-version = 1.95` with no toolchain file,
  and builds on 1.97.0.
- Neither engine needs an egui or winit feature below its UI layer: deckcraft enforces this with
  `cargo xtask layers`, and wordcraft keeps egui out of `engine`. The combined graph pulls no GUI
  crate.
- Build-time data: key-docx needs `CRAFT_I18N_DIR` (Key's `vendor/craft-i18n`). deckcraft reads
  `CRAFT_FONTS_DIR` (craft-fonts), which Key does not ship yet. Without it deckcraft falls back to
  system fonts and its metric-compatible substitutes; the spike rendered with that fallback.
- Patches: Cargo applies only the root workspace's `[patch]`. The host's manifest carries the
  union of what its graph needs, and it is short because one craft-libs revision serves both.

## Options considered

### A. Host process

| Option | For | Against |
|---|---|---|
| **One combined host** (chosen) | One cache budget, one worker pool scheduled by priority across all documents (as Key's PDF pipeline does), −20 % footprint, −9 % binary, one link, one bridge in Electron (`DocxHost` → `OfficeHost`), one crash and restart path | A crash in one engine takes the other's documents down. Mitigated: every command and render runs under `catch_unwind` (and deckcraft's own panic guard), and each tab already reopens itself from its recovery copy. Both forks must move craft-libs together |
| Separate `key-pptx-host` in key-pptx | Crash isolation; the forks move independently | Copies the plumbing (~900 lines of Rust: framing, WebSocket, queue and cache, router) or depends across forks; 2 × 64 MiB tile budgets and 12 render threads competing for the cores; a second bridge, residency path and build step in Electron. This is the redundancy the user asked to avoid |

### Where the shared host code lives

The kit must sit below both engines' adapters. Today the adapter (key-docx-host) lives in the
fork, so a kit in Key would have to be depended on *by* a fork, which inverts the dependency.

| Option | How | Cost |
|---|---|---|
| **K. Key owns the office frame** (chosen) | `plugins/org.key.office/crates/key-office/{kit,docx,pptx,host}` and `apps/key-office/packages/{office-kit,docx-ui,pptx-ui}` in Key, with path dependencies into `vendor/key-docx` and `vendor/key-pptx`. The forks keep engine patches only | A one-time move of `crates/key-host` and `packages/key-docx-ui` out of key-docx. Engine and host changes that go together are a fork commit plus a Key commit, which is the same number of hops as today's fork commit plus pin bump |
| F1. Third repository `key-office-kit` | Kit crate and TS package in their own repository, used by both forks as a git dependency and by Key as a submodule; each fork keeps its own host adapter and UI | Three repositories to keep in step: a kit change becomes kit commit → fork pin → Key pin. Nested or duplicated checkouts, with aliases so only one copy builds |
| F2. Kit inside key-docx | key-pptx depends on key-docx by git | A presentation fork that depends on a word-processor fork; every pptx build fetches key-docx |

Why K: of the 175 Key-era commits on key-docx (KEY.md onwards, at the pinned commit), **154
(88 %) touch only Key's host, UI or docs**, 14 touch the engine and Key's code together, and 7 the
engine only. Under K those 154 become single Key commits with no fork pin bump, the 14 stay at two
hops, and the forks become what `vendor/README.md` describes: pristine upstream plus a reviewable
patch series. Upstream merges then never touch Key's code at all.

K moves the dev harness into Key: `apps/key-office/packages/*/dev` runs against
`key-office-host --dev-ws`, which serves both engines, so one harness opens both formats.

## B. The UI: `@key/office-kit`

Measured on `packages/key-docx-ui/src` at the pinned commit (39,969 lines of ts/tsx/css,
tests excluded; `spike/ui-surface.py`):

| Class | Lines | Share | What |
|---|---|---|---|
| G: moves as it is | 10,841 | 27.1 % | Ribbon framework 5,082 (model, controls, galleries, menus, popovers, tooltips, keytips, command search, QAT customising, css); dialog kit 2,090 (Sheet, fields, prompt, colour, units, kit); canvas tile store, caret and IME sink 1,143; pane column and kit 895; icons 782; backstage frame 655; transport 194 |
| P: generic once parametrised | 9,701 | 24.3 % | Citations UI 5,921 (pane, bubble, picker, finder bridge: format-free through `citationsApi`); canvas view 2,409 (page list vs slide canvas: becomes a view base plus a `PageListView` and a `SlideView`); mini toolbar, context menu and status bar 418; controller base and registries 394; protocol base 370; host seam 189 |
| S: PowerPoint has it, Word parameters today | 6,403 | 16.0 % | Font, Paragraph, Tabs, Symbol, Date & Time, Link, Find/Replace, Chart, SmartArt, Format Picture, Size, Properties, Paste Special, Bullets/Numbering, Borders, table properties and style, Customize Keyboard and Ribbon; Format Shape, Comments, Proofing, Selected Object panes. These become shared dialog bodies with an engine adapter (wordcraft and deckcraft command parameters differ) |
| W: Word only | 13,024 | 32.6 % | Word's ribbon tabs, Word dialogs (styles, lists, page setup, mailings, references, TOC, index…), backstage pages, Word panes, the DOCX citation target, composition |

So **20.5k lines (G + P, 51 %) form `@key/office-kit`**. A further 6.4k (S) are shared dialog and
pane bodies that can move in later, once PPTX needs them. `@key/pptx-ui` writes only what is
PowerPoint's: tabs, the slide canvas (thumbnail rail, notes, slide sorter), show and presenter UI,
and its own dialogs and panes.

Kit seams (additive to what docx-ui already has):

- `EditorController<S extends BaseSnapshot>`: commands, command states, dialogs, panes, view and
  decorations are generic; `pages` becomes `surfaces` (pages or slides).
- `engine/protocol`: shared envelope, `CommandInfo`/`CommandState`, `Patch` base (`doc, rev,
  dirty, pages, changedPages, changedRects, selection, commands, uiRequests`) and render calls;
  each engine adds its own args.
- The tile store keys on `(surface, scale, tx, ty)` and is unchanged.

Where it lives: `plugins/org.key.office/ui/office-kit` with a `@key/office-kit` alias in
`tsconfig.json`, `electron.vite.config.ts` and `vitest.config.ts`, the same way Key aliases
`@key/docx-ui` today. On the Key side, `renderer/docx` (3.2k lines: DocumentPane, integration,
transport, works) becomes `renderer/office` with the engine as a parameter, and `main/docx-host.ts`
becomes `main/office-host.ts`.

## C. PPTX in Key

| Area | Design | Spike evidence |
|---|---|---|
| Tabs | The same document tab kind, format `pptx`. `OfficeHost` reads the extension lists from `host.engines`. Viewer residency is unchanged: `render.release` puts any engine's tab away, and the shared budget covers both | Router routes by `doc` or extension; `render.release` drops the document's tiles and the engine's per-page caches |
| Autosave and recovery | The same protocol as DOCX: `doc.autosave {expect}` on a writer thread with an atomic write; `doc.markSaved`; recovery copies through deckcraft's `engine/recovery`; clean shutdown when stdin closes | `doc.save` writes PPTX atomically; deckcraft has AutoRecover |
| Indexing | `key-office-host --extract`: one passage group per slide (`slide:<id>` anchor, title as heading, body paragraphs, notes marked as notes, hidden flag). key-index adds the PPTX extensions to its document list | 6 decks (5 real): 10–80 ms, 12–60 MB peak; titles and notes come out right |
| Linking to slides | `key://source/<id>#slide:<KEY_SLIDE>`. Key gives each slide a stable id in its tags on first save; slide numbers are the fallback. The host resolves an anchor to an index (`query`) | Slide tags round-trip (test) |
| Citations | Run hyperlink `key://source/<id>?cite=…` with the formatted text as the run. Deck tag `KEY_CITATION_DATA` holds CSL-JSON for document-only works, a shape tag lists citation ids (fast listing), and a bibliography text box is tagged `KEY_BIBLIOGRAPHY` and rewritten by the host. `cite.*` takes the DOCX host's commands and the shared citations UI | Round trip of the run link, shape tags and deck tags passes; the link target is in `slide1.xml.rels` |
| Thumbnails and slide sorter | `render.thumb` at background priority on the shared queue (a newer request for a page supersedes a waiting one; `render.cancel {doc, thumbs}` drops those scrolled away). Per-slide revisions keep unchanged slides' thumbnails | Slide 0 is not re-rendered after `slide.new`. **To do:** key the cache by slide id rather than index. Inserting a slide into a 9-slide deck marked slides 1–9 changed because the indices shifted |
| Presenting | A show window (`BrowserWindow`, full screen on the chosen display) plus a presenter view in Key's window. The host renders slide frames at display size (top priority, cached). Transitions and animation state come from deckcraft (`anim::timeline`, `transition_frame`, `render::composite_transition`) as frames or layers, so the show logic stays in Rust; the renderer only composites and plays. Media uses deckcraft's decoders | Not built; deckcraft has the CPU compositor and the state machine |

## Migration steps (wave 0)

1. **craft-libs in lockstep.** In key-pptx, move craft-libs to the revision key-docx pins (the
   spike commit does this) as its own commit, and run `cargo xtask ci` there. Extend
   `tools/vendor-update.mjs check` to fail when the two forks pin different craft-libs revisions.
2. **Create `plugins/org.key.office/crates/key-office/`** in Key: `kit` from key-docx's `ipc.rs`, `ws.rs` and the
   generic half of `render.rs` (the spike's `kit/` is that split); `docx` from
   `crates/key-host` minus those; `pptx`; and `host` (bin `key-office-host`). Changes in the DOCX
   back-end: `Core::new` takes the kit's renderer handle instead of its own `Renderer` (the spike
   still starts key-docx's renderer for `Core`'s bookkeeping, and its workers stay idle), and
   document ids come from the kit's allocator (the spike gives PPTX ids from 2⁴⁰).
3. **Move `packages/key-docx-ui`** to `plugins/org.key.office/ui/docx-ui` and extract
   `office-kit` from it (G first, then P). The dev harness moves with it and targets
   `key-office-host --dev-ws`.
4. **Electron:** `DocxHost` → `OfficeHost` (one `RustHost`). `build-backend.mjs` builds
   `plugins/org.key.office/crates/key-office/host` with `CRAFT_I18N_DIR` (and `CRAFT_FONTS_DIR` once Key ships
   craft-fonts). The packaged binary is `backend/key-office-host`.
   `KEY_DOCX_HOST_EXECUTABLE` becomes `KEY_OFFICE_HOST_EXECUTABLE`; `KEY_DOCX_*` variables stay.
5. **key-docx fork:** remove `crates/key-host`, `packages/` and Key's docs once Key builds from its
   own copy. `KEY.md` then describes engine patches only, and `docs/key/engine-changes.md` stays.
   `vendor/upstream.json` test commands point at Key's crate.
6. Move history with the code (`git subtree split` of the two folders, merged into Key), so
   `git blame` keeps working.
7. Gate: `smoke-docx*.cjs`, `bench-docx.cjs` and the citation corpus test pass unchanged, and
   footprint and latency are no worse than in the table above.

Timing: key-docx has active team branches (`canvas`, `citations`, `dialogs-a`, `dialogs-b`,
`engine`, `host`, `ribbon`, `spell`). Do the move after they merge, in one step, with no
parallel work on the moved folders.

## Risks

- **Crash isolation** (combined process): one engine's crash closes the other's documents.
  Mitigations: catch_unwind per command and render (in place), deckcraft's `guard.rs`, recovery
  copies and transparent tab reopening (in place for DOCX, same for PPTX), and a crash-loop banner.
  An out-of-memory abort still takes both; the shared budget makes that less likely.
- **craft-libs lockstep:** an upstream merge in one fork that moves craft-libs forces the other
  fork to follow before Key can pin it. Both upstreams track craft-libs `main`, so this is usually
  a fast-forward; the check in step 1 makes it visible.
- **Link time:** a release relink of the combined host is 136 s (thin LTO); the DOCX host alone
  was 129 s. Debug builds for development were not measured; keep `[profile.dev]` as the forks
  have it.
- **The move disrupts in-flight work** on key-docx's Key folders; schedule it as above.
- **Two font databases** remain in the process (not measured separately; the footprint left after closing everything, 44 MB combined, is likely mostly these and the code pages). Sharing them is a craft-libs change
  (`craft-font-store` in both engines), proposed upstream.
- **The spike's key-pptx pin is local.** Push the craft-libs commit to the fork (or redo it there)
  before any of this lands on Key's main.

## Proposed PPTX build waves

| Wave | Parallel work | Done when |
|---|---|---|
| 0. Foundation (one agent, sequential) | Steps 1–7 above | DOCX unchanged on `key-office-host`; harness opens .docx and .pptx |
| 1. Seams (4 agents) | **pptx-host**: the real PPTX back-end (patches with selection and caret geometry, `pointer.*` and `input.*` through `Session::pointer`/`key`, command states, `cmd.runSteps`, autosave, recovery, ids by slide). **office-kit**: G and P extraction with docx-ui on it. **pptx-canvas**: `SlideView` (one slide with pasteboard, tiles, selection handles, text editing overlay), thumbnail rail, notes pane, slide sorter. **pptx-key**: tabs, open and new, `--extract` in key-index, slide links, residency | Open, edit text, move shapes, add and reorder slides, autosave and index a deck in Key |
| 2. Surface (4–5 agents) | Ribbon tabs (Home, Insert, Design, Transitions, Animations, Slide Show, Review, View, plus contextual Shape, Picture, Table and Chart), shared dialogs (S class through engine adapters), PPTX-only dialogs, panes (Format Shape, Selection, Animation, Comments, Design Ideas off) | deckcraft's 320 commands reachable from the ribbon, search or dialogs |
| 3. Research features (3 agents) | Citations on slides (`cite.*` for PPTX, bibliography slide, shared pane and finder), presenting (show window, presenter view, transitions, animations, media), slide-level links and search hits that reveal the slide | Cite in a deck as in a document; present from Key |
| 4. Hardening | Corpus tests on real decks (open, render, round trip, citations), cache keyed by slide id, one font store, performance budget, accessibility | Real-world decks open and save cleanly; budgets hold |

## Reproduce

```sh
git submodule update --init vendor/key-docx vendor/key-pptx
node tools/vendor-update.mjs check craft-libs
export CARGO_TARGET_DIR=$PWD/target/backend CRAFT_I18N_DIR=$PWD/vendor/craft-i18n
cargo test --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml --workspace
cargo build --release --manifest-path plugins/org.key.office/crates/key-office/Cargo.toml -p key-office-host
```

The spike's measurement scripts are on the `office-spike` branch (`git show
e13a298f:crates/key-office-host/spike/drive.py`); `drive.py <host> --docx … --pptx …` works
against `key-office-host` unchanged.
