# Reader lane

Queue from `docs/program/roadmap-2026-12.md` §2.7, in order.

- [x] F5a Reader settings
- [x] R1 Turn off citation hover cards and link marks
- [x] R2 Default zoom: fit page height (command `pdf.fit-page`; its View › Page Layout place comes with app S9)
- [x] F5b Saved view state per document
- [x] R3 Remember zoom and position after a restart
- [x] R11 Two-page view (commands `pdf.single-page`, `pdf.two-pages`; their View › Page Layout places come with app S9)
- [x] F4a Text-selection contribution, shell half
- [x] S3 Look up selected text (⌘⇧E, Edit menu "Look Up Selection"; ⌘⇧L was taken by the notes library)
- [x] F4b Text-selection contribution, reader half (PDF, reading mode, web reader, note bubble; no `SelectionTools` move: the PDF reader gained a few lines only. The DOCX overlays and database cells draw `useTextSelectionMenu` when their owners next touch them)
- [x] R13 Dictionary lookup from a selection (macOS; its Annotate menu place comes with app S9)
- [x] R4 Your own highlight colours (palette swatches in the PDF reader, reading mode, web reader and highlight card; editor in Settings › General › Highlight colours and the swatch menu's "Colours…"; shortcuts in the PDF reader; recolour bar in Highlights. Old per-Mac colour names move into palette meanings once)
- [x] R5 Strikethrough and underline (a Highlight/Underline/Strikethrough toggle before the swatches in the PDF reader, reading mode and web reader, and on an open mark's card; the kind picked last is what the swatches make next. New app icon `underline`, the editor's drawing)
- [x] R6 Personal bookmarks (a Bookmarks button in the PDF toolbar, filled when the page in view is bookmarked; a Bookmarks panel in the reader's own panels, beside Outline and Comments, rather than the shell's docked ReaderPanel, which is another view; commands `pdf.bookmark`, `pdf.bookmarks`, their Annotate menu place comes with app S9. Bookmarks are left out of Highlights and the inspector)
- [x] R7 Resize a highlight (PDF reader: the open highlight has a handle at each end; dragging one past the other swaps them)
- [x] R12 Editable outline — edit, re-level, add here, reset; kept per source in key-store (`library.outline.get/set`)
- [x] R14 Ink pen and area annotations — PDF reader: Draw and Mark an area toolbar tools (commands `pdf.draw`, `pdf.markArea`; Annotate menu place with S9), a colour bar while drawing, Esc or Done to stop; a drawing opens a menu to recolour or remove it. Stored as `ink`/`region` annotations; left out of the inspector (Highlights already skips ones without text). New icon `area`
- [x] R16 Reload the PDF when the file changes — main watches an open library reader's file (`plugins/org.key.pdf/main/reader-file-watch.ts`, settled 700 ms, re-watched after a replace-save); host command `library_source_refresh` re-hashes it (source takes the new `fileHash`/`fileSize`, indexed again; unchanged bytes do nothing); then `annotation.reanchor` and the tab swaps to the new hash with the view state kept and a "The file changed on disk" notice (shown by org.key.web's notice slot, like "replaced"). Like `followSharedFiles`, the docked details panel is not carried over. Menu item "Reload from Disk" waits for S9
- [x] R21 One comment editor (PDF reader, reading mode, web reader) — comments are written in org.key.notes's `CommentEditor` (⌘↩ saves with what was just typed, Esc cancels; its menus count as inside the card) and an open highlight's comment shows in the note editor read-only, through `CommentNoteEditor` / `CommentNote` in the shell's note-editing.tsx. While notes is off each reader keeps its own box. Comment lists and tooltips read note Markdown (`*x*`, `~~x~~`, links, quotes) with the reader's own renderer; the plain editor still writes back only what it reads. Media and the document and presentation panes are other lanes'
- [x] R17 Read Aloud — `crates/key-speech` holds Read Aloud's generic parts moved out of key-docx (sentences, language and voice choice, the system's speech programs, Speech Dispatcher, the player); `vendor/patches/key-docx/0001-read-aloud-uses-key-speech.patch` (pending, recorded in `upstream.json`, checked by `vendor-update.mjs verify`) makes the engine use it. org.key.pdf's `pdf.readAloud.start/control/status/voices` read reading mode's items (the stored layout analysis) sentence by sentence; the sentence being read is lit as a mark on the page and in reading mode, and the page view follows it. Toolbar speaker button and ⌥⌘Space (`pdf.readAloud`, Annotate › Read Aloud with S9), a player bar (previous, play/pause, next, speed, stop), Settings › General › Read Aloud: voice, speed, own speech command (local or self-hosted TTS), skip headings, footnotes, line numbers, citations and references
- [ ] X1 (reader part)
