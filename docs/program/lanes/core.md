# Core lane

The core lane's queue from `docs/program/roadmap-2026-12.md` §2.7, ticked in each item's last commit.

- [x] L8 — import a nested folder as collections (`mirrorFolders` on `library.import.files` and `library.projectFolders.scan`)
- [x] F2+F3 — annotation model v2 and the workspace palette (`org.key.annotations`)
  - Rust: `key_store::annotations` (typed v2, checked on write, v1 upgraded as read, `kind`/`color` columns, migration 027), plugin `org.key.annotations` (`annotation.highlight.list` moved here, `annotation.palette.list/set/remove/reorder`, `annotation.recolor`), `--annotation-<name>` tokens.
  - TS: one `Annotation` type (`plugins/org.key.annotations/ui/annotation.ts`); `ReaderAnnotation`, `MediaAnnotation`, `WebAnnotation` and `Highlight` are narrowings of it.
  - Left to the UI lanes: removing the colour lists (`reader-model.ts`, `WebPageReader.tsx`, `HighlightInfo.tsx`, `content-colors.ts`, `HighlightsPage.tsx`'s names and localStorage labels → palette `name`/`meaning`) and drawing from `--annotation-color` instead of `.color-*` (`text-overlays.ts`): reader R4, app (HighlightsPage) with R8 (UI).
- [x] F12 — Rust re-anchoring by quote (`key_store::reanchor` over `pdf.text` page text; `annotation.reanchor`; review's `carry_highlights` carries highlights made on another file, anchored again)
- [x] R8 (Rust) — `annotation.query {colors, text, tags, kinds, sources, sort, limit, offset}` (tags from the annotation's `tags` or a link to the tag). For app R8 (UI): export through `cite.processor` and the HighlightsPage swap are the UI half
- [ ] F1 — one item-type and field registry
- [ ] L1 — new item types
- [ ] L2 — orderable fields, original title
- [ ] L7 — split an edited volume into chapters
- [ ] F6 — history v2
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
