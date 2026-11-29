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
- [ ] 4.9 `database-changed` event with a payload (database id, revision) after every apply;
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
