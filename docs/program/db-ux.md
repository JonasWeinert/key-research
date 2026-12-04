# DB UX: user databases after the release-build test

Branch `wave/db-ux`, cut from `wave/b1-db`. The user's feedback: link anything in Key from
any column; a smart item view with drill-down and "open in new tab" (entities such as tags
open as their own page); a fast, keyboard-first relation editor on Key's search; bulk add
("this one / all / a filtered set") with "keep adding new items that match"; and a layout
that does not overlap or jump while the window is resized, to a premium macOS standard.

Every new behaviour is a catalogue action with a Rust spec (`crates/key-actions/src/databases.rs`)
routed to a host command; the renderer only calls them.

| Action | Host command | What it does |
| --- | --- | --- |
| `library.database.apply` op `setCellLinks` | `store_database_apply` | Links on any non-relation column, stored under the row's `$links` cell, indexed as links |
| `library.item.view` | `store_item_view` | An item's facts (with the items they name), its links and backlinks |
| `library.database.addChoices` | `store_database_add_choices` | This one / all of its kind / subsets pre-filled from the item, with counts |
| `library.database.addMatching` | `store_database_add_matching` | Bound rows for every match not yet present, one undoable step; `keepAdding` saves a rule |
| `library.database.autoAddRules` | `store_database_auto_add_rules` | A database's rules |
| `library.database.removeAutoAdd` | `store_database_remove_auto_add` | Removes one; its rows stay |

Two-way relations are a relation column's `config.twoWay` (see docs/databases.md, "Links,
two-way relations and auto-add"). Auto-add rules run on the host's `database-auto-add`
thread at idle priority when the change generation moves (any write, or background imports
through `events::library_changed`).

## DB UX

- [x] **1. Links in any column.** `setCellLinks` (key-store `databases/store.rs`, `$links`
  kept by `retain_cells`, indexed by `relations::sync_row`, resolved in windows by
  `refs_in_row`, listed as backlinks by `links::query_link_records`, dropped with their
  column). `tag` and `collection` are link ends (`resolve_item_refs_in`) and picker targets
  when asked by kind (`link_targets`). Cells show compact chips with the type icon after the
  value; the link button shows on hover, ⌘K opens the picker (`DatabaseCell.tsx`); the row
  page has the same. Tests: `databases::link_tests::any_column_holds_links_that_are_indexed_resolved_and_pruned`,
  `link_targets_offer_tags_and_collections_only_when_asked`; `DatabaseAddFlow.test.tsx`
  "attaches links to any cell with ⌘K…"; host `actions_database_ux_links_item_views_bulk_adds_and_auto_add_on_the_real_host`;
  key-actions `database_ux_actions_route_links_item_views_and_bulk_adds`.
- [x] **2. Item view.** `DatabaseItemView.tsx`: header (kind, title, Open in new tab), facts
  from `Store::item_facts` (`crates/key-store/src/item_view.rs`), Links and Linked from as
  full-width rows, a breadcrumb trail with Back (⌘[). Documents drill down in place; people,
  journals, topics, tags and collections open in a new tab (collections as the library
  filtered to them); ⌘-click opens anything in a new tab. The row page (`DatabaseRowPeek.tsx`)
  is the root of the same trail, shows the row's links and backlinks and has Open in new
  tab. Chips in cells open the item view drawer. Tests: `item_view::tests::*` (2),
  `DatabaseItemView.test.tsx` (drill-down, trail, entity and ⌘-click tabs, collections),
  `DatabaseRowPeek.test.tsx` (7).
- [x] **3. Relation editor.** Rebuilt on Key's search (`search-picker/LinkPicker.tsx`,
  `link-search.ts`: `store_find` with explicit kinds, titles only, newest query wins; a
  target database's rows through `library.database.suggestions`). Keyboard first (↑↓, ↩ or
  Space toggles, ⌘↩ Done, ⇥/⇧⇥ Done and move, ⌫ removes the last chip, Esc, ⌘1–9 kinds),
  multi-select with ticks, "New row “…”" in a target database, long relations paged in and
  kept. Two-way relations in the store mirror adds, removes and deletes, within or across
  databases. Bugs found, each with a test written first: an existing link stored with
  `anchor: null` was saved twice when picked again (`does not duplicate an existing link
  whose anchor is null`); picking a chosen item did nothing instead of unchoosing it
  (`toggles a chosen result off again`); cell popups opened at the cell's corner and were cut
  off at the window's right and bottom edges (`keeps cell popups inside the window`).
  Tests: `DatabaseRelationEditor.test.tsx` (8), `link_tests::two_way_relations_mirror_adds_removes_and_deletes_across_databases`,
  `turning_on_two_way_mirrors_existing_values_within_one_database`.
- [x] **4. Bulk add and auto-add.** "Add from library" (toolbar and ⋯ menu) picks items; one
  item of an addable kind asks: Only this one, All N, subsets (same journal, author, tag,
  collection, type, year) with counts, or "Choose with filters…" — the library's own filter
  field (`SearchField`, filter tokens and builder) pre-filled from the item, counted by
  `library.source.list`. "Keep adding new … that match" saves a rule; ⋯ › Auto-add rules…
  lists and removes them (`DatabaseBoundSheet.tsx`). Tests: `databases::auto_add::tests::*`
  (choices, idempotent add, rule adds only new matches once, deleted rows stay out, removal
  stops it, other kinds), host and key-actions tests above, `DatabaseAddFlow.test.tsx` (3).
- [x] **5. Layout and resizing.** Table columns keep their widths (the pane no longer
  squeezes them, so nothing jumps while resizing); the table scrolls sideways under a pinned
  title column and sticky header; defaults by type. Toolbar labels collapse to icons below
  640 px (container query); view tabs scroll without a scrollbar. Calendar days shrink to
  72 px on one hairline grid; board trays get an inner gutter. Popups stay inside the window
  and beside their cell. Test: `scripts/database-ux-specimen.cjs` builds the specimen and,
  for table, list, gallery, board, calendar, timeline, the row page, the item view, the
  picker, the add sheet and the rules sheet, resizes one page through 1680/1280/1024/760/560
  px in light and dark, asserting through DOM geometry: no overlapping siblings, no text
  spilling out, no sideways page scroll, header aligned with body, column widths unchanged
  across widths, picker inside the window. Passes ("No overlaps at 560, 760, 1024, 1280,
  1680px in light and dark").
- [x] **6. UI quality bar** (applied to what was touched). 4/8 px spacing; table rows, picker
  results, link rows and add choices are full-width bands on hover and selection, never
  rounded boxes; no button shadows in database chrome (they read as false dividers);
  in-use filter/sort/group settings are accent text, not filled blocks; consistent 28 px
  controls, 32/36 px rows, 11/12/13 px type; focus rings 2 px accent; tokens only
  (`check:theme-colors` passes). New CSS: `search-picker/link-picker.css`,
  `db-item-view.css`, `db-add-sheet.css`, and a "DB UX" section in `user-database.css`.

Screenshots reviewed (light and dark): `/private/tmp/claude-501/-Users-jonas--claude-spares-spare-Thr04R/1b43f81f-621a-4a58-b3a6-6b14ee7f401e/scratchpad/shots-5/` — `table-{560,1024,1680}`,
`list-*`, `gallery-*`, `board-*`, `calendar-*`, `timeline-*`, `row-{560,1280}`,
`item-{560,1280}`, `picker-1280`, `add-picker-1280`, `add-choices-1280`, `add-filter-1280`,
`rules-1280`.

### Notes and open points

- Bulk add fills rows. A single relation cell gets "Add all that match “…”" in its picker
  (`database.cell.linkMatching`, matches decided by the host, at most 200; `addCellRefs`).
- Cell edits were not journaled at all, so ⌘Z after a cell or link edit undid an older step.
  They are now (`watch_cell_edits`): undo of `setCellLinks`, relation edits and their two-way
  mirrors is tested in `databases::link_tests`.
- The picker's kind row is an `OverflowTabs` row: at 1280px the kinds past "Canvases" go into
  "6 more" instead of being cut (checked by `database-ux-specimen.cjs --only picker`).
- The migration is `021_database_auto_add.sql`; another branch may also add a migration 021.
- The app-wide UI standards (`wave/ui-standards`) were being written in parallel; this
  branch uses existing tokens and px values on the 4/8 scale where the new `--kx-space-*`
  tokens do not exist yet.

### Final check

key-store lib 321 passed (the 50,000-row tree benchmark fails only under parallel load and
passes alone, as on the base branch); key-actions all passed; key-desktop-host 238 passed,
1 ignored; renderer Vitest 230 files, 1,131 tests passed; `npm run typecheck`,
`check:theme-colors`, the action inventory check and the existing `database-specimen.cjs`
geometry run pass.
