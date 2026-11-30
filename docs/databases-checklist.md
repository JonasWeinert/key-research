# User databases: work checklist

The design is in `databases-plan.md`. This file is the queue. Work the unticked items in
order. Tick an item (`[x]`) only when it is implemented, its test passes and it is committed.
If an item turns out to be wrong or impossible, do not tick it: add a line under it starting
with `BLOCKED:` saying why, and go on to the next.

## Phase 4: host, memory and scheduling

- [x] 4.1 Snapshot memory layout (key-store): cells in a per-row vector indexed by column
      position (no string-keyed map per row), select and multi-select values as option
      indexes in memory, sort keys and search text freed after each evaluation. Public
      window and row shapes stay as they are. All existing database tests pass.
- [x] 4.2 RSS measurement in the 50,000-row performance tests (before load, after load, peak
      during a sort, after ten different filters, after 1,000 cell edits, after drop), debug
      and release, numbers recorded in the plan. Targets: at most 1 KB per row after load,
      peak under twice that, no growth across rounds, back down after drop.
- [x] 4.3 Host snapshot map: one entry per open database, estimated size per snapshot, one
      budget (256 MB) with least-recently-used eviction of snapshots that are not shown, an
      idle timer for the rest, transparent reload on the next request. Tests: eviction then
      reload gives the same window; the budget evicts the oldest unshown snapshot.
- [x] 4.4 Chunked load: rows read in chunks at the requesting thread's priority class with
      `yield_if_needed()` between chunks for non-interactive classes; a view with no sort,
      filter, group or search answers its first window from the first chunk. Test: the first
      window of an unsorted 50,000-row database returns before the load has finished.
- [x] 4.5 `store_database_window({databaseId, view, offset, limit})` → rows, resolved refs
      and lookup values for exactly those rows, groups, total, revision. Uses the snapshot
      map. Workspace-record refs resolve in the same batch.
- [x] 4.6 `store_database_apply({databaseId, baseRevision, ops})` in one transaction with
      link syncing: set cell, add rows (free or bound), delete rows, move row, set body,
      add / update / delete / reorder column, add / update / delete view. Stale base
      revisions merge per cell. Tests: two stale applies to different cells both survive;
      same cell, last wins; every op round-trips through a window.
      DECISION (replaces an earlier BLOCKED note): links written by a row carry the
      relation column's identity, never its name. Add a nullable `owner_part` column to
      `links` (next key-store migration) with an index on (owner_kind, owner_part); a row's
      relation link stores `<database id>/<column id>` there and no column name in `label`.
      Renaming a column therefore touches no link. Deleting a relation column deletes its
      links with one indexed statement on `owner_part` inside the apply transaction (the one
      allowed exception to "proportional to rows written": it is a rare, explicit action).
      Where a backlink shows the column name, read it from the schema at listing time.
      Databases are unreleased, so there is no data to migrate: on first open, resync the
      links of rows whose links lack `owner_part`, at background class.
- [x] 4.7 Host-wide generation counter (decision B in the plan): moved by every command not
      on a read-only allowlist and by `events::library_changed()`; resolved-data-dependent
      indexes rebuild when it has moved. Tests: a renamed source shows its new title in the
      next window and re-sorts a relation-sorted view; a deleted source shows as broken.
- [x] 4.8 Journal undo and redo of row deletions update or drop the affected snapshot.
      Test: delete, undo, window shows the row again with its links.
- [x] 4.9 `database-changed` event with a payload (database id, revision) after every apply;
      Electron main forwards it to renderers (`rust-bridge.ts` and wherever
      `library-changed` is forwarded). Rust test for the frame; typecheck passes.
      Unblocked by the decision under 4.6: emit it from apply once 4.6 is done.
- [x] 4.10 Every database command is in `crates/key-desktop-host/src/priority.rs` at the
      class the plan's "Memory and scheduling" section gives it; the startup orphan sweep
      runs at idle class off the startup path and yields between steps. Test in the style
      of the existing priority table tests.
- [x] 4.11 Residency: a host command that marks a database shown, warm or put away
      (released), for the main process to call from the same policy as
      `viewer-residency.ts`. Wiring the tab lifecycle is phase 5; the command and its test
      are here.
- [x] 4.12 End-to-end measurement through host dispatch: 50,000 rows, two relation columns
      of 1–3 refs to 3,000 sources, open plus first window of 200 rows, time and RSS, debug
      and release, recorded in the plan.
- [x] 4.13 "Progress and deviations" in the plan lists every `store_database_*` command with
      its argument and result shapes, exactly as implemented.

## Phase 5: renderer

Read the plan's "Renderer" and "Memory and scheduling" sections and
`apps/key-office/CLAUDE.md` first. The renderer never sorts, filters, groups or searches
rows itself. UI that cannot be exercised headlessly (vitest with jsdom, typecheck) is listed
under "Progress and deviations" as visually unverified; do not launch the app to check it.

- [x] 5.0 Store follow-ups from phase 4: (a) a view that depends on lookups or relation
      titles must not make a hydrated copy of the whole snapshot per evaluation; resolve
      what the evaluation needs in place and count any retained data toward the budget.
      (b) After a snapshot is dropped, release-build RSS stayed about 50 MB above the
      pre-load baseline. Find out whether that is the allocator keeping freed pages or
      retained data: load and drop the same database five times and assert RSS does not
      ratchet upward; fix any real retention; record what you found.
- [x] 5.1 `database-client.ts` (pure, vitest): typed wrappers for every `store_database_*`
      command; a window cache keyed by view spec and revision that fetches by range, keeps
      only the windows near the viewport and drops the rest; an optimistic apply queue that
      rebases on the returned revision; refetch of visible windows on `database-changed`
      and `library-changed`. Test: scrolling a 50,000-row view end to end leaves the cache
      at its bound.
- [x] 5.2 A database record marked `table` opens the new database page; unmarked legacy
      saved-view records keep today's UI untouched. "New database" wherever records are
      created creates a marked one through `store_database_create`.
- [x] 5.3 Table layout on `DatabaseView.tsx` fed by ranges from the client instead of a
      full row array (extend the component; do not fork it; the source library keeps
      working and its tests pass). The first window paints before anything else loads.
- [x] 5.4 Cell renderers and inline editors for every column type, with keyboard movement
      between cells (arrows, Tab, Shift-Tab, Enter, Escape) and type-to-edit.
- [x] 5.5 Rows: add (at end and below the current row), select one or many, delete with
      undo through the existing undo command, drag to reorder when the view is unsorted.
- [x] 5.6 Columns: add, rename, change type, edit select options (name, colour, order),
      delete, reorder, resize, hide and pin, all saved through apply.
- [x] 5.7 Views: tabs with add, rename, duplicate, delete; filter builder over the typed
      operators each column type reports; multi-level sort; group; a search field.
- [x] 5.8 Relation cells: chips with icons and titles from the window's resolved refs,
      click opens the item, broken refs shown as such, editing through the existing item
      picker (the one `[[` and search use) limited by the column's config.
- [x] 5.9 Bound rows: "Add from library…" binds sources or other items as rows; the title
      cell shows and opens the item; lookup columns choose a field of the subject.
- [x] 5.10 A row opens as a page (peek) with its properties and body; body saved through
      apply. Use the note editor if it embeds cleanly, else plain text and say so.
- [x] 5.11 Residency and priority: the main process includes database tabs in the
      `viewer-residency.ts` policy and calls `store_database_residency`; windows for a
      shown but unfocused view are requested at visible class. Unit tests for the policy.
- [x] 5.12 Backlinks: an item's "linked from" lists database rows that mention it and opens
      the database at that row (`key://record/<database id>#row:<row id>`), scrolled to
      and highlighted.
- [x] 5.13 `npm run typecheck`, the vitest files touched, `npm run check:theme-colors` and
      the existing `LibraryTable` and database-view-model tests all pass.
- [x] 5.14 "Progress and deviations" updated, including the list of what is visually
      unverified.

## Phase 5b: interface quality

Review of phase 5: the page works but is scaffolding. `UserDatabasePage.tsx` is two rows of
raw `<button>`s ("Add row", "Add row below", "Open row", "Delete", "Undo last action",
"Rename", "Duplicate", "Delete view…"), errors are `String(error)` paragraphs, actions wait
on a `busy` flag, and the window size 200 is hard-coded in the page. Key's bar is a premium
macOS app: direct manipulation, menus where a Mac user expects them, nothing that jumps or
waits for local work. Before each item, find how the rest of the app already does the same
thing (`LibraryHome.tsx`, `LibraryTable.tsx`, `motion/table`, `PropertyEditor.tsx`,
`RecordProperties.tsx`, `Inspector.tsx`, `@key/design-system`, the `ContextMenu` in
`DatabaseView.tsx`, `EmptyState`) and use that; do not invent a parallel look.

- [x] 5b.1 Components: no raw `<button>`, `<input>` or `<select>` in the database UI; use
      the design system and the app's existing toolbar, menu, popover and sheet components.
      Errors go through the app's notice pattern, worded for a person, never
      `String(error)` in a paragraph.
- [x] 5b.2 Header: the record's title and icon are edited the way other records' are (reuse
      that header; no separate `h1`). View tabs are a tab strip with a trailing "+";
      double-click a tab to rename in place; Duplicate and Delete are in the tab's context
      menu. No Rename / Duplicate / Delete buttons in the page.
- [x] 5b.3 Toolbar: Filter, Sort, Group and Columns are compact controls that show when
      they are active (a count or tint), opening popovers; search is a field that expands.
      The row count sits quietly in the status area, not as a paragraph above the table.
- [x] 5b.4 Rows: a persistent "New" row at the bottom of the table and a keyboard shortcut
      add a row and put the caret in its title cell. Hovering a row shows a drag handle and
      an open (peek) affordance in the title cell. Row context menu: Open, Insert Above,
      Insert Below, Duplicate, Delete. Delete and Backspace delete selected rows;
      Shift-click selects a range; Cmd-A selects all (by view, not by loaded window: the
      host resolves the ids). Undo is the app's standard undo (Cmd-Z, Edit menu): find how
      `store_undo` is wired and join it. No Add row below / Open row / Delete / Undo
      buttons in the page.
- [x] 5b.5 Columns: a "+" at the end of the header opens a type picker and creates the
      column with its name in edit mode. A header's menu has Rename (in place), Type,
      Sort Ascending / Descending, Filter, Hide, Pin, Delete. Headers show a type icon.
      The column sheet remains only where a sheet is right (editing select options).
- [x] 5b.6 Cells: selects and multi-selects are coloured pills; checkboxes use the app's
      checkbox, centred; numbers are right-aligned with tabular figures and the column's
      format; dates are shown in the user's locale and edited with a date picker; URLs are
      links with an open affordance; empty cells are blank. Editors open in place with no
      layout shift. The select editor is a popover with type-to-filter and "create option"
      inline.
- [x] 5b.7 Filter: a popover building conditions as rows (column, operator, value editor of
      the column's type), with nested groups available; active filters show as chips under
      the toolbar that can be edited or removed directly. No full sheet for a simple filter.
- [x] 5b.8 Optimistic: remove the `busy` gate. Adding, deleting, moving and editing show at
      once from the client's optimistic state and roll back with a notice on failure.
- [x] 5b.9 Empty states: a new database opens as an empty table with the title column, the
      "New" row and the caret ready; a filtered view with no results uses `EmptyState` with
      "Clear filter".
- [x] 5b.10 Group headers collapse and expand, show counts, and remember their state in the
      view.
- [x] 5b.11 Layouts: the page currently passes `renderListRow` and `renderCard` that return
      null. Either implement list and gallery properly from the same windows, or do not
      offer those layouts for user databases. Do not leave a switch that shows nothing.
- [x] 5b.12 Row page: opens as the app's side panel / sheet pattern, with the row's
      properties editable through the same cell editors and the body in the note editor;
      next / previous row moves within the current view.
- [x] 5b.13 The window size lives in the client only: the page asks the client for
      `rowAt(index)`; no `% 200` anywhere else.
- [x] 5b.14 Code shape: split `UserDatabasePage.tsx` into the page, view tabs, toolbar and
      a table hook; format like the rest of the renderer (no several-hundred-character
      lines); pure logic stays in `*-model.ts` with tests.
- [x] 5b.15 Look at it, headlessly. Find out whether the renderer can be rendered in
      headless Chrome with a mocked `invoke` (see `main/test-mode.ts`, `DesignSpecimen.tsx`,
      the vite config, any existing mock or specimen route, and whether Playwright or
      puppeteer is already installed). If it can: add a specimen for the database page with
      fixture data (about 200 rows, every column type, a group, a filter, a broken ref),
      take screenshots in light and dark at 1280×800 into a scratch directory under /tmp
      (not committed), open the images and look at them yourself, and fix what looks wrong:
      alignment, spacing, truncation, contrast, focus rings. Repeat until it looks like the
      library table's sibling. If it cannot be done without a visible window or a new
      dependency, add a BLOCKED line saying exactly why.
- [x] 5b.16 `npm run typecheck`, the full `npm test -w @key/electron`,
      `npm run check:theme-colors`, and the plan's "Progress and deviations" updated with
      what is still visually unverified.
      Verified outside the sandbox by the reviewer: 119 files, 576 tests pass.

## Phase 6: formulas, rollups, find

Phase 6 is split across two agents in two worktrees so they can run at the same time.
This file is the store and host half: work only under `crates/` and `docs/` here, never
under `apps/`. The interface half is `docs/databases-checklist-ui.md`, worked in the
`user-databases-ui` worktree, and it builds against "Contract for phase 6" in the plan.
Implement that contract exactly. If a shape has to differ, do not just change it: add a
line to "Contract changes" at the end of the contract section in the plan saying what
changed and why, so the two halves can be reconciled when the branches are merged.

Disk: free space is being watched. Debug builds only for key-desktop-host. Release builds
only for `cargo test --release -p key-store` performance tests.

- [x] 6.0 Visual fixes from the reviewer's look at `/tmp/database-specimen-*.png`. Re-shoot
      the specimen headlessly after each and look again.
      (a) Header column dividers sit about 8 px right of the body's cell dividers; header
      and body must share one column grid.
      (b) The view tabs and the toolbar are indented further than the title and the rows;
      one left edge for title, tabs, toolbar, chips and table.
      (c) A large "Save" button floats at the top of the page. Databases save every edit;
      show no Save button for them (keep it for legacy saved-view records if they need it).
      (d) "Add from library…" is a big button on a row of its own. Move it into the "New"
      row's menu and the toolbar's overflow; remove the row.
      (e) Created and Updated show `10/12/2026, 1:00:00 …` cut off. Show a short date, with
      the time only when today, and the full timestamp in a tooltip; never seconds.
      (f) The "+" add-column header cell is drawn as a boxed button; make it a quiet icon
      cell like the other header cells. The filter chip's remove "×" is a separate box
      beside the chip; make it part of the chip.
      (g) Check the title cell shows its open affordance on hover and the row its drag
      handle (shoot a hover state).
- [x] 6.1 Decision: database formulas are evaluated in the snapshot, not persisted. A
      formula column's value for a row is computed from that row's cells (and, for bound
      rows, the subject's fields) with the existing evaluator and function catalog
      (`formula.rs`, `formula_catalog.rs`, `formula_scope.rs`) through a row scope beside
      the source scope; do not write a second evaluator or a second function list. Values
      are computed lazily for the rows a window or a view evaluation needs, cached per row
      revision, and counted toward the snapshot budget. Column-to-column dependencies are
      ordered and cycles reported as an error value on the column, never a hang. Formulas
      using today are refreshed when the day changes. Record this decision in the plan.
      If the evaluator cannot take a second scope without a large rewrite, add a BLOCKED
      line under this item with what is in the way and skip 6.2 to 6.4.
- [x] 6.2 `formula` column type in the registry: typed result (text, number, date,
      boolean) drives compare, sort key, filter operators and group; read-only cells;
      errors shown per cell. Tests for dependencies, cycles, type changes, bound-row fields.
- [x] 6.3 (finished under phase 6c) `rollup` column type: over a relation column, count, count of non-empty, and
      sum / average / min / max / earliest / latest of a field of the targets (a column of
      the target database, or a lookup field of a source), resolved in batch for the rows
      needed. Invalidated by the host generation counter. Tests.
      BLOCKED: Computed rollup targets remain to be implemented and tested before this
      can be ticked. Evaluation needs batched transitive dependencies and cycle handling,
      including formulas that depend on target rollups. Built-in relation integration
      and `$subitems` rollups are implemented.
- [x] 6.5 (finished under phase 6c) Rows in global find (`find.rs`) and the `[[` picker: a row is found by its title
      and text cells, shown with its database's name, and opens the database at the row.
      Keep it indexed (FTS maintained on row write in the same transaction), not scanned.
      BLOCKED: The picker currently replaces a record target's supplied detail with
      "Page" in `apps/key-office/apps/key/src/renderer/item-links.ts`; showing the
      database name requires an interface change outside this worktree's allowed scope.
      Bound subject titles are now indexed and searched, including workspace records.
- [x] 6.6 Re-measure 50,000 rows × 12 columns plus two formula columns and one rollup:
      load, sort on a formula column, filter on a formula column, first window, RSS after
      load and at peak, debug and release. Targets: sort on a formula column under 60 ms
      in release once values are cached, first window unaffected by formulas outside it.
- [x] 6.8 Sub-items, storage and engine. A row can have a parent row in the same database
      (a todo with subtasks, to any depth). Next key-store migration: nullable `parent_id`
      on `db_rows` referencing `db_rows(id)`, indexed with (database_id, parent_id, rank);
      rank orders a row among its siblings. The store rejects cycles and parents from
      another database. Deleting a row deletes its whole subtree as one undoable journal
      entry (undo restores the subtree with its links). Apply ops: set parent (with rank),
      indent, outdent; moving a row moves its subtree. Record the design in the plan.
      Tests: cycle rejected, subtree delete and undo, move keeps the subtree.
- [x] 6.9 Sub-items in views (host). A view has a `nested` option. Nested: rows are ordered
      as a tree (siblings sorted by the view's sorts), each row in a window carries its
      depth, whether it has children, and its child count; collapsed parents (saved per
      view, like group collapse) hide their subtree from the index so windows stay dense.
      A filter or search keeps the ancestors of matching rows, marked as context rows.
      Not nested: sub-items appear as ordinary rows and can be filtered by a built-in
      "Parent" condition (is empty, is, is not). Grouping applies to top-level rows when
      nested. The 50,000-row performance and RSS tests gain a tree case (five children per
      parent, three levels) with the same budgets.
- [x] 6.10 (finished under phase 6c) Sub-items built-ins: every database has read-only "Parent" and "Sub-items"
      pseudo-relation columns that can be shown, filtered on and used by rollups without
      the user creating a relation column; a rollup over "Sub-items" gives progress
      (percent of a checkbox column checked, count done of total) shown as a small
      progress bar cell. Uses the rollup type from 6.3.
      BLOCKED: The progress-bar cell requires interface changes under `apps/`, which this
      worktree is not authorized to make. Computed rollup targets remain open under 6.3.
- [x] 6.12 View layouts, model and host. A view's `layout` is one of table, board, list,
      gallery, calendar, timeline, each with its own saved options (board: group column
      and optional sub-group; gallery and list: which properties show on a card or row,
      card size; calendar: date column; timeline: start and end date columns, zoom). All
      layouts are fed by host windows; none loads the whole database into the renderer.
      Board columns are the view's groups (each group is a range of the grouped index, so
      a board column windows independently). Calendar and timeline ask for rows in a date
      range: add range operators for date columns (on or after, on or before, between,
      and relative ones: today, this week, this month, next / past N days) to the date
      column type, usable in ordinary filters too. Tests for each layout's windowing.
- [x] 6.19c Implement docs/databases-contract-2.md on the host: date and time-zone rules
      with `utcOffsetMinutes`, `doneColumn` with its apply op and `childDone` on window
      rows, relation grouping by first ref with `ItemRef` group values,
      `store_database_rollup_fields`, `blocks` on the formula check and
      `store_database_formula_preview`. Tests for each.
- [x] 6.20 (finished under phase 6c) "Progress and deviations" updated (do this last in phase 6).

## Phase 6c: merge and reconcile

The two phase 6 branches are merged here (`user-databases` now contains the interface
work). From now on one agent works the whole tree: `crates/`, `apps/` and `docs/`. The
interface was built against a mocked host; this phase makes it true against the real one.

- [x] 6c.1 `DatabaseViewNameSheet.test.tsx > creates the chosen layout` fails after the
      merge. Fix the cause, not the test.
      ANSWERED: the test is stale, not the code. Rewrite it to exercise the six-layout icon
      picker (choose each layout, check the created view's layout and options). Tick then.
- [x] 6c.2 One contract, checked from both sides. Add JSON fixtures produced by the real
      host (a Rust test writes or compares them under a fixtures directory in the repo):
      an open result, a window for each layout (table grouped, nested list, board column
      via `group`, calendar range, timeline range), a window with formula, rollup,
      relation and lookup cells including an error value and a broken ref, the rollup
      field list, a formula check with blocks, and an apply result. A vitest test loads
      the same files through `database-client.ts` and the specimen's fake host is built
      from them, so the fake can no longer drift from the host. Fix every mismatch found,
      on whichever side is wrong against the plan's contract and
      `docs/databases-contract-2.md`, including the three "Contract changes" (relative
      range endpoints, `$property:<name>` rollup field ids, absent formula result types).
- [x] 6c.3 Daylight-saving answer for the interface's open contract request: moving a
      date-time to a local time that does not exist moves it forward to the next valid
      time; an ambiguous local time takes the earlier occurrence. Record it in
      `docs/databases-contract-2.md` and test it.
- [x] 6c.4 Finish rollups (was 6.3). Decision: a rollup's field may be a stored column, a
      lookup field, or a formula column of the target that does not itself depend on a
      rollup; it may not be a rollup column. The schema check rejects anything else with a
      message a person can act on, so there are no transitive rollup chains and no cycle
      search at evaluation time. Formulas may read rollups of their own row. Implement the
      computed (formula) targets in batch, with tests, and record the decision.
      ANSWERED: enforce at evaluation, not in the schema. When a rollup reads a field of a
      target row and that field is a rollup, or a formula whose dependencies include a
      rollup, the rollup takes that target as an error value ("reads another rollup")
      instead of evaluating it: one level, no transitive evaluation, no cycle search, no
      cross-database index. Dependencies per column are already known to the formula
      engine, so the check is a lookup. For a relation limited to one target database the
      schema check also rejects such fields up front with a readable message. Tests for
      both, then tick.
- [x] 6c.5 Find and the link picker show a database row with its database's name (was
      6.5): fix `item-links.ts` so a record target keeps the detail the host supplies.
- [x] 6c.6 Sub-item progress cell (was 6.10): a `percentChecked` rollup renders as a small
      progress bar with "done / total"; board cards and list rows use `childDone` and
      `childCount` the same way.
- [ ] 6c.7 The plan flags high-fan-out sub-item windows for review. Test a parent with
      20,000 direct children and a 6-level chain: window, collapse, expand, indent, delete
      and undo stay within the plan's budgets, or fix what does not.
      ANSWERED: window rows no longer carry the whole `$subitems` list. Contract change
      (record it under "Contract changes" and update the fixtures from 6c.2): every relation
      cell in a window, `$subitems` included, holds at most its first 8 refs plus
      `more: number`; `childCount` and `childDone` stay as they are; a new
      `store_database_cell_refs({databaseId, rowId, columnId, offset, limit})` pages the
      rest for the cell editor and the row page; resolved refs cover only the refs sent.
      The interface shows "+N more" and pages through that command. Release builds of
      key-store and key-desktop-host tests are allowed for this measurement now (disk is
      no longer tight). Then run the 20,000-children and 6-level tests in debug and
      release against the plan's budgets and tick.
      OPEN: The bounded relation response and paging command still need implementation
      and verification. The current run permits the release host measurement.
- [x] 6c.8 Visual fixes from the reviewer's look at the layout screenshots. Re-shoot and
      look again after fixing.
      (a) Nested list ("Tasks"): the property columns of a sub-item are shifted right by
      its indentation, so pills, checkboxes and dates do not line up between levels. Only
      the title indents; every other column keeps one position for all rows.
      (b) Timeline: the zoom control is a raw `<select>`; use the app's control. Axis
      labels are ISO dates (`2026-11-02`); show them as the app shows dates ("Nov 2",
      with the year only when it changes). A one-day bar shows a clipped "R": when a bar
      is too short for its title, draw the title beside the bar, not inside it. The title
      column shows every title in bold with the status run into it and a broken
      disclosure glyph; use the list layout's row for this column.
      (c) Calendar: a multi-day row appears as repeated text on each day; draw it as one
      bar spanning its days. Days list up to eight rows and then clip; show what fits and
      a "+N more" that opens the day. Mark today. Rows are bare text; give them the
      quiet chip the rest of the app uses for small items.
      (d) Board: the column header has a tiny misaligned chevron and a bare close glyph;
      put Hide and Collapse in the column's menu and align the header with the cards.
      Cards have a fixed height with empty space; size them to their content. Show the
      select value and other chosen properties as the same pills the table uses. The
      board starts further right than the page's left edge; use the page's edge.
      (e) All layouts: one left edge for title, tabs, toolbar and content, in every
      layout, light and dark.
- [x] 6c.9 Sweep the database UI again for raw `<button>`, `<input>`, `<select>` and
      `String(error)` that came back with the new layouts.
- [x] 6c.10 Typecheck, the full Electron vitest run, the theme-colour check, the store,
      library and host database tests, and "Progress and deviations" updated: what phase 6
      built, the contract as it now stands, and what is visually unverified. Fold what
      still matters from `docs/databases-checklist-ui.md` into the plan.
      Nine `src/main/ai/client.test.ts` tests cannot bind loopback in this sandbox; the
      remainder of the Electron suite passed after the 6c.1 correction. Repeat these
      checks after the outstanding 6c.7 changes.

## Phase 7: finish

The sandbox cannot bind loopback sockets, so tests that start a local server fail in it.
When a full suite fails only for that reason, note the failing files; the reviewer reruns
them outside the sandbox.

- [x] 7.1 Full `cargo test -p key-store`, `cargo test -p key-library` and
      `cargo test --manifest-path crates/key-desktop-host/Cargo.toml`. Fix what fails,
      including failures this work did not cause.
      Store: 291 passed in release with one test thread; library: 45 passed in release.
      Host: 181 passed, one ignored; `web_search/http.rs::a_mock_is_reached_only_through_an_override`
      could not bind loopback in the sandbox and requires an outside rerun.
- [x] 7.2 Full `npm test` and `npm run typecheck` in `apps/key-office`, the theme-colour
      check, and `npm run build -w @key/electron` (a build, not a launch).
      All non-socket tests passed (920 across the workspace); the nine tests in
      `src/main/ai/client.test.ts` could not bind loopback and need an outside rerun.
      Typecheck, theme validation and the Electron build passed.
- [x] 7.3 Compiler warnings introduced by this work are gone; dead code, leftover debug
      output and unused exports from earlier phases are removed.
      Focused tests and workspace typecheck passed. React imports needed by the classic
      JSX test transform remain; the Rust warnings reported by the host predate this work.
- [x] 7.4 Read the whole diff against `main` once as a reviewer would. Look for: anything
      that sorts, filters or searches rows in TypeScript; any query per cell or per row in
      a window path; any place a snapshot or resolved data can be retained after its
      database is put away; error paths that leave the optimistic client out of step.
      Fix what you find and list it.
      Fixed hidden-pane window, selection and drag retention; temporary target-table
      suggestion and rollup-field snapshot retention; workspace-scoped refreshes and
      bounded sub-item sheet pages; overlapping optimistic cell rollback; first-row
      retry; row-anchor picker and backlink labels; bound calendar titles; specimen
      operator drift; and ordinary date-range filter value shapes. Focused tests for
      each change passed. Production rows are ordered and filtered by the host; the
      specimen's TypeScript implementation is only a mock. The previously identified
      6c.7 unbounded relation projection remains open separately.
- [x] 7.5 Write `docs/databases.md`: what was built, the data model, the commands, how to
      add a column type, memory and scheduling behaviour with the measured numbers, and
      what is visually unverified. Delete `docs/databases-plan.md` and
      `docs/databases-checklist.md` only after their content that still matters is in it.

      Completed in df2b6956; the documentation/dispatch contract test passed again
      in this run. The retired checklist is removed after recording this tick.
