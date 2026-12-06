# Core lane

The core lane's queue from `docs/program/roadmap-2026-12.md` §2.7, ticked in each item's last commit.

- [x] L8 — import a nested folder as collections (`mirrorFolders` on `library.import.files` and `library.projectFolders.scan`)
- [x] F2+F3 — annotation model v2 and the workspace palette (`org.key.annotations`)
  - Rust: `key_store::annotations` (typed v2, checked on write, v1 upgraded as read, `kind`/`color` columns, migration 027), plugin `org.key.annotations` (`annotation.highlight.list` moved here, `annotation.palette.list/set/remove/reorder`, `annotation.recolor`), `--annotation-<name>` tokens.
  - TS: one `Annotation` type (`plugins/org.key.annotations/ui/annotation.ts`); `ReaderAnnotation`, `MediaAnnotation`, `WebAnnotation` and `Highlight` are narrowings of it.
  - Left to the UI lanes: removing the colour lists (`reader-model.ts`, `WebPageReader.tsx`, `HighlightInfo.tsx`, `content-colors.ts`, `HighlightsPage.tsx`'s names and localStorage labels → palette `name`/`meaning`) and drawing from `--annotation-color` instead of `.color-*` (`text-overlays.ts`): reader R4, app (HighlightsPage) with R8 (UI).
- [x] F12 — Rust re-anchoring by quote (`key_store::reanchor` over `pdf.text` page text; `annotation.reanchor`; review's `carry_highlights` carries highlights made on another file, anchored again)
- [x] R8 (Rust) — `annotation.query {colors, text, tags, kinds, sources, sort, limit, offset}` (tags from the annotation's `tags` or a link to the tag). For app R8 (UI): export through `cite.processor` and the HighlightsPage swap are the UI half
- [x] F1 — one item-type and field registry (`key_store::item_types`; `library.itemType.list`)
  - Read from it: search's `type:` options, CSL, BibTeX/RIS/EndNote reading and writing, Zotero import, the app's `ITEM_TYPES`/`FIELDS` (`crates/key-store/item-types.json`), the extension's type aliases and scholarly types (`src/item-types.js`). Regenerate both with `cargo run --manifest-path crates/key-store/Cargo.toml --example item-types`; a key-store test fails when stale.
  - Types importers kept but the pickers don't offer (patent, standard, forum post, encyclopedia entry, map, letter, interview, statute, case, hearing, bill, email) are rows with `listed: false` and CSL `document`, as before; L1 gives them their CSL types.
  - Kept as they were: the extension's Save-card layout (`panel-save.js` `saveLayout`: its own fields such as volume/issue/pages in one row, editors, duration) and its type menu with icons (`panel-icons.js` `itemTypes`); BibTeX writing (it depends on the dialect). Other copies found: `key_store::icons::ACADEMIC`, `web_meta/save.rs` `ACADEMIC_TYPES`, `key-connectors/src/record.rs`.
- [x] L1 — new item types: edited volume, forum post, social media post, performance, sheet music, legal case, statute, bill, hearing (listed, with their CSL types; BibTeX `@collection`, RIS `EDBOOK` and EndNote "Edited Book" read as an edited volume). Legal fields stay properties as the Zotero import names them (Court, Docket number, Reporter, Jurisdiction, …) and fill CSL `authority`, `number`, `container-title`, `jurisdiction` (`item_types::LEGAL_PROPERTIES`); Zotero's `caseName`/`nameOfAct`/`subject`, `dateDecided`/`dateEnacted`, `reporterVolume`/`codeVolume`, `firstPage`/`codePages` and `section` reach their columns
- [x] L2 — orderable fields, original title: each type's field order per workspace (`item_types::FieldOrder`, org.key.library's `fieldOrder` records; `library.itemType.fields.set`, applied by `library.itemType.list`), reordered on the source page by dragging a field's label or Alt+Up/Down; a "more" field moved beside the type's own joins them. `originalTitle` (migration 028, CSL `original-title`, BibLaTeX `origtitle`, Zotero `originalTitle`) is in "more fields"
- [x] L7 — split a book into chapters: `key_store::parts` (chapters as sources paired `part`, `properties.partOf {parent, order, pages, pdfPages}`, the book's container, publisher, ISBN and editors; one journaled operation; `part_file` gives the book's file and pages; duplicate checks leave a book, its parts and their siblings apart). `library.source.split` in org.key.metadata: chapters from the book PDF's contents (the host's `pdf.text` `open` now answers `toc`) or Crossref `book-chapter` by ISBN, `preview` first; "Split into chapters…" in the item menu. Opening a chapter at its book's pages (`part_file`) is for the reader lane. `library.itemType.*` added to org.key.library's `owns`
- [x] F6 — history v2: migration 029 gives every journal entry a stable id, a hybrid logical clock and its device, `pinned`, and `dropped` (undone entries stay after a new operation, off the redo stack, re-appliable); `journal_sources(source_id, seq)` indexes entries by source (`history.list {sourceId}`). `journal/history.rs`: `HistorySettings` (keep 365 days, 1 GB, compact after 30 days; `None` keeps forever) applied every 64 entries and on `set_history_settings`, replacing the 200/1000/5000 prune; compaction folds one actor's plain edits of a day and drops old dropped entries; `checkpoint(label)` (pinned, skipped by undo/redo), `pin_entry`, `history_stats`, `source_history`. `history.revert {seq, fields?, force?}` writes the reverse (or re-applies an undone entry) as a new entry and returns conflicts instead when values changed since. The `history.settings.get/set` and `history.stats` actions are L4's
- [ ] L5 — metadata rules (`org.key.rules`)
- [ ] L6 — journal and series abbreviations
- [ ] R10 — merge and move annotations
- [ ] R15 — export a PDF with annotations embedded
- [ ] L10 (Rust) — `library.source.network`
- [ ] A1 — automations (`org.key.automations`)
- [ ] fold `autoAddRules` into automations
- [ ] F11 — database column roles, unique keys, containers
- [ ] B1 — several keyed tables in one database
- [ ] B2 — tasks
- [ ] B3 — shared types and standalone views
- [ ] B4 — smart templates
