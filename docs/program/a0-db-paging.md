# A0: database relation paging

Read `docs/databases.md` ("Open: phase 6c.7") first.

## Plan and design

The existing snapshot evaluator owns filtering, grouping, sorting and formulas. Keep its
complete relation arrays for evaluation and storage. At the host window boundary project
relation cells to `{refs: ItemRef[], more: number}` (eight refs), then resolve only those
refs (including group refs) and subjects. `ViewSpec.hiddenColumns` omits hidden cells without changing evaluation.
Use indexed sibling queries for bounded hierarchy refs and independent child counts;
never construct all children merely to return eight. Add a store cell-ref page primitive
and expose it through the lifecycle, dispatch and priority table. The renderer accepts
stored arrays as well as projected cells; editing must preserve unseen refs. Copy bounded
stored-relation previews directly from the compact snapshot where evaluation does not need
the full relation. Rollup inputs remain complete until hydration, and draft formula previews
read complete inputs for their at-most-twenty selected rows. Layout property/date choices
remain visible even when the table's column settings hide those fields.

Scope: `crates/key-store/src/databases/`, the people performance test in
`crates/key-store/src/graph.rs`, `crates/key-desktop-host/src/user_database.rs`, new
`database_*` host files and small dispatch/priority/event additions; database renderer
components/models/tests/fixtures under `apps/key-office/apps/key/src/renderer/`; this
plan and `docs/databases.md`. No dependencies are added (existing Rust, SQLite, React,
Vitest and Playwright only; no new licences).

Headless verification: focused store projection/paging tests, host dispatch-derived fixture
and fanout tests, database Vitest tests, renderer typecheck, theme validation, static
specimen screenshots in light/dark inspected under `/tmp`. No Electron launch or sockets.

## Deviations

- The supplied checklist already exists and has six work items, so retain it rather than
  replacing it with a new 10–25 item plan.
- The original A0 run permitted debug builds only. A9 subsequently permitted release
  builds, verified the budgets and resolved that blocker; see Progress.

- Headless screenshots are currently blocked by the sandbox: Chrome and the installed
  headless shell abort on macOS Mach-port registration (`bootstrap_check_in`, permission
  denied). The static paging specimen builds; no screenshot was produced or inspected.
- Stored/apply/row cells retain the existing complete-array contract. The relation editor
  fetches unread pages only when saving a replacement array, preserving unseen refs and
  stored order; a failed fetch leaves the editor open for retry. Board group moves read
  the stored relation before replacing its first ref. Sub-item pages use the ref command
  for labels and a row window for checkbox/title values.

## Checklist

- [x] 0 Plan written (this file).
- [x] 1 Window rows carry at most the first 8 refs of every relation cell, `$subitems`
      included, plus `more: number`; hidden columns carry nothing; resolved refs cover only
      the refs sent. Contract recorded in `docs/databases.md` and the fixtures from 6c.2
      updated; the vitest contract test passes against the new fixtures.
- [x] 2 `store_database_cell_refs({databaseId, rowId, columnId, offset, limit})` →
      `{refs, resolvedRefs, total}` in the host with tests, in the priority table.
- [x] 3 The interface shows "+N more" in relation and sub-item cells and pages through the
      new command in the relation editor and the row page; vitest.
- [x] 4 The 20,000-children and six-level tests run in debug and release, recorded in
      `docs/databases.md`: a 200-row window under 1 MB and under 30 ms in release, collapse
      and expand under 30 ms, subtree delete of 20,000 rows under 300 ms with undo. Fix
      what misses.
- [x] 5 `graph::tests::people_sync_stays_fast_on_a_bulk_import` takes about 18 s alone in
      debug on main and on this branch against a 25 s limit, and fails in a full parallel
      run. Make it measure what it means (people-linking cost) robustly under load, or
      speed the code up; do not just raise the limit.
- [x] 6 `docs/databases.md` no longer lists anything as open except what is visually
      unverified.
## Progress

### 2026-11-30 — A0 paging implementation

- Inspected the clean starting worktree and the program/database/action/theme documents;
  confirmed item 0 and committed the expanded design. Disk free space was 108 GB at start
  and 96 GB at the last check, above the 25 GB stop threshold. No dependencies were added.
- Completed and committed items 1, 2, 3 and 5 in order, with item 4 explicitly blocked on
  release verification before moving to 5. Commits: `dc9283d0` (window contract/fixtures),
  `72002e15` (cell-ref paging), `3944cc2e` (interface), `888b2b49` (debug fanout assertions
  and release blocker), `ba25477a` (people-linking work test), `a5521d44` (bounded copies,
  complete rollup/draft inputs, active-layout fields and group-ref fixture fidelity).
- Passed `cargo test -p key-store --lib -- databases:: graph:: --nocapture
  --test-threads=4`: **77 tests**. The people-linking check used 4,307,993 VM steps against
  an 18,000,000-step budget during that parallel run. Its unindexed negative control used
  13,527 steps for one missing name; it no longer asserts a machine-dependent import time.
- Passed `cargo test --manifest-path crates/key-desktop-host/Cargo.toml database --
  --test-threads=1`: **59 tests**, including the dispatch-derived fixture, documentation
  contract, priorities, high fanout, complete rollup inputs and draft formulas, generation
  refresh and snapshot lifecycles. The read-only generation test also passed separately.
- Passed the final targeted store projection test after review, plus **248 tests in 63
  database renderer files** (`vitest run database Database`), renderer typecheck and theme
  validation. New interface tests cover ref paging, preserving unread refs on save,
  failure/retry, stored order/deduplication, row-page paging, bounded sub-item pages,
  relation-board moves, active-layout properties and group refs outside the row preview.
- Fanout debug runs passed all payload, hierarchy, final-page, hidden-column and undo
  assertions: **82,701 bytes** for 200 rows. The repeated isolated run measured first /
  collapse / expand **38.78 / 4.24 / 3.07 ms**, indent **14.06 ms**, delete **1.214 s** and
  undo **2.368 s**. Release builds were not run, as explicitly required for this run.
- The static paging specimen built to `/tmp/a0-db-specimen`. Chrome and Chromium headless
  shell were both launched headlessly with isolated temporary profiles; both aborted
  before opening a page because the sandbox denied macOS Mach-port registration.
  No new screenshot exists or was inspected. Paging/editor geometry, light/dark appearance,
  native integration and real pointer/keyboard behavior beyond the automated tests remain
  visually unverified. No visible app was launched and no local server was started.
- Item 6 remains blocked by the outstanding nonvisual checks. Updated `docs/databases.md`
  to distinguish implemented paging, passed debug checks, pending release checks and
  unverified visuals. Commits use a temporary index and `commit-tree`/shared-directory
  `update-ref` because the sandbox blocks this worktree's normal index and commit-message
  files; the normal index remains stale, as already described in the database handoff.

2026-11-30 A9 reconciliation: items 4 and 6 completed. The release fanout test initially
missed the budgets; set-based deletion reduced 20,006-row deletion from 1,139 ms to 265 ms
without changing journaling or foreign keys. Two release runs passed windows <30 ms,
delete <300 ms and the 82,701-byte payload/complete restoration checks. Updated debug
and 21 store mutation tests passed, including a new unrelated-database/broken-link/redo
regression. docs/databases.md records all measurements; its documentation/dispatch test
passes with only visual verification left open. A9 explicitly accepts noted socket-binding
exceptions; those outside-sandbox checks remain listed as unverified, not claimed passed.
