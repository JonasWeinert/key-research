# A0: database relation paging

Read `docs/databases.md` ("Open: phase 6c.7") first.

## Checklist

- [x] 0 Plan written (this file).
- [ ] 1 Window rows carry at most the first 8 refs of every relation cell, `$subitems`
      included, plus `more: number`; hidden columns carry nothing; resolved refs cover only
      the refs sent. Contract recorded in `docs/databases.md` and the fixtures from 6c.2
      updated; the vitest contract test passes against the new fixtures.
- [ ] 2 `store_database_cell_refs({databaseId, rowId, columnId, offset, limit})` →
      `{refs, resolvedRefs, total}` in the host with tests, in the priority table.
- [ ] 3 The interface shows "+N more" in relation and sub-item cells and pages through the
      new command in the relation editor and the row page; vitest.
- [ ] 4 The 20,000-children and six-level tests run in debug and release, recorded in
      `docs/databases.md`: a 200-row window under 1 MB and under 30 ms in release, collapse
      and expand under 30 ms, subtree delete of 20,000 rows under 300 ms with undo. Fix
      what misses.
- [ ] 5 `graph::tests::people_sync_stays_fast_on_a_bulk_import` takes about 18 s alone in
      debug on main and on this branch against a 25 s limit, and fails in a full parallel
      run. Make it measure what it means (people-linking cost) robustly under load, or
      speed the code up; do not just raise the limit.
- [ ] 6 `docs/databases.md` no longer lists anything as open except what is visually
      unverified.

## Progress
