# Decisions and assumptions (for review)

Made while the user was away; each can be revisited. Newest first.

| Date | Decision / assumption | Why | Revisit if |
|---|---|---|---|
| 2026-11-28 | "No file panel" in Key = hide the Word-style File tab/backstage (New/Open/Save/Save As) in Key's embedding; Export/Print/Info move to Key-native places. Kept in the dev harness. | Key manages files and autosaves; a second file UI is redundant. | You meant a different panel (e.g. a linked-file details pane). |
| 2026-11-28 | Documents autosave like notes (debounced, on blur/tab switch/quit); no unsaved-changes prompts in the normal flow. | Asked for autosave; matches notes. | You want explicit saves for some files (e.g. shared .docx on a server). |
| 2026-11-28 | The editor's Citations panel is rendered by Key (shared reference sidebar with the PDF/web reader) through a host pane seam; the fork keeps a built-in fallback for the harness. | Asked to reuse the reader's sidebar/reference list instead of duplicating. | — |
| 2026-11-28 | Tiles stay canvases by default (images optional). | Image tiles were slower and didn't fix the bubble overdraw seen in CDP screenshots. | The overdraw shows on a real screen. |
| 2026-11-28 | Citation shortcut ⌃⌘C (not ⌘⇧C). | ⌘⇧C is the engine's Copy Formatting; notes use ⌃⌘C. | You prefer Word/Zotero muscle memory. |
| 2026-11-28 | DOCX citations use the notes' link format `key://source/<id>?cite=…`; document-only works use `doc:` ids with CSL-JSON in the document's `keyCitations` custom XML part. | One format across notes/DOCX (shared text model later). | An https form is needed for Google Docs/Word round trips. |
| 2026-11-28 | Word's own "Citations & Bibliography" ribbon group only appears when a document uses Word citations. | Two "Insert Citation" buttons confused. | — |
| 2026-11-28 | Opening zoom: 100 %, or Page Width when 100 % doesn't fit; the file's stored percentage is ignored. | Files stored 162 % and opened wider than the window. | — |
