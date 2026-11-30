# User databases: interface checklist (phase 6)

This is the historical queue and progress record for the interface half of phase 6,
which was developed in a separate worktree before the branches were merged. Current
architecture, verification limits and remaining work are in [databases.md](databases.md).

Historical rules for that separate worktree (not current worktree restrictions):
- Work only under `apps/` and in this file; the separate store/host agent owned `crates/`
  and the original plan and checklist before the branches were merged.
- The host does not yet have sub-items, layouts, date ranges, formulas or rollups. Build
  against the then-current phase 6 contract: put the new shapes in
  `database-client.ts` types and make the mocked host of the headless specimen and the
  vitest fakes return them. Do not build or run the Rust host.
- If the contract is missing something you need or a shape is unworkable, do not invent a
  different one silently: add a line under "Contract requests" at the end of this file
  with what you need and what you assumed meanwhile.
- The renderer never sorts, filters, groups, searches or nests rows itself.
- Tick an item only when it is implemented, its vitest tests pass, and it is committed.
  If an item is wrong or impossible add a `BLOCKED:` line under it and go on.
- Progress notes for this half go under "Progress" at the end of this file.

## Phase 6 UI

- [x] 6.4 Renderer: Formula and Rollup in the column type picker; the formula editor
      reuses `FormulaBuilder.tsx` with the database's columns as its fields; rollup has a
      small popover (relation, field, function). vitest for the model parts.
- [x] 6.11 Sub-items in the table UI: a disclosure triangle in the title cell, indentation
      by depth, "New sub-item" in the row menu and by pressing Tab on a new empty row;
      Tab and Shift-Tab indent and outdent the focused row when its title is not being
      edited (keep cell-to-cell Tab while editing as it is today, and say what you chose);
      dragging a row onto another makes it a sub-item, dragging between rows places it as
      a sibling at that depth, with a drop indicator showing the depth. The row page lists
      its sub-items with add, check and open, and shows its parent as a breadcrumb.
- [x] 6.13 Board layout: columns from a select (or checkbox, or relation) column in option
      order with counts and an optional "No value" column; cards show the title and the
      chosen properties; dragging a card to another column sets the cell, dragging within
      a column reorders (manual rank) when the view is unsorted; "+" at the foot of a
      column adds a row with that value; columns can be hidden and collapsed. Sub-items
      show as a progress line on the parent's card when nested.
  Unblocked: the contract questions are answered in docs/databases-contract-2.md.
  Answered: dropping a card on the "No value" column clears the relation cell (all refs).
  Dropping it on a group's column makes that group's ref the row's first ref: moved to the
  front if the row already has it, otherwise replacing the first ref; other refs are kept.
  Both are one `setCell` op with the new ordered list. Nothing else is needed from the host.
- [x] 6.14 List layout: one compact line per row (title, then chosen properties as quiet
      trailing text and pills), sub-items nested with disclosure triangles, the same
      selection, context menu, keyboard and "New" row as the table.
- [x] 6.15 Gallery layout: a responsive grid of cards with the title and chosen
      properties, three card sizes, virtualized by row of cards.
- [x] 6.16 Calendar layout: month and week, rows placed by the view's date column
      (spanning days when the date has an end), "+" on a day adds a row with that date,
      dragging a row to another day changes the date, rows without a date listed in a
      "No date" tray. Only the visible range is requested.
  Unblocked: the contract questions are answered in docs/databases-contract-2.md.
- [x] 6.17 Timeline layout: rows as bars from start to end date on a scrolling time axis
      with day / week / month / quarter zoom, a title column at the left (nested when the
      view is nested), drag a bar to move it and its ends to resize, today marked. Only
      the visible range is requested.
  Unblocked: the contract questions are answered in docs/databases-contract-2.md.
- [x] 6.18 Layout picker: adding a view offers the six layouts with icons; a view's menu
      has Layout and the layout's options; switching layout keeps the view's filter, sorts
      and name. Each layout handles its empty state and a missing required column (a
      calendar with no date column offers to choose or create one).
  Unblocked: the contract questions are answered in docs/databases-contract-2.md.
- [x] 6.19 Extend the headless specimen with one view per layout and a nested task list;
      shoot each in light and dark, look at them, fix what is wrong, and list what the
      screenshots cannot show. vitest for every new `*-model.ts`.
  Unblocked: the contract questions are answered in docs/databases-contract-2.md.
- [x] 6.21 `npm run typecheck`, the vitest files touched, `npm run check:theme-colors`,
      and "Progress" below updated with what was built and what is visually unverified.

- [x] 6.20b Apply docs/databases-contract-2.md throughout what is already built: the
      `doneColumn` and `childDone` fields, relation group values, the rollup field list
      command, formula blocks and preview in `FormulaBuilder`'s database mode, absent
      formula result types, and local-time range bounds with `utcOffsetMinutes`.
- [x] 6.22 After everything above: `npm run typecheck`, the vitest files touched,
      `npm run check:theme-colors`, and "Progress" updated with what is visually unverified.

## Contract requests

- For a calendar or timeline move to a local time that does not exist during a daylight-saving transition, specify whether to reject it or normalize it. The unconnected model currently uses JavaScript's local-time normalization; ambiguous local times use the earlier occurrence.

## Progress

- 6.22: Workspace `npm run typecheck`, the theme-colour check, and 25 focused vitest files (84 tests) passed; the subsequent board sizing follow-up passed its three focused files (7 tests). The headless specimen was rebuilt and passed in light and dark. Native chrome, real-host behavior, accessibility, drag and keyboard behavior outside the exercised tests, other viewport sizes, and the picker and missing-column sheets remain visually unverified. No Rust host was built or run.

- Board follow-up: card height now grows with the configured properties and nested progress line. Three focused board vitest files passed (7 tests).

- Timeline follow-up: clamped the grabbed day for visually widened point bars, so a click without movement cannot shift a date and dragging retains the pointer's day offset. The timeline integration and model files passed (14 tests).

- 6.20b: Completed the round-two audit: saved view requests carry the local UTC offset, relation and hierarchy window fakes include the contract fields, and the specimen returns target-database rollup fields for its own database. The previously built completion, formula and rollup paths were rechecked. Calendar and timeline now replace bounded pages instead of accumulating them, and switching to a custom layout clears the old table viewport. Twenty-one focused vitest files passed (63 tests), followed by six focused files (34 tests) after the final fixture adjustments; Electron typecheck passed. Real-host behavior and daylight-saving gaps/folds remain unverified.

- 6.19: The headless specimen now covers all six layouts, a nested list, a multi-day span and an undated row. Captured and inspected each layout in light and dark; the headless run also checks nested disclosure and timeline title/bar scrolling. Four focused vitest files passed (15 tests), alongside the new model tests recorded above. Screenshots cannot verify real-host behavior, native chrome, drag and keyboard operation, accessibility, other window sizes, or open sheets and menus.

- 6.18: Added the six-layout icon picker, enabled layout settings for every view, and added missing-column actions for board, calendar and timeline. Calendar and timeline can create a date column and save it with the view in one apply. Six focused vitest files passed (7 tests), Electron typecheck and the theme-colour check passed. The new picker and missing-column actions have not been visually inspected.

- 6.17: Connected the timeline to host overlap windows, nested titles and disclosure, scrolling date axes, all four zooms, bar moves and endpoint resizing, and saved layout options. Five focused vitest files passed (22 tests), including page-level move, resize and zoom checks. A headless specimen run captured board, calendar and timeline in both themes; inspection led to themed controls and clearer point bars. The screenshots do not establish native-app, real-host, pointer-device, accessibility or other viewport behavior.

- 6.16: Connected the month/week calendar to host-filtered visible-range and undated windows, date moves, day-specific row creation, and the saved mode and date column. The specimen includes a calendar; additional matching rows can be loaded in pages. Six focused vitest files passed (12 tests), including host-shaped page interaction tests, and Electron typecheck passed. The calendar remains visually unverified and has not been tested with the real host.

- 6.13: Connected board views to host-supplied groups and independently bounded group windows, with card moves, manual reordering, group-specific row creation, saved hidden/collapsed groups and properties, and nested completion counts. The specimen includes a board. Six focused vitest files passed (20 tests); Electron typecheck and the theme-colour check passed. The board has not yet been visually inspected, and real-host behavior remains unverified.

- This run, 6.16 prerequisite: built an isolated month/week calendar surface that places host-supplied spans, exposes day add and row open actions, and reports drag destinations including the grabbed day and undated rows. Its focused headless vitest passed (1 test), Electron typecheck and the theme-colour check passed. It is not connected to host windows, writes, saved view options or the database page; paging and visual inspection remain open.

- This run, 6.17 prerequisite: resizing the start of a point with separate date columns now keeps its old position as the end, and same-day gestures avoid writes. The focused timeline model vitest file passed (12 tests). The timeline UI remains open.

- This run, 6.17 prerequisite: added calendar-aligned day, week, month and quarter timeline axis segments with clipped widths. The focused timeline model vitest file passed (12 tests). These segments are not connected to a timeline UI.

- This run, 6.20b prerequisite: grouped table/list rows now identify relation groups by kind, id and anchor, and show the host-resolved title and anchor label. Relation groups sharing an id no longer collapse together; previously saved collapsed relation groups use the old key and will reopen. Four focused vitest files passed (35 tests), and Electron typecheck passed. The board and remaining fixture audit are still open.

- This run, 6.17 prerequisite: added a tested timeline edit model for moving a bar from its grabbed day and resizing either endpoint, with single-range and separate-column dates and checks against inverted spans. The focused timeline model vitest file passed (10 tests). The model is not connected to a timeline UI; the layout, zoom, gestures and visual review remain open.

- This run, 6.16 prerequisite: calendar date moves can place undated rows and preserve the grabbed day when moving a multi-day span. Invalid destinations and inverted spans remain unchanged. The focused calendar model vitest file passed (7 tests); the model is not yet connected to a calendar UI.

- This run, 6.13 prerequisite: the specimen now returns checkbox groups and the empty select group with stable keys, counts and group-relative windows. Its focused vitest file passed (12 tests), and Electron typecheck passed. The board UI and relation drop question remain open.

- This run, 6.19 prerequisite: nested specimen searches and filters now retain ancestors, mark context rows, and apply collapse before paging; row-ID windows use the same order. Select and relation grouping keep each nested subtree under its top-level row's group. The focused specimen vitest file passed (11 tests). The remaining layout specimens still need verification.

- This run, 6.13/6.20b prerequisite: the specimen now groups relation cells by their first reference, retains anchors in group keys and values, returns resolved references, and pages within a relation group. Its focused vitest file passed (9 tests), and Electron typecheck passed. The board UI and its unresolved No value drop remain open.

- This run, 6.16 prerequisite: added and tested previous/next week and month navigation, including short months, leap years and year boundaries. The model is not yet connected to a calendar UI; the item remains open. Its focused vitest file passed (6 tests).

- This run, 6.20b partially aligned: the row sheet uses the designated `doneColumn`, nested list rows show host-supplied direct-child completion counts, and optimistic schema updates and the specimen implement completion-column changes. Rollup field choices use `store_database_rollup_fields`, including unrestricted relations. Database FormulaBuilder supports host blocks and row previews and defaults an absent result type to text. Eight focused vitest files passed (43 tests), Electron typecheck and the theme-colour check passed. These changes have not been visually inspected or tested against the real host. Board completion and the remaining contract alignment still require the unbuilt layouts and fixture audit; 6.20b remains open.

- This run, 6.16 prerequisite: the specimen's mock host evaluates combined date-range and empty filters before paging, including civil spans and offset-bearing instants. Its focused test passed (6 tests). Calendar rendering and interaction still need implementation and visual review.
- This run, 6.16/6.17 prerequisites: calendar and timeline models now place offset-bearing date-times in local civil days, send full local-day bounds and `utcOffsetMinutes`, and preserve local time and the original offset when moving dates, including across a daylight-saving boundary. Three focused vitest files passed (36 tests) and Electron typecheck passed. The layouts and their interactions are still unconnected and visually unverified; daylight-saving gaps and folds need the decision requested above.
- This run, 6.13: corrected relation group labels and drops to preserve anchored refs and the remaining relation values; added host-window-based rank preparation for unsorted group reordering and a bounded per-group window cache with stale-request protection. Five focused tests passed. These pieces are not connected to a board UI, so 6.13 remains open; the relation "No value" conflict above also needs a decision.
- This run: extended the specimen with a nested task list and a gallery, inspected both in light and dark, and verified disclosure in the headless browser. The screenshots exposed table column controls on list/gallery and a group control on gallery that did not affect those layouts; those controls are now limited to layouts where they work. Two focused vitest files passed (6 tests), workspace typecheck and the theme-colour check passed, and the headless specimen passed. Screenshots do not establish real-host behavior, drag and keyboard interaction, responsiveness at other widths, or accessibility. Board, calendar and timeline remain unbuilt, and their visual review remains open. Repeat 6.21's checks after subsequent changes.

- 6.18 started: New views can choose table, list or gallery. A view menu opens a sheet to switch among those layouts, select list/gallery properties and set gallery card size; the saved name, filter, sorts and other layout options are retained. The other three layouts remain unavailable until implemented. Three focused vitest files passed (5 tests), and Electron typecheck and the theme-colour check passed. These controls have not been visually inspected.

- 6.17 started: Added a timeline model for host-side overlap filters with one date column
  or separate start and end columns, and for clipping inclusive bars to a visible range.
  An empty end is treated as a point at the start. The calendar and timeline model tests
  passed (2 files, 10 tests), as did Electron typecheck. This is not connected to a view; zoom, gestures, paging,
  nested titles and visual verification remain open. Placement currently uses date prefixes
  pending the time-zone contract decision.
- 6.16 started: Added and tested civil-day calculations for Monday-first month and week ranges, host `between`/`empty` view filters, clipping a date span to displayed days, and moving date values while retaining time and offset suffixes. The calendar UI, paged host requests and gestures are still open; no calendar is displayed yet. The focused model test passed (4 tests). Offset-aware host comparisons need the time-zone decision requested above.
- 6.15: Saved gallery views use the shared grid virtualizer, configured properties and small, medium or large card dimensions. A focused test verifies row-of-cards windowing over 50,000 rows; three vitest files passed (13 tests), and the theme-colour check passed. Gallery option controls remain in 6.18; its appearance and interactions have not yet been visually inspected.
- 6.14: Saved list views use the shared range virtualizer, host ordering and hierarchy, with title and configured properties, disclosure controls, row selection and menus, the existing cell keyboard handling, and the New row control. Group headers and collapsed ranges also use the host windows. Three focused vitest files passed (12 tests); the theme-colour check passed. Property configuration controls remain part of 6.18, and the list has not yet been visually inspected.
- 6.4: Added Formula and Rollup column creation and editing, database formula checking,
  read-only computed cell rendering, and related-database field selection. FormulaBuilder
  uses its text mode with database columns; the contract does not return a parsed block tree
  or row previews. The rollup controls use a sheet for the multi-step configuration. The
  specimen formula checker is deliberately limited to its `{Title}` fixture. Seven focused
  vitest files (19 tests) passed. Formula and rollup interactions remain visually unverified.
- 6.11 started: nested and collapsed-row settings are passed through in the host view spec,
  and parent/indent/outdent operations are typed. The disclosure-state model test passed.
  Table interactions, host-shaped window fixtures, row pages and the rest of 6.11 remain open.
- 6.11 continued: table titles use host-supplied depth and child counts, with per-view
  disclosure controls; Tab and Shift-Tab on a non-editing nested title send indent and
  outdent, while Tab in an editor retains cell navigation. The row menu can add a sub-item.
  Window types and the specimen's window response now include the contract's hierarchy and
  group key fields. Four focused vitest files passed (38 tests), and the theme-colour check
  passed. This remains incomplete: Tab on a newly edited empty row, nested drag and drop,
  row-page parent and sub-items, complete host-shaped fakes, and visual inspection remain.
- 6.11 continued: Tab in the automatically opened editor of a newly inserted empty title
  indents the row when nesting is enabled. Once text is entered, Tab saves and moves to
  the next cell as in other editors; Shift-Tab also retains editor navigation. The focused
  DatabaseCell vitest file passed (9 tests). The row sheet also resolves its parent row
  reference and shows a breadcrumb; the row-sheet vitest file passed (4 tests). Nested drag
  placement and the row-page sub-item list remain open, so 6.11 is not checked off. These
  additions have not been visually inspected.
- Electron typecheck passed after restoring ignored local symlinks to the installed shared
  reader dependencies, as in the earlier run. The theme-colour check passed.

- 6.11 completed: nested table drops use the host's `setParent` operation and a host-filtered sibling window, with a depth-positioned indicator. The row sheet lists direct children in pages, adds them, opens their row references, and checks the first checkbox column when present. The specimen supports the hierarchy operations used here. Six focused vitest files passed (22 tests), Electron typecheck and theme-colour checks passed. The new interactions have not been visually inspected; the specimen remains a limited fixture rather than a full host implementation.
- 6.13 started: the typed client and specimen can request windows within one group; layout option types and an unconnected board group/value model were added. Three focused vitest files passed (31 tests). The board UI, its interactions, and visual verification remain open; completion counts and relation group values need the contract details above.
