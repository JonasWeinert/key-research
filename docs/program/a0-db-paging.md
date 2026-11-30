# A0: database relation paging

Implementation documentation: [current feature guide](../databases.md).
The original plan is retired; this file preserves its progress and verification record.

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
