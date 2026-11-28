# Decisions and assumptions (for review)

Made while the user was away; each can be revisited. Newest first.

| Date | Decision / assumption | Why | Revisit if |
|---|---|---|---|
| 2026-11-28 | A click on a citation selects it and shows the readers' card over it (as in the PDF reader), not the bubble; Edit on the card, ↩, ⌃⌘C or a double click edit it in the bubble. Without a host card (the harness) a click still opens the bubble. | Asked for the reader-style card; editing stays one key away. | You'd rather a click edit at once. |
| 2026-11-28 | Citations pane rows show at rest what a work is and whether the library has it ("In library", "Not in library", badges); Add to library / Inbox and the menu show on hover, focus and the current row, in the same line. The selection checkbox takes the number's place on hover; "Select ▾" replaces the row of quick-select buttons. A likely match shows only its question until answered. | Calmer rows; nothing moves on hover. | Actions should always show. |
| 2026-11-28 | Pane keyboard: ↑↓ Home End move between rows, ↩ jumps to the citation (the keyboard stays in the pane), Space shows or hides the row's card, which follows ↑↓ while open. | Review a document's references without the pointer. | — |
| 2026-11-28 | A document's abstract that lost its quotes and dashes ("?resurrect?") gives way to the abstract looked up by DOI. | Zotero data from real documents had them. | False positives on abstracts with "?" spaced oddly. |
| 2026-11-28 | Documents and PDFs share Key's two "warm viewer" slots and one pixel budget (96 MiB); a cold document tab is suspended (tiles released, document and undo kept, ~340 ms to show again). An open document can push a PDF reader out of the warm set. | One resource budget across viewers, as asked. | You'd rather keep PDFs and documents warm separately. |
| 2026-11-28 | Autosave: 1.5 s after typing pauses, at least every 20 s, on blur/background/close/quit; external changes reload (clean) or ask Reload / Keep Mine (unsaved). | Like notes; never blocks typing. | — |
| 2026-11-28 | New documents are saved into a built-in, indexed `Documents` folder per workspace, named after their title (not renamed later). | Every document needs a file; Key owns files. | You want new documents elsewhere, or renamed with their title. |
| 2026-11-28 | Indexing covers documents in linked folders and `Documents`, per heading, 20 s after the last edit, only changed passages re-embedded. Library-imported DOCX sources aren't indexed as documents yet. | Non-intrusive incremental indexing. | — |
| 2026-11-28 | Clicking a citation in the Citations pane jumps to it in the text (as reader references jump into the PDF); the card shows on hover. | Matches the reader. | — |
| 2026-11-28 | Print, Info and Options still open as single editor pages in Key (no Key equivalent yet). | Keep the functionality. | — |
| 2026-11-28 | "No file panel" in Key = hide the Word-style File tab/backstage (New/Open/Save/Save As) in Key's embedding; Export/Print/Info move to Key-native places. Kept in the dev harness. | Key manages files and autosaves; a second file UI is redundant. | You meant a different panel (e.g. a linked-file details pane). |
| 2026-11-28 | Documents autosave like notes (debounced, on blur/tab switch/quit); no unsaved-changes prompts in the normal flow. | Asked for autosave; matches notes. | You want explicit saves for some files (e.g. shared .docx on a server). |
| 2026-11-28 | The editor's Citations panel is rendered by Key (shared reference sidebar with the PDF/web reader) through a host pane seam; the fork keeps a built-in fallback for the harness. | Asked to reuse the reader's sidebar/reference list instead of duplicating. | — |
| 2026-11-28 | Tiles stay canvases by default (images optional). | Image tiles were slower and didn't fix the bubble overdraw seen in CDP screenshots. | The overdraw shows on a real screen. |
| 2026-11-28 | Citation shortcut ⌃⌘C (not ⌘⇧C). | ⌘⇧C is the engine's Copy Formatting; notes use ⌃⌘C. | You prefer Word/Zotero muscle memory. |
| 2026-11-28 | DOCX citations use the notes' link format `key://source/<id>?cite=…`; document-only works use `doc:` ids with CSL-JSON in the document's `keyCitations` custom XML part. | One format across notes/DOCX (shared text model later). | An https form is needed for Google Docs/Word round trips. |
| 2026-11-28 | Word's own "Citations & Bibliography" ribbon group only appears when a document uses Word citations. | Two "Insert Citation" buttons confused. | — |
| 2026-11-28 | Opening zoom: 100 %, or Page Width when 100 % doesn't fit; the file's stored percentage is ignored. | Files stored 162 % and opened wider than the window. | — |
