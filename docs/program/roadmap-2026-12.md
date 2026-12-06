# Roadmap, December 2026

Status: plan only. Nothing here is built yet. Written 2026-12-04; revised 2026-12-06 for fewer lanes, less merging and less testing (§2.7–2.10).

File and line references were checked against `main` on 2026-12-06. Each number sits next to the symbol it points at: find the code by that symbol (`rg`), and treat the number as a hint. Don't read whole large files to find a place.

Rules for every item:
- **Core logic in Rust.** Features live in plugins, through seams and contributions.
- **Plugin data is JSON** (`plugin_records`/`plugin_fields`). Plugin tables (F13) are deferred; the databases keep their tables where they are. No new core tables for features.
- **Every new action is exposed everywhere.** It goes into the plugin manifest and key-actions; the UI, API, SDK clients, CLI, MCP and the capability ledger follow from that. The generated files (`docs/api/catalogue.json`, `docs/api/mcp-tools.json`, `docs/api/reference.md`, `docs/program/capability-ledger.json`) are regenerated once at merge time (§2.10), not committed on an item's branch.
- **No feature loss.**
- **The reader is drawn as it is today.** PDF.js keeps drawing it; PDFium only extracts.
- **The accessibility kit (F10)** is used by every new UI from its first commit. Its automated checks run at checkpoints.
- **Every new command gets a menu bar place** (§2.4.1) in the same commit, through a menu contribution.
- **How agents work, test and merge** is §2.8–2.10. Where `docs/program/README.md` says otherwise (a specimen per item, plan documents, checklists), this roadmap wins.

---

## 1. Features

### Reader and annotations
| ID | Feature |
|---|---|
| R1 | Turn off citation hover pop-ups and link highlighting |
| R2 | Default zoom: fit page height |
| R3 | Remember zoom and position after a restart |
| R4 | Your own highlight colours: any colour, names, meanings, shortcuts; recolour many highlights at once |
| R5 | Strikethrough and underline annotations |
| R6 | Personal bookmarks |
| R7 | Resize a highlight |
| R8 | One view of all highlights and annotations, filtered by colour, keyword, tag, kind and source. Export or copy them with citations, and open the source in a split view |
| R9 | Promote an annotation to an idea |
| R10 | Merge highlights; move or copy annotations to another attachment |
| R11 | Two-page view |
| R12 | Editable outline |
| R13 | Dictionary lookup from a selection |
| R14 | Ink pen and area/image annotations |
| R15 | Export a PDF with annotations embedded |
| R16 | Reload the PDF when the file changes on disk |
| R17 | Read Aloud in the PDF reader and reading mode |
| R18 | OCR, including non-Latin scripts |
| R19 | EPUB reader |
| R20 | e-ink tablets: KOReader import, send to device, reMarkable later |
| R21 | One comment editor everywhere: comments in the PDF and web readers, reading mode, media, and the document and presentation views use the note editor with a smaller toolbar and every note feature (formatting, links, citations, quotes, mentions, slash menu) |

### Tabs, navigation and search
| ID | Feature |
|---|---|
| S1 | New tabs open next to the active tab |
| S2 | Navigate inside the tab by default, with the placement chosen by the user, and back/forward for every kind of tab |
| S3 | Look up any selected text: global search, prefilled |
| S4 | Search box in "Add to collection"; a default collection for imports |
| S5 | Titles wrapped over several lines and a hover preview in the item list |
| S6 | Minimise or close to the tray or menu bar |
| S7 | Tab groups, tab bookmarks for any content, and saved tab sets |
| S8 | Search across all workspaces |
| S9 | A proper menu bar built around research and knowledge work: Library, Source, Annotate, Cite and Tools menus, plus Insert and Format for the editor in front, instead of everything under File, Edit, View and Go |
| S10 | A source opened from another source (a citation in the reader, a note's or document's reference list) opens beside it in a split |
| S11 | Shortcut settings: shortcuts that have keys listed first, then the rest, with search over both |
| S12 | Choose what the sidebar and the bottom bar show, in what order, and pin quick actions there from any feature or plugin, user-installed ones included (Reviews, Database search, New Word document, New note, Performance overview, …) |

### Library and metadata
| ID | Feature |
|---|---|
| L1 | New item types: social posts (X, LinkedIn, Reddit, Instagram), performance, sheet music, edited volume, and legal case, statute, bill and hearing |
| L2 | Reorder item fields; an "Original title" field |
| L3 | Reading-progress column; several reading lists, each with its own reading order |
| L4 | History of the workspace and of each item: roll back, undo one change on its own, retention settings |
| L5 | Metadata rules that fix all sources now and all future imports automatically. The original value is kept once, globally |
| L6 | Journal and series abbreviations from your own list that learn from past entries, including `tex.shortseries` in Extra (Better BibTeX) |
| L7 | Break an edited volume into chapter references |
| L8 | Import a nested folder as collections |
| L9 | Web clipper for social posts (X, LinkedIn, Reddit, Instagram) and first-class legal sources (CanLII, then BAILII, AustLII, Justia, EUR-Lex) |
| L10 | Litmaps-style discovery: citation network and its visualisation, your own attributes on the map, and subscribing to a map or reading list |
| L11 | In a narrow library tab, clicking a source expands its details inline, under it, in every view (list, table, grid), instead of floating them over the list |

### Databases
| ID | Feature |
|---|---|
| B1 | Several keyed tables in one database |
| B2 | A standard task type in any database, collected in one global task list |
| B3 | Types shared across databases, and standalone views over a type |
| B4 | Smart templates: new rows automatically get a set of linked rows (the Notion CRM case) |

### Review, office and API
| ID | Feature |
|---|---|
| V1 | Review outputs (PRISMA, study tables, figures, snippets) inserted into Word desktop, LibreOffice and local `.tex`/`.md` files, SVG by default (PNG on request), TikZ or a figure for LaTeX |
| V2 | Official ROBINS-I/E domain algorithms; ROBINS-I V2 once final |
| V3 | More R/Python analyses: meta-regression, multilevel, network meta-analysis, trim-and-fill |
| V4 | Word and LibreOffice add-ins that Key installs, like the Zotero plugin |
| V5 | Plain-text citation scan (RTF/ODF Scan) |
| V6 | Python, R and JS packages wrapping the API, with tutorials |
| V7 | Copy reference, Copy in-text citation and Cite, from global search and everywhere a source appears, paste into anything in Key (notes, documents, presentations, comments, database text) as a live citation with its link, and outside Key as a formatted citation |
| V8 | Click a citation in a note, document, presentation or comment: edit it in place, or open what it cites, jumping to the cited page or section when the file has one |

### Media, automation, ideas, learning, accessibility
| ID | Feature |
|---|---|
| M1 | Local transcription of audio and video with NeMo-Speech.cpp (engine and models downloaded on demand); transcripts indexed for search |
| M2 | Transcription available to plugins, with an example plugin; a `localService` permission and real sideloading for plugins |
| A1 | Your own automations with event triggers and cron schedules |
| I1 | Ideas: a note kind that collects promoted highlights |
| K1 | Smart learning across Key (§2.6; deferred) |
| X1 | Full screen-reader experience, then an outside audit |

### After the sync layer
| ID | Feature |
|---|---|
| Y1 | Sync of open tabs and tab sets across devices |
| Y2 | Storage backends: WebDAV, S3-compatible, Dropbox; freeing online storage |
| Y3 | Group libraries with member roles |

### After the essential features
| ID | Feature |
|---|---|
| H1 | In-app help, tutorials and tips: one Help tab (What's new, lessons, longer guides in parts), overlay cards that appear in context, and a status-bar Help button that opens the help most relevant to the current view as a carousel, with a clear way to the Help tab. Drawn, animated mini-demos. Design approved 2026-12-05, not planned in §2 yet: decisions and mocks in `docs/design/help-options/`. Revisit once the essential features above are built |

---

## 2. Implementation plan

### 2.1 Fixed design
- **Ideas (I1).** An idea is a note with `kind: idea`, contributed by a small `org.key.ideas` plugin through a notes "kind" contribution.
  - Actions: `ideas.promote {annotationIds}`, `ideas.attach`, plus the existing `notes.*`.
  - The highlight links to the idea and shows a "promoted" mark in the reader. One idea can gather highlights from several sources.
  - An "Ideas" view is a saved notes view.
- **Annotations.** A new core Rust plugin, `org.key.annotations`, owns:
  - the core `annotations` table;
  - the typed model (F2) and the palette (F3);
  - `annotation.query`, merging and export;
  - re-anchoring (F12) and promotion.

  Readers contribute anchor kinds (pdf-text, region, ink, time, epub-cfi) through an `annotation.anchor` seam.
- **Palette (R4).** A per-workspace `palette` collection in `org.key.annotations`. Each entry is `{id, name, meaning, token | hex, shortcut, order}`.
  - Users add, remove, rename and reorder entries with no limit, and pick any colour (system picker, hex, eyedropper).
  - A new workspace starts with Key's entries, which point at theme tokens (`--annotation-yellow` …).
  - A colour the user picks stays exactly as picked. Key shows a dark-mode preview and warns when text over it would be hard to read.
  - Annotations store the entry `id`. A deleted entry falls back to its last colour.
  - Plugins can contribute palette presets.
- **Databases (B1–B4).** Built where the databases code is today (`crates/key-store/src/databases/`). Moving it into `org.key.databases` on plugin tables (F13) is deferred.
- **History (L4).** History is a sealed kernel seam.
  - Settings: keep 1 year, at most 1 GB, compact after 30 days, with an option to keep forever. They are exposed as `history.settings.get/set` and `history.stats`.
  - Undone entries are kept and can be re-applied.
  - Pinned checkpoints are never compacted. Rules and automations create one before every bulk run.
  - Every entry carries a stable ID, a hybrid logical clock and its device, so sync can come later.
- **Automations (A1).**
  - **Permissions:** granted once when the automation is created, in the plugin permission sheet, derived from the actions it calls.
  - **Preview:** before the first run, and before any run that changes more than 50 items ("Run / Always run").
  - **Loop guard:** an automation that triggers itself or runs too often is paused.
  - **Leaving the machine:** sending, posting and paid AI ask on first use.
  - **Created over the API, MCP or CLI:** the automation stays inactive until the person approves it in Key.
  - **Undo:** every run is journaled and can be undone in one step.
- **Transcription (M1).** [NeMo-Speech.cpp](https://github.com/NVIDIA/NeMo-Speech.cpp) only. Key ships no other engine; user plugins may add providers to the `media.transcriber` seam.
  - Key downloads the pinned release archive and the GGUF models on first use and checks their SHA-256 itself.
  - The engine runs as a separate process through `process.run`.
  - `--json` output is turned into cues.
  - Languages the installed models don't cover get a clear "not supported" message.
- **Link placement (S2).**
  - **Defaults:** reader → note, note → note and search → item open in place. Library → PDF opens a new tab next to the active one.
  - **Modifier keys:** ⌘-click opens a new tab, ⌘⇧-click opens a new tab in front, ⌥-click opens a split. "Open in…" is in every context menu.
  - **Pinned tabs** never navigate away.
  - **Every open action takes `placement: inPlace | newTab | split | window`.**
  - **Settings:** plugins declare their link contexts as a contribution, and Settings lists one choice per context.
- **Sync (Y1–Y3).** Built later: the journal becomes a replicable operation log, conflict resolution is a sealed `kernel.sync` seam, and transports and file storage (`files.storage`) are plugins. The only part done now is the sync fields in F6.

### 2.2 Foundations
| ID | Foundation | Places to change | Unblocks |
|---|---|---|---|
| **R0** | **No longer a step of its own.** `plugins/org.key.pdf/ui/reader/pdfjs/PdfJsBenchmarkApp.tsx` (4,064 lines) holds the whole PDF reader UI and 15 items change it, but one lane now owns the reader (§2.7), so splitting it up front buys nothing | An item that adds a lot to one part of the file first moves that part out without rewriting it, in a commit of its own: `useViewState` (F5b), `SelectionTools` (F4b), `OutlinePanel` (R12), `CitationHover` (R1). The file keeps its name (`plugins/org.key.pdf/ui/PdfReader.tsx` is already the reader's host). Run the PDF benchmark only when a move touches scheduling or caching | — |
| **F1** | **One item-type and field registry.** The list is copied in at least eight places | A new Rust table in key-store (id, label, CSL type, Zotero/BibTeX/RIS/EndNote aliases, fields). Replace the copies: `crates/key-store/src/field_query.rs:46`, `renderer/library-api.ts:637`, `plugins/org.key.library/ui/SourceInspector.tsx:19`, `key-cite/src/csl_json.rs:7,35`, key-biblio `bibtex.rs:394`, `ris.rs:11`, `endnote.rs:27`, `key-zotero/src/lib.rs:473`, the extension's `panel-save.js:7` and `capture-jobs.js:5`. New action `library.itemType.list` | L1, L2, L6, L7, L9, L10 |
| **F2** | **Annotation model v2**, the first work of `org.key.annotations` | A typed Rust struct with validation in `apply_annotations` (`crates/key-store/src/lib.rs:1561`). Payload `v:2`: `kind` (highlight, underline, strike, ink, region, bookmark), `color` as a palette ID, `anchor` as a tagged union (pdf-text, region, ink, text-quote, time), `tags`, `mergedFrom`. Promote `kind`, `color` and `updated_at` to columns. Move the annotation actions from `crates/key-actions/src/register.rs` and `crates/key-desktop-host/src/actions.rs` into the plugin. One TS type replaces `reader-model.ts:41` `ReaderAnnotation`, `item-actions.ts:34` `Highlight`, and the media and web variants. Old payloads are upgraded lazily when read | R4–R10, R14, R15, R19, R20 |
| **F3** | **Workspace palette** (§2.1) | The `palette` collection with `annotation.palette.list/set/reorder` and `annotation.recolor` (bulk). Remove the colour lists at `reader-model.ts:13-29,115-121`, `WebPageReader.tsx:42-45`, `HighlightInfo.tsx:36`, `HighlightsPage.tsx:23,26-47` (move the colour names from localStorage into the palette) and `content-colors.ts:26,49`. Draw colours from `--annotation-color` instead of the `.color-*` classes (`text-overlays.ts:490,524`) | R4, R8 |
| **F4a** | **Text-selection contribution point, shell half** | Rename `pdf/selection` (`key-plugin-api/src/contribution.rs:231`) to `text/selection` with context `{text, surface, sourceId, page, anchor}`. A shared hook in `renderer/contributions/menus.ts`. `SearchPopup.tsx:15` accepts `start.text`. New action `ui.search.open {text}` | S3, F4b |
| **F4b** | **Text-selection contribution point, reader half** | Draw the menu from the hook in the PDF `SelectionMenu` (`PdfJsBenchmarkApp.tsx:3669,3718`, moved into `SelectionTools` first), `ReadingMode.tsx:1333,1370`, `WebPageReader.tsx:997`, the notes `BubbleToolbar.tsx:57`, the DOCX overlays and database cells | R13, R19, plugin selection actions |
| **F5a** | **Reader settings** | A `reader` block in `main/app-settings.ts` (`AppSettings` `:21`, `DEFAULTS` `:92`, `sanitize` `:122`) and Settings › Reading (`renderer/Settings.tsx:377`) | F5b, R1, R2 |
| **F5b** | **Saved view state per document** | Add zoom, fraction and spread to `source_reading` (`crates/key-store/src/reading.rs`), restored in `restoreViewState` (`PdfJsBenchmarkApp.tsx:666`, moved into `useViewState` first). Stop dropping the view state when tabs are saved and restored: `savedView` (`shell-main.ts:2795`, the `pdf` case) and `restoredView` (`:3077`) | R3, R11, R17 |
| **F6** | **History v2** (§2.1) | Retention, compaction and pinned checkpoints instead of the `MAX_ENTRIES` prune in `record` (`journal.rs:1070`; agent entries already have their own `AGENT_KEEP_ENTRIES` window); keep undone entries (today deleted at `:1036`). Stable ID, hybrid logical clock and device on every entry. An index from source to journal entry (`journal_sources(seq, source_id)`). `history.revert {seq, fields?}` built on `undo_entry` (`journal.rs:902`): compare the current value with `after`, warn when it has changed since, and write the reverse as a new entry | L4, L5, A1, K1 |
| **F7** | **`documents.insertTargets` seam** (multi) | Defined in key-plugin-api. Providers: office DOCX, notes, files (`.tex`/`.md`), the browser bridge, and the Word and LibreOffice add-ins. `ui/v2/outputs.tsx:41-66` reads from the seam; `outputs/insert.rs:12` gains `Target::File` and `Target::WordDesktop` | V1, V4, R8 exports |
| **F8** | **Process seam and on-demand engines** | Promote the review crate's `Process` trait (`src/analysis/process.rs`) to a kernel `process.run` seam (sealed sandbox). Add an `engines` section to `crates/key-models/manifest.json`: a binary per platform with SHA-256, using the same verify and lock code as models, with the pinned version recorded and an update script | M1, M2, R18 |
| **F9** | **View reopen recipe (`TabRef`)** | One serialisable recipe per view kind; `SavedTab` (`main/window-state.ts:28`) is nearly this. Extend `SAVED_TAB_READS` (`main/saved-tabs.ts`) to every kind | S2, S7, S8 |
| **F10** | **Accessibility kit and axe tests** | `renderer/a11y/`: `announce()` (one polite and one assertive region in `App.tsx`), `useRovingTabIndex`, `useListboxNav`, `FocusScope`, `useVirtualA11y` (setsize/posinset/rowindex), `usePrefersReducedMotion`. Re-export them from `packages/plugin-ui` and `design-system`. vitest-axe on the `*-specimen` pages, run at checkpoints. A ledger check that every control backed by an action has an accessible name. `docs/design/accessibility.md` | every new UI, X1 |
| **F11** | **Database column roles, unique keys and containers** | `schema.roles = {done, due, assignee, status}` generalises `done_column` (`databases/schema.rs:18`). A `unique` flag on a column, checked in `apply_database_ops` (`databases/store.rs:791`). A container record (`workspace_records`, a new kind) listing member databases. Built in place in `crates/key-store/src/databases/`: F13 is deferred | B1–B4 |
| **F12** | **Rust re-anchoring by quote** | Match quote, prefix and suffix against the PDFium text (key-pdf engine). Generalise `carry_highlights` (`key-review/src/port/host/library_sync.rs:538`) | R10, R16, R18, R20 |
| **F13** | **Deferred (2026-12-06).** Nothing on this roadmap needs it: F11 and B1–B4 are built in place. Kept here as the design for later. **Plugin tables, and databases moved out of the core** | Kernel: plugin tables declared in the manifest (tables, indexes, migrations), namespaced, created and migrated by the store. Integrity is sealed; the tables go dormant when the plugin is off and are exported and synced. Third-party plugins need a permission and must give a reason in the manifest. Move `crates/key-store/src/databases/` (11,500 lines) and migrations 015–021 and 023 into `plugins/org.key.databases/crates/key-databases`, keeping table names and data. Replace the direct `db_*` use in `find.rs` (19 places), `links.rs` (7), `journal.rs` (4) and `item_view.rs` (1) with a search provider, a link target kind, a journal kind and an item-view provider. Same SQL: run the large-library database probe before and after | nothing now |

### 2.3 Reader and annotations
| ID | Places to change | Depends on |
|---|---|---|
| R1 | Gate `citationHoverBridgeRef` (`PdfJsBenchmarkApp.tsx:2132-2165`) and the link overlay (`text-overlays.ts:556-590`) on the reader settings | F5a |
| R2 | `fitPage()` from `baseHeight` next to `fitWidth` (`:592`) and in `updateLayout` (`:1170-1180`); setting from F5a | F5a |
| R3 | Restore through F5b | F5b |
| R4 | Swatches from the palette in `SelectionMenu.tsx:119,149`, the highlight card (`HighlightInfo`, `:3637-3642`) and `WebPageReader.tsx:1008`; a palette editor in Settings › Reading and in the swatch menu; a recolour action in the annotations view | F3 |
| R5 | F2 `kind`; style in `text-overlays.ts:524` and CSS; a toggle in the selection tools (`:3684`) and the web reader | F2 |
| R6 | F2 `kind: bookmark` with a page anchor; a bookmarks panel in `ReaderPanel` (`:1648`) | F2 |
| R7 | Drag handles in the overlay; `characterIndexAtPoint` (`text-overlays.ts:64`) → update the anchor | F2 |
| R8 | Rust `annotation.query {colors, text, tags, kinds, sources}` in `org.key.annotations`. UI: replace the per-source fetching in `HighlightsPage.tsx:49-68`; tags through `links`; export through `cite.processor` (Markdown, HTML, DOCX through F7); split view is already there (`:167,184`) | F2, F3 (Rust); query merged (UI) |
| R9 | `ideas.promote` creates the idea and writes a link to `source#highlight:<id>`; entries in the reader and annotations-view context menus | F2, R8 UI |
| R10 | `annotation.merge(ids)`: union of ranges, joined comments, links rewritten in `crates/key-store/src/links.rs`. `annotation.move {ids, toSource}` re-anchors through F12 | F2, F12 |
| R11 | A `spread` option in `updateLayout` (`:1186-1196`) and `reader-layout.ts`; `fitScale` uses the width of two pages; check `currentViewState`, `scrollToBounds` and the rail | F5b |
| R12 | Outline overrides per source in Rust, merged over `extract_table_of_contents` (`key-pdfium/src/ops.rs:130`); editing in the outline panel (`:3918-3935`, moved into `OutlinePanel` first) | — |
| R13 | A `text/selection` entry calling the macOS `os.services` seam (`seam.rs:100`) | F4b |
| R14 | F2 anchors `region` and `ink`; a tool mode and an SVG layer per page in `text-overlays.ts`; area to image through PDFium `render_tile` (`ops.rs:302`); `highlightPage` (`item-actions.ts:42`) learns the new anchors. Copy the media plugin's `regionBetween` (`media-image.ts:20`) | F2 |
| R15 | A key-pdfium operation: annotation JSON → `/Highlight /Underline /StrikeOut /Ink /Square` with popups from `anchor.bounds`, then `save_to_file`; `pdf.export.annotated` and a menu entry | F2; ink after R14 |
| R16 | Watch the open file in main (the pdf `OwnedView`), re-hash, emit `source-file-changed`, re-anchor through F12, reload with the view state kept | F12, F5b |
| R17 | Move the generic parts of `vendor/key-docx/crates/engine/src/speech.rs` into an `os.speech` seam or a Key crate, through the vendoring patch series. Sentences come from the PDF chunks; the current one is highlighted through `ReaderMark`. Options: system voices, local or self-hosted TTS, skipping headers, footnotes and line numbers | F5b |
| R18 | An engine on the `ocr.engine` seam (`seam.rs:104`): macOS Vision first, tesseract as fallback through F8. The output feeds the same `NativeTextPage` character sequence that annotations anchor to, and the search chunks. Triggered by analysis status `no_text` | F8, F12 |
| R19 | New plugin `org.key.epub`: a Rust crate unzips the book and parses OPF and spine into sanitised HTML per chapter, a table of contents and chunks; the UI reuses `WebPageReader` and `ReadingMode`, with quote and CFI anchors contributed to `annotation.anchor` | F2, F4b |
| R20 | First: KOReader highlight import (a local file) and a "send to device" folder target (Boox and Kindle through a sync folder). The reMarkable cloud comes later, behind a plugin | F2, F12 |
| R21 | Export a `CommentEditor` from `plugins/org.key.notes/ui/note-editor` (beside `LazyNoteEditor.tsx`): the same TipTap extensions, schema and `serializeNote`, with a `variant: "comment"` preset (a compact `BubbleToolbar`, no block gutter, a reduced slash menu, ⌘↩ to save, Esc to cancel). A comment is stored as note Markdown; the old comment dialect (`**`, `_`, `` ` ``, read by `reader/ui/MarkdownEditor.tsx`) is a subset of it, so existing comments read unchanged. Replace the textareas in `ReadingMode.tsx:1469`, `WebPageReader.tsx:1033`, `MediaAnnotations.tsx:36`, office-kit `panes/threads.tsx:72,133` (Word and PowerPoint panes) and the pptx comment dialog (`dialogs/format/comment.tsx:52`), then `MarkdownEditor` in the PDF reader (`PdfJsBenchmarkApp.tsx:3990-4031`). Word comments: `review.editComment`/`review.reply`/`review.newComment` take rich content (runs, hyperlinks, citation fields) in `docx/src/host.rs`. PowerPoint comments are plain text in the file: the rich comment is kept as a plugin record keyed by the comment, and the file gets the text with citations formatted | — |

### 2.4 Tabs, navigation and search
| ID | Places to change | Depends on |
|---|---|---|
| S1 | `add()` (`shell-main.ts:2021`) passes `activeIndex+1` to its final `addWorkspaceTab` (`:2050`) (as `tab-model.ts:419` already does); a setting "after the active tab / at the end" | — |
| S2 | Partly there: `add()` already takes a pending `placement` with `here` and `split` modes (`shell-main.ts:2021-2049`), and panes keep back/forward (`stepHistory`, `:2011`). Generalise `navigateInPlace` (`:2002`, today used for document tabs only) through `replaceWorkspaceView` (`tab-model.ts:282`). Link contexts as a contribution with one setting each in `settings-catalog.ts:91`. `openItemAt` (`item-actions.ts:248`) and every open action take `placement`. Back/forward lists are saved in `SavedTab`. Pinned tabs. New action `ui.pane.history` | F9 |
| S3 | A built-in "Look up 'x'" entry on `text/selection` and a ⌘⇧L-style command in `commands/catalog.ts` | F4a |
| S4 | A shared React `CollectionPicker` (reuse the logic of the web-save chooser, `chooseCollections`, `add-from-source.tsx:93`) in `SourcePage.tsx:615`; `defaultCollectionId` in `workspace_settings.rs` `Own`, used by `import.files`, `importUrl`, the clipper and the Inbox | — |
| S5 | A column option in `library-columns.tsx`; the hover uses Quick Look (`selection.quick-look`) | — |
| S6 | A new `main/tray.ts` (Electron `Tray`: Quick capture, Search, recent workspaces); `window-all-closed` (`shell-main.ts:3588`) respects the setting; reuse `launcher.ts` | — |
| S7 | `WorkspaceTab.groupTag` and per-window `tagGroups` in `shared/tab-model.ts`, drawn in `renderer/tab-strip.tsx` with a `tab/context` menu. Bookmarks and sets in a small `org.key.tabs` plugin (plugin records of `TabRef`): `tabs.bookmark.*`, `tabs.set.*` | F9, F10 |
| S8 | `library.find.all` in `main/workspaces.ts`, copying the `sourcesAll` fan-out (`:502`); hits tagged with their workspace; a scope toggle in `SearchPopup`/`SearchPage`; a hit opens in its own workspace window | F9 |
| S9 | Move the menu template out of `shell-main.ts:3320-3552` into `main/menubar/` (one file per top-level menu). Widen `MainMenuSlot` (`app-plugins.ts:94`, today `file.open` and `file.share`) into menu-bar contributions: manifests declare `menus` entries with `menu: "menubar/<menu>/<group>"`, `order` and `when`, like the renderer's `contributeMenu` (`contributions/menus.ts:58`). The shell owns the skeleton (Key, File, Edit, View, Go, Window, Help); Library, Source, Annotate, Cite and Tools belong to their plugins and disappear when the plugin is off; Insert, Format and Table come from the editor of the tab in front. Entries are command ids projected through `projectCommandMenus` (`command-menu.ts:19`), so the palette, the keymap and the menu stay one list. The renderer sends the focused context (tab kind, selection kinds, editor) and the menu rebuilds on change, with enabled and checked states. New action `ui.menubar.get` returns the tree with ids, states and shortcuts, for the API, CLI, MCP and screen readers. Fix the ⌘⇧S clash (Save As and Send To, `:3377`, `:3522`): Send To moves to ⌥⌘S; the keymap check fails on any clash. A test lists every current menu entry and checks it is still reachable | — |

| S10 | Opening from a source passes `placement: "split"` to `openItemAt` (`item-actions.ts:248`, which already takes `"split"`): the reader's citation hover and reference links, the note's and document's bibliography and citation card (V8). `add()` already fills the group to the right when there is one and splits right only when there is none (`shell-main.ts:2036-2041`), so repeated opens don't keep splitting; the work is passing `split` from these places. ⌥-click opens in a tab instead. S2 turns it into the "opened from a source" link context's setting, with split as its default | — |
| S11 | `shortcutRows` (`commands/KeyboardSettings.tsx:17-20`) sorts into two groups with headings, "Assigned" (anything with an effective key, defaults included) and "Not assigned", each by category then title. The search field (`:58`) already matches ids, titles, categories and keys; it filters both groups, and also matches the menu path once S9 lands. A row that gets or loses its key stays in place until the search changes, so it doesn't jump away while you edit it | — |
| S12 | **Layout.** The sidebar's sections (`panels` at `sidebar`, `contributions/sidebar.tsx`) and the bottom bar's items (`statusItems`, `contributions/status.tsx`, ranked in `shared/status-items.ts`) get a user layout: order, shown or hidden, per section and item, kept as a setting in the kernel (app-wide, with a per-workspace override) and read by both. The default is today's layout, so nothing changes until the user edits it; a hidden item stays listed in the editor, and a plugin turned off keeps its place for when it comes back. **Quick actions.** A new manifest contribution `quickActions` (`{id, title, icon, command, params?}`) in key-plugin-api, checked like other contributions. Built-in plugins declare theirs: Reviews and New review (`org.key.review`), Database search (`org.key.literature`), New Word document and New presentation (`org.key.office`), New note (`org.key.notes`), New database, Inbox, All highlights, Performance overview (the activity view, `contributions/activity.tsx`). User-installed plugins declare the same and get the same treatment. Any palette command can be pinned too. **Editing.** "Customise Sidebar…" and "Customise Bottom Bar…" from their right-click menus, the View menu (S9) and Settings › Appearance: one sheet with the current layout and a list of every available section, item and quick action, by plugin, with search; drag or ⌥↑/↓ to reorder, a checkbox to show. "Pin to sidebar" and "Pin to bottom bar" in the palette and on right-click menus of commands. **Exposure.** Actions `ui.layout.get`, `ui.layout.set`, `ui.quickActions.list`, `ui.pin.add`, `ui.pin.remove`. A pinned action runs through the command registry, so its plugin's permissions and `when` apply | F10 |
#### 2.4.1 Menu bar design (S9)
The menu bar follows the research flow: collect (Library), read (Source, Annotate), think (Go to Ideas and Notes), write (Cite, Insert, Format). Menus that do not apply to the tab in front stay in place with their entries disabled, except Insert, Format and Table, which appear only with an editor. Entries marked *(item)* arrive with that item; until then they are left out.

| Menu | Contents |
|---|---|
| Key | About Key; Settings… ⌘,; Workspace Settings… ⌥⌘,; Plugins…; Keyboard Shortcuts; Services; Hide, Hide Others, Show All; Quit |
| File | New ▸ (Note ⌘N, Idea, Document, Presentation, Database, Canvas, Review project); New Tab ⌘T; New Window ⇧⌘N; Open… ⌘O; Open Recent ▸; Workspace ▸ (Switch… ⇧⌘O, Switch to, Open in New Window, New Workspace…, All Workspaces…); Import ▸ (Files…, Folder as Collections *(L8)*, From Zotero, EndNote, BibTeX, RIS…, By Identifier…); Save ⌘S; Save As… ⇧⌘S; Save Page to Library ⌘D; Export ▸ (PDF with Annotations *(R15)*, Notes, Bibliography, plugins' exports); Share…; Print… ⌥⌘P; Move Tab to New Window; Close Tab ⌘W, Close Other Tabs, Close Group ⌥⌘W, Close Window ⇧⌘W |
| Edit | Undo, Redo; Cut, Copy, Paste, Paste and Match Style, Delete, Select All; Copy Link ⌘L; Copy Reference ⇧⌘C; Copy In-Text Citation ⇧⌘A *(V7 pastes them as citations)*; Find ▸ (Find… ⌘F, Find Next, Find Previous, Find and Replace…, Search Everything… ⇧⌘F, Look Up Selection *(S3)*); Spelling and Grammar ▸; Substitutions ▸ (autocorrect); Speech ▸; Emoji & Symbols |
| View | Sidebar; Customise Sidebar…, Customise Bottom Bar… *(S12)*; Inspector ⇧⌘I; Outline / Annotations rail; Tab Bar; Split Right ⌘\\, Focus Group ▸, Move Tab to Group ▸, Equalize Group Widths; Page Layout ▸ (Single Page, Two Pages *(R11)*, Fit Width, Fit Height *(R2)*); Reading Mode; Actual Size, Zoom In, Zoom Out; Theme ▸; Enter Full Screen; Developer ▸ (Reload, Developer Tools; shown when developer mode is on) |
| Go | Back ⌘[, Forward ⌘]; Open Quickly… ⌘P; Commands… ⌘K; Library, Inbox, Reading Lists *(L3)*, Notes, Ideas *(I1)*, All Highlights ⇧⌘H, Reviews, Tasks *(B2)*; Recent ▸; Previous Tab, Next Tab, Show All Tabs ⌃⇥, Go to Tab ▸; Reopen Closed Tab ⇧⌘T |
| Library | Add by Identifier…; New Collection, New Smart Collection; Add to Collection… *(S4)*; Add to Reading List *(L3)*; Find Available PDFs; Retrieve Metadata; Merge Duplicates…; Metadata Rules… *(L5)*; Abbreviations… *(L6)*; Discover Related *(L10)*; Feeds ▸; Sync ▸ (Zotero, BibTeX files) |
| Source | Open, Open Beside, Open in New Tab *(S2 placement)*; Quick Look Space; Show in Finder; Mark as Read, Reading Progress ▸; Tags…; Rename File from Metadata; Split into Chapters *(L7)*; History… *(L4)*; Transcribe *(M1)*; Recognise Text (OCR) *(R18)*; Reload from Disk *(R16)*; Move to Trash |
| Annotate | Highlight ▸ (your colours with their shortcuts *(R4)*); Underline, Strikethrough *(R5)*; Comment; Pen, Area *(R14)*; Bookmark *(R6)*; Promote to Idea *(R9)*; Merge Highlights *(R10)*; Look Up in Dictionary *(R13)*; Read Aloud *(R17)*; Next Annotation, Previous Annotation; Highlight Colours… |
| Cite | Insert Citation…; Insert Bibliography; Edit Citation; Open Cited Work *(V8)*; Citation Style ▸; Refresh Citations; Convert Citations ▸ (to Zotero fields, to plain text); Scan Plain-Text Citations *(V5)*; Check Citations |
| Insert, Format, Table | from the editor in front: the note editor, `org.key.office` (Word and PowerPoint, matching their ribbons' Insert and Format), `org.key.databases` (Table: rows, columns, views, filters) |
| Tools | Automations… *(A1)*; Review ▸ (screening, extraction, risk of bias, analyses); Assistant; Transcription Models… *(M1)*; Send to Device *(R20)* |
| Window | Minimise, Zoom, Fill, Centre; Tab Groups ▸ and Tab Sets ▸ *(S7)*; Bring All to Front; the open windows by workspace |
| Help | Key Help; plugins' help topics (as today, `helpMenu`); Keyboard Shortcuts ⌘/; What's New; Report a Problem… On macOS the Help search box also finds every menu entry |

Shortcut changes: Send To ⇧⌘S → ⌥⌘S (clash with Save As); Print ⌥⌘P (⌘P stays Open Quickly, which users already know). Windows and Linux get the same menus, with Settings under Edit and About under Help.

### 2.5 Library, metadata, databases, review, office, API, media, automation
| ID | Places to change | Depends on |
|---|---|---|
| L1 | F1 rows plus the CSL types `post`, `performance`, `musical_score`, `legal_case`, `legislation`, `bill`; legal fields (court, docket, reporter, jurisdiction) in `properties`, mapped in `csl_json.rs`. Zotero's legal and forum items no longer import as "Document" | F1 |
| L2 | F1 field lists become user-orderable (`FIELDS` in `SourceInspector.tsx:19` fixes the order per type); `originalTitle` as a registry field (CSL `original-title`) | F1 |
| L3 | A progress column in `library-columns.tsx`; lists as plugin records in `org.key.reading` (`{id, name, items[]}`) with `reading.list.create/reorder/add` and sort presets (added, year, citations, metadata); `read_state` stays as it is | — |
| L4 | A history tab in `SourcePage.tsx`, a workspace history view and Settings › History, all on F6's actions | F6 |
| L5 | New Rust plugin `org.key.rules`: rules as plugin records `{match: field-query filter, set/replace/regex}`. Existing sources: `rules.apply` → `edit_sources` (journaled, after a pinned checkpoint). Future imports: the `item.create`, `import.parse` and `metadata.merge` hooks (`operation_hooks.rs:30-37`), plus one seam call inside `ingest.rs` so the clipper and feeds are covered. The original value already sits in `source_origins`/`source_field_origins.previous`; rule-written fields get `origin = rule:<id>`, with no second copy | F1, F6 |
| L6 | Lists and learned pairs as plugin records in `org.key.rules`. Learn from `container_title`↔`container_short` and from `extra` lines such as `tex.shortseries:`. Fill in through the same hook. key-cite looks up abbreviations when formatting. Parse `tex.*` lines in `extra` (today passed through, `csl_json.rs:219`) | L5 |
| L7 | A pair kind `part` in `source_pairs` (journaled through `Recorder::pair`, `journal.rs:225`) plus `properties.partOf {order, pages}`; the chapter uses the parent's file and page range; duplicate checking skips `part` pairs (`decided_pairs`, `duplicates.rs:584`). `library.source.split` in `org.key.metadata`: candidates from the PDF contents (`table_of_contents`, `key-pdf-runtime/src/engine.rs:71`) or Crossref `book-chapter` by ISBN, added through `ingest.rs` as one journaled operation | F1 |
| L8 | `library.import.files` / `projectFolders.scan` gets `mirrorFolders: true` | — |
| L9 | One WASM extractor package per site, modelled on Springer (`plugins/wasm/springer`, `plugins/packages/org.key.springer/manifest.json`). Generic `og:`/`twitter:` hints in `web_meta/platforms.rs:9`. Legal lookup: a `metadata.lookup` provider for neutral citations ("2019 SCC 65") in `org.key.metadata` | F1, L1 |
| L10 | `library.source.network {seeds, depth, direction, limit}` through `web.openalex`, using the review's chasing logic (`port/chasing.rs`) and `source_cites` (`graph.rs:1038`), with one shared OpenAlex graph client. A graph view in a new `org.key.discovery` plugin: year × citations or a force layout, nodes in or out of the library, colour, size and filter by user properties and tags (`library.property.*`), and actions to add an item to the library, a review or a reading list. "Watch this map" → a feeds subscription on `cites:<ids>` plus a new `related` feed kind (OpenAlex `related_works`), optionally feeding a reading list | F1 (Rust); Rust merged, F10 (view); L3 (reading-list feed) |
| L11 | `ReferenceLibrary.tsx:251` decides `overlay` when the list and the details don't fit side by side; there, the details expand inline instead of floating. One shared `InlineDetail` wraps `ItemDetail` (`item-detail.tsx:46`) with a new `size: "inline"` (a compact header, the same sections, Open / Open Beside / Copy reference). **List and table** (`LibraryTable.tsx:224`, on `motion/table/Table.tsx`, fixed `rowHeight` 60/40): the table learns one variable-height expansion row under the open row, spanning every column, measured and kept in the virtual list's offsets so scrolling stays smooth. **Grid:** the expansion opens as a full-width band after the line of cards that holds the item, with a notch pointing at the card, and moves when the window's width reflows the cards. One item is open at a time; a click on another moves the expansion, a second click or Esc closes it. Keyboard: Space opens and closes, ↑/↓ move the selection and the open expansion follows, focus stays in the list and Tab enters the expansion. For screen readers the width makes no difference: at any width the row says whether its details are open (`aria-expanded`, `aria-controls`), the details are a region named after the item and come next in reading order, and the side panel in wide tabs gets the same semantics. Wide tabs keep today's side panel. The Inbox and search pages use the same component, since they have the same side panel | — |
| B1 | The container record and a table switcher; the relation editor offers "table in this container"; unique key columns. Keep one snapshot per open table; repair the workspace record and the database through the idle sweep | F11 |
| B2 | The task role from F11; a global index as plugin records with JSON-path indexes (done, due, assignee), updated in `apply` and the row hooks; a built-in "Tasks" view. Later, note checkboxes (the `note.save` hook, `operation_hooks.rs:44`) and review assignments feed the same index | F11 |
| B3 | Types at schema level that databases adopt (field → column mapping); a standalone view record (`workspace_records`, a new kind) whose source is "all rows of type T"; the host builds a combined snapshot and reuses the `ViewSpec` code unchanged (`views.rs:324,471`); edits go back to each row's own `database.apply` | F11 |
| B4 | A template record (rows, cells, placeholders such as `{{parent.title}}` and relative dates); a per-database rule "on addRow → create template T", run inside the same `apply_database_ops_by` transaction (`databases/store.rs:801`, `AddRow` at `:894`) so it is one undo step. Template rows go into the shared Tasks database through a two-way relation | B2 |
| V1 | `Target::File` and a files provider (find and replace by marker); Word desktop and LibreOffice through the V4 add-ins as F7 providers; SVG as the default wherever a vector fits | F7; V4 for Word desktop and LibreOffice |
| V2 | `plugins/org.key.review/crates/key-review/src/rob/algorithms.rs` | — |
| V3 | `templates/analysis.{R,py}`, with the same result shape as `metareg.rs`, `multilevel.rs` and `pubbias.rs` | — |
| V4 | A shared "external app add-in installer" taken out of `plugins/org.key.zotero/main/install.ts` (detect, copy, register, polite restart, the same states). `integrations/word-key-cite/` (Office.js task pane, sideloaded into `~/Library/Containers/com.microsoft.Word/Data/Documents/wef/`) and `integrations/libreoffice-key-cite/` (`.oxt`, Python UNO, `unopkg add`). Bundled through `apps/key-office/apps/key/package.json` `extraResources` (`:99`). Pairing in `org.key.api/main/pairing.ts` generalised for add-ins, with tokens limited to `office.citation.*`, `library.source.search` and review outputs. Fields in Zotero format (`ADDIN ZOTERO_ITEM CSL_CITATION`) so `roundtrip.rs` reads them unchanged; for ODT, Zotero's ReferenceMark naming plus a reader in `roundtrip.rs`. Each add-in is an F7 provider | F7 |
| V5 | `office.citation.scan` in key-office: find patterns such as (Author, Year) or [n], match them against the library, and offer conversion to live fields one at a time | — |
| V6 | An OpenAPI emitter in `apps/key-office/scripts/api-reference.mjs` from `docs/api/catalogue.json`. Thin generated clients in `packages/clients/{python,r,js}`: auth and pairing, workspace, `run(name, **params)`, SSE events, typed wrappers per namespace. Tutorials in `docs/api/tutorials/` (search → DataFrame, export highlights, review data → R). A CI check regenerates the clients whenever the catalogue changes | — |
| V7 | A new `renderer/cite-clipboard.ts` beside `quote-clipboard.ts`, the same three forms: a custom type `application/x-key-cite+json` (`{v, workspaceId, items: [{sourceId, locator?}], mode: "reference" \| "in-text"}`), HTML carrying the same data in a `data-key-cite` attribute, and the formatted text, HTML and RTF written today. `copyCitation`, `copyInTextCitation` and `copyItemLink` (`item-actions.ts:316-393`) add the payload; the existing "Copy references" action in `org.key.citations` returns it, so the API, CLI and MCP get the same result. Every place that lists sources gets the `item/context` menu and ⌘⇧C/⌘⇧A, global search first (`SearchPopup`, `SearchPage`). Paste: a `CitePaste` extension next to `QuotePaste` (`note-editor/quotePaste.ts`) inserts through `placeCitation` (`citations.ts`), and comments get it through R21; DOCX and PPTX paste (`docx/src/host.rs:1265`, `pptx/src/input.rs`) read the payload and run `office.citation.insert`; database text cells insert a citation link. Outside Key nothing changes: the formatted citation pastes as today | — |
| V8 | One behaviour for every citation, through the citations plugin: a click selects the citation and pins the work card (as `note-editor/citation-card.ts` and office-kit `citations/controller.ts` (`hostCard`, `:128`) do today), and the card gets **Edit** (the citation finder, as Enter and double-click do now) and **Open** / **Open Beside** per cited work. ⌘-click opens straight away; with several works, the card lists each. New Rust action `library.source.openAt {sourceId, locator: {label, value}}` resolves the citation's locator (key-cite `render.rs:23-26`, labels in `cite-finder/query.ts:6`) to a place in the file: page through the PDF's page labels, so "p. 4" finds the printed page 4; chapter and section through the PDF outline, EPUB table of contents or document headings; figure and table through their captions in `crates/key-reflow`; paragraph through reflow paragraphs. It returns the target and falls back to the start of the file with a note saying what wasn't found. The reader opens at the target and flashes it. Opening uses S10's placement. Also in the menu bar (Cite › Edit Citation, Open Cited Work) | — |
| M1 | The NeMo-Speech.cpp release archive (macOS arm64 Metal and CPU, Linux) and its GGUF models (Nemotron 3.5 ASR, Parakeet TDT v3) in `key-models/manifest.json` (and `used_by()` `:128`). The existing `media.transcriber` seam (`seam.rs:119`, owned by `org.key.media`); provider crate `plugins/org.key.transcribe/crates/key-transcribe` runs `nemo-speech transcribe --json` through `process.run` → `Vec<Cue>` → `attach_transcript` (`via: "nemo-speech"`), so search indexing works unchanged. Actions `media.transcribe {source, language?, model?}`, `media.transcribe.models`, `media.transcribe.cancel`. A "Transcribe" action on media without captions; YouTube without usable captions falls back to downloading the audio (tracker `:986`). Check language coverage, a Windows archive and each model's licence first | F8 |
| M2 | Plugins call the `media.transcriber` seam. Plugins bringing their own engine get a `localService` permission (loopback ports, opt-in) decided in `net.decide`, with a per-plugin flag in `key-safe-http/src/client.rs:321` (`LocalhostDenied` today). Real sideloading: an install sheet in `PluginsSettings.tsx` and `plugins.install` (today dev only, `dev-loader.ts:1-7`). Example `plugins/examples/local-transcriber` | M1 |
| A1 | New plugin `org.key.automations`: rules `{trigger: event+filter, row created/updated, schedule, cron; conditions; actions: catalogue action + parameter template}` as plugin records. It subscribes to `EVENTS` (`key-plugin-api/src/hook.rs:107`); one manifest job checks due schedules (the feeds `next_at` pattern), with a wall-clock "next due" for cron. `database.changed` must carry row IDs and changed columns. Actions run through the kernel (permissions, audit, journal). Afterwards, fold `database.autoAddRules` into it without losing the feature | F6 |
| I1 | `org.key.ideas`: the notes kind contribution, `ideas.promote`, `ideas.attach`, the "Ideas" saved view | F2 |
| X1 | An accessible reading view built from `crates/key-reflow`, with headings and landmarks; annotations exposed to screen readers. The PDF keeps text for only about 12 pages today (`text-overlays.ts:270-275`, `:422`). Virtual lists report their real size and position (`DatabaseView`, `motion/table/Table.tsx`, boards, chat). The tab strip becomes a tab list with arrow keys and the command palette a combobox. `prefers-contrast` and `forced-colors` themes. Spoken updates for long jobs from scheduler activity. Then an outside audit with VoiceOver, NVDA and JAWS users | F10 |

### 2.6 Smart learning (K1)
Deferred (2026-12-06) until the rest of the roadmap has merged. Abbreviation learning (item 1) is part of L6 and is built there.

A new Rust plugin, `org.key.learn`.
- **Signals:** it reads the journal through F6's per-source index, plus `source_input_changes`, merge and duplicate decisions, and filing.
- **Storage:** learned pairs are plugin records on the device. Each can be inspected and deleted in Settings.
- **Changes need acceptance:** everything is a suggestion; nothing changes until accepted, and every change can be undone.
- **Where suggestions appear:** the inspector, the import sheets, and the rules and automations UIs.

In order of value:
1. abbreviations (L6);
2. repeated corrections → suggest a rule;
3. where to file new items;
4. name forms from person merges;
5. duplicate decisions;
6. which metadata source to trust;
7. what highlight colours mean;
8. citation style and placement per document or venue;
9. reading order;
10. review screening order (check review v2 first);
11. repeated manual sequences → suggest an automation.

Depends on F6, L5 and A1.

### 2.7 Lanes and order
Four lanes, one agent each, worked strictly in order. More agents than this mostly buy merge work: the same few files (`shell-main.ts`, the reader, the note editor, `item-actions.ts`, menus and the generated API files) sit under most items. There are no wave gates: an item starts once what it waits for has merged, and while it waits, its lane takes its next item.

Each lane starts with the items that need no foundation, so the most frequent complaints are fixed in the first days.

| Lane | Owns | Queue |
|---|---|---|
| **core** (Rust) | `crates/key-store` (annotations, journal, links, duplicates, databases), `org.key.annotations`, key-cite, key-biblio, `org.key.metadata`, `org.key.rules`, `org.key.automations`, key-pdf anchoring, key-pdfium export | L8 → F2+F3 → F12 → R8 (Rust) → F1 → L1 → L2 → L7 → F6 → L5 → L6 → R10 → R15 → L10 (Rust) → A1 → fold `autoAddRules` → F11 → B1 → B2 → B3 → B4 |
| **reader** | `org.key.pdf` UI, `ReadingMode.tsx`, `WebPageReader.tsx`, `SelectionMenu.tsx`, `text-overlays.ts`, reader settings, the `text/selection` contribution | F5a → R1 → R2 → F5b → R3 → R11 → F4a → S3 → F4b → R13 → R4 → R5 → R6 → R7 → R12 → R14 → R16 → R21 (PDF reader, reading mode, web reader) → R17 → X1 (reader part) |
| **app** | `shell-main.ts`, `main/menubar/`, tab model and strip, settings catalogue, library UI, note editor, `item-actions.ts`, the accessibility kit, `org.key.ideas`, `org.key.reading`, `org.key.discovery` | S1 → S10 → S11 → S5 → S4 → L11 → V7 → V8 → R21 (`CommentEditor`, office and media hosts) → S9 → F9 → S2 → S6 → F10 → S12 → S7 → S8 → L4 (UI) → R8 (UI) → R9 · I1 → L3 → L10 (view) → X1 (shell part) |
| **office-media** | `org.key.review`, `org.key.office`, `org.key.api`, `integrations/`, `packages/clients`, key-models, `org.key.transcribe`, `org.key.epub`, key-safe-http | V2 → V3 → V5 → F7 → V1 (files) → V6 → V4 → V1 (Word desktop, LibreOffice) → F8 → M1 → M2 → R18 → R19 → R20 |

Waits across lanes (`A → B`: B waits for A to merge):

```
core F2+F3 → reader F4b · R4 · R5 · R6 · R7 · R14 ; app I1
core F12   → reader R16 ; office-media R18 · R20
core R8 (Rust) → app R8 (UI) → R9 · I1
core F6    → app L4 (UI)
core L10 (Rust) → app L10 (view) ; app L3 → "watch this map"
reader F4b → office-media R19
reader R14 → core R15 (the ink part)
app R21 (CommentEditor) → reader R21
app S9     → every later item adds its menu entries
app F10    → every later new UI ; reader X1
```

Within a lane the queue already respects the row's own "Depends on".

**Deferred:** F13 (databases out of the core) and K1 (smart learning, §2.6). L9 (clippers, one short-lived agent per site, all in parallel: they share no files) and H1 wait until the four lanes are done.

**If the core lane becomes the bottleneck,** split F11 → B1–B4 into a fifth lane: the databases code shares no files with the rest of core. Don't split any other lane.

### 2.8 How agents work
- **Start from the row.** The row names the places to change. No plan document and no item 0. Find code by the symbol next to each line number. Don't read whole large files, `tracker.md` or `b1-actions.md`.
- **Batch small items.** Items of a few lines (S1, S5, S11, R1, R2, L8, V2) are done several to a run.
- **Progress lives in the lane's own file,** `docs/program/lanes/<lane>.md`, ticked in the item's last commit. No tracker entries; no other progress file.
- **Codex loop.** The proof for a checklist item is a test or a one-line manual note. There's no minimum number of ticks per run; a run ends when its item is done or `BLOCKED:`.
- **Models.** Use a cheaper model for mechanical items: F1 registry rows, L1, V3 templates, L9, S1, S5, S11.
- **Builds.** One `CARGO_TARGET_DIR` per lane (four in all), with `CARGO_PROFILE_DEV_DEBUG=line-tables-only` and `CARGO_INCREMENTAL=0`. A shared `sccache` (`RUSTC_WRAPPER=sccache`, not installed yet) is safe across worktrees, unlike a shared target. Check `df -h` before starting the lanes, and delete the targets when the roadmap is done.

### 2.9 Testing
Test only what the change can break, at the lowest level that shows it.

**Per item (the agent):**
- type-check the packages it touched;
- `cargo test -p` for the crates it touched, and vitest for the test files next to what it touched;
- one new test that pins the new behaviour: a Rust unit test rather than a smoke, and none for a change that only draws (layout, styling, names, icons).

**Per item, never:** Electron smokes, specimen screenshots, golden recaptures, the PDF benchmark, the database probe or the full suite.

**Moves and refactors only** (moving reader parts out, F2's action move, S9's menu move): regenerate locally (`generate-api-reference.mjs`, `capability-ledger.mjs --write`), run `node apps/key-office/scripts/capability-ledger.mjs --check --base <ref>`, which fails on any action that disappears, then discard the regenerated files; plus S9's test listing every menu entry. The PDF benchmark runs only when a move touches scheduling or caching.

**Goldens and smokes.** Pixel goldens stay only for the review surfaces; the others are retired at C1. Smokes that a Rust test already covers are removed at C1. New screens get a specimen, which the orchestrator looks at, in light mode only (dark too when the item is about colour), at merge time rather than per item.

### 2.10 Merging and checkpoints
- **A lane merges in batches,** about once a day or every few items, into one integration branch, `roadmap/integration`. It doesn't merge after every item.
- **On merge, the orchestrator:**
  - regenerates the generated files: `node apps/key-office/scripts/generate-api-reference.mjs`, then `node apps/key-office/scripts/capability-ledger.mjs --write`;
  - type-checks;
  - runs the Rust and vitest tests of what the batch touched;
  - looks at the specimens of new screens.

  Lanes never commit the generated files, which removes their most frequent conflict; checks that fail on a stale ledger or API reference are skipped on lane branches. A lane rebases onto the integration branch after each merge.
- **The full suite runs only at checkpoints.** A failure goes back to the lane that owns the files. The integration branch merges into `main` at each checkpoint.

| Checkpoint | When | Extra check |
|---|---|---|
| C1 | F1–F12 and the quick wins (S1, S4, S5, S10, S11, R1–R3, L8, V2) have merged | full suite with smokes, once; the PDF benchmark, once; old annotation payloads read correctly as v2; retire the goldens and smokes named in §2.9; the user checks the forum's most frequent complaints in a release build |
| C2 | everything has merged | full suite; add-ins round-trip Zotero-format fields; rules and templates undo in one step; the accessibility checks (vitest-axe on the specimen pages, then VoiceOver and NVDA); then the outside audit |
