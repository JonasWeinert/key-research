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
- This run explicitly permits debug builds only. Item 4's release timings cannot be
  verified here; keep that item open with the debug results and a BLOCKED note.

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
- [ ] 4 The 20,000-children and six-level tests run in debug and release, recorded in
      `docs/databases.md`: a 200-row window under 1 MB and under 30 ms in release, collapse
      and expand under 30 ms, subtree delete of 20,000 rows under 300 ms with undo. Fix
      what misses.
      BLOCKED: this run permits debug builds only; release verification requires a later run.
      Debug payload/count/hidden-column/paging/undo assertions pass; timings are in docs/databases.md.
- [x] 5 `graph::tests::people_sync_stays_fast_on_a_bulk_import` takes about 18 s alone in
      debug on main and on this branch against a 25 s limit, and fails in a full parallel
      run. Make it measure what it means (people-linking cost) robustly under load, or
      speed the code up; do not just raise the limit.
- [ ] 6 `docs/databases.md` no longer lists anything as open except what is visually
      unverified.

## Progress
