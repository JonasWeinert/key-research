# User databases

User databases are tables owned by a workspace. They have typed columns, free or
item-bound rows, row pages, relations, formulas and saved table, board, list, gallery,
calendar and timeline views. The existing source-library database search and legacy
saved-view databases continue to use their existing paths. Production view ordering,
filtering, grouping and search are evaluated by Rust; the TypeScript specimen is a mock.

## Data model and lifecycle

A table's identity is a key-library `workspace_records` entry of kind `database` with
`properties.table = true`. Its title, appearance and project membership remain workspace
record properties. An unmarked database record is a legacy saved view. The corresponding
key-store `db_databases` row holds the schema and revision. `db_rows` stores each row's
database ID, fractional rank, optional parent and subject, one JSON object of cells keyed by
column ID, body, revision and timestamps. Bodies are loaded for row pages, not snapshots.
Database and row data are separate from the workspace identity; there is no cross-file
transaction. Creation writes the workspace record first; opening a marked record repairs a
missing schema. Deletion removes the record first, and an idle sweep removes only schemas
whose workspace record is absent, including records hidden by trash when checking presence.

Columns have stable IDs, names, types and JSON config. A schema names its title column,
optional checkbox `doneColumn`, and saved views. Column IDs cannot be reused after deletion.
Deleting a column removes its schema entry and lazily removes its old row values; conversion
between types may scan and rewrite rows, keeping unsupported old values under `$types` so a
later conversion can restore them. Applying a batch is transactional. Stale revisions merge
per cell: edits to different cells survive and the last write to the same cell wins. A row
delete includes its subtree and is journaled with links; undo and redo use the existing
library-wide journal and discard snapshots for reload.

Free rows own their title. A bound row has a whole Key item as its subject, shows the
subject's current title and can expose read-only fields through lookup columns. A subject is
unique within a database. Relation cells hold ordered `{kind, id, anchor?}` references;
the links index is maintained transactionally for subjects and relation values. A database
row reference is `{kind: "record", id: databaseId, anchor: "row:<rowId>"}`. Deletion breaks
incoming links, and undo restores them. Resolution batches store and workspace refs; row
anchors display the current row or bound-subject title. Row search indexes title/text cells
and bound subject titles; global find and the link picker return row anchors with the
database name as detail.

Relation links use the indexed `<database id>/<column id>` owner part and resolve the
column's current name when backlinks are read. Renaming a column does not rewrite links;
deletion uses the indexed owner part together with the database identity, since IDs may
contain `/`. Legacy untagged links are repaired in small idle transactions, with a
current-schema fallback until repair completes. A monotonic link-ID counter reserves IDs
still present in old journal entries so undo cannot replace a later unrelated link.

The built-in read-only `$parent` and `$subitems` relations expose the hierarchy. Nested
views sort siblings and retain ancestors of matching rows as context; collapse hides
descendants. `childCount` and `childDone` count direct children independently of the
filter. The first checkbox added becomes `doneColumn` if none is set; an explicit operation
can change or clear it. Relation grouping uses the first ref, including its anchor; dropping
onto another relation group replaces or moves that ref to the front, retaining the rest.
Dropping onto No value clears the relation.

Dates are civil `YYYY-MM-DD` values or date-times, optionally `{start, end}`. Date-times
with offsets compare as instants; date-only values remain civil dates. Calendar and timeline
requests send local-day bounds and `utcOffsetMinutes`. A range matches on overlap. Relative
filters use `today`, `thisWeek`, `thisMonth`, `nextDays:N` or `pastDays:N`; N is positive
and includes today. A drag keeps local time and the original serialized offset. A daylight
saving gap moves to the first valid local time; a fold chooses the earlier occurrence.
Older invalid dates are not rewritten automatically and sort as empty until edited.

Formula columns reuse the source formula parser and evaluator with a row scope. Values are
lazy and invalidated by row revision, external generation and day; cycles and unsupported
results appear as cell errors. Formula checks reject list-valued and statically ambiguous
results. An unresolved result type is omitted and the renderer displays it as text.
Rollups aggregate relation targets, including `$parent` and `$subitems`. Target fields may
be stored, lookup or formula fields, provided they do not depend on a rollup. Known target
schemas are checked on save; unrestricted or later-changed targets are checked during
projection. A row's own formula may read its own rollup. Source custom property rollup IDs
use `$property:<name>` to distinguish them from built-in fields.

## Host commands

Commands run in a workspace. `ItemRef` is `{kind, id, anchor?}`; a resolved ref adds
`title`, `exists`, and optional `detail` and `anchorLabel`. Schema is
`{columns: [{id, name, type, config, resultType?}], titleColumn, doneColumn?, views}`.
Saved views have `layout`, optional `nested` and `collapsedRows`, and per-layout options:
board `{groupColumn, subGroupColumn?, hiddenGroups, collapsedGroups, properties}`; list
`{properties}`; gallery `{properties, size}`; calendar `{dateColumn, mode}`; timeline
`{startColumn, endColumn?, zoom, properties}`. A `ViewSpec` has optional `filter`, `sorts`,
`group`, `search`, `nested`, `collapsedRows`, `hiddenColumns` and `utcOffsetMinutes`. Hidden columns affect projection only; filtering, sorting and grouping still evaluate their complete values. Filters are typed
`all`, `any`, `not`, or `{kind: "condition", column, op, value}` trees. They are separate
from the source-oriented `QueryFilter`, which cannot represent the same typed tree.

| Command | Arguments and result |
| --- | --- |
| `store_database_create` | `{title}` → marked workspace record. |
| `store_database_open` | `{databaseId}` → `{schema, revision, rowCount}`; heals a missing schema. |
| `store_database_window` | `{databaseId, view, offset, limit, group?}` → `{revision, rows, groups, total, resolvedRefs}`. A row has `id`, `parentId`, `depth`, `childCount`, `childDone`, `context`, `rank`, `subject`, `cells`, `revision`, `createdAt`, `updatedAt`; no body. Relation cells (including `$parent` and `$subitems`) are `{refs: ItemRef[], more: number}` with at most eight ordered refs; `more` counts omitted refs. Hidden cells are absent. `resolvedRefs` covers only refs sent in rows/groups and row subjects. Groups are `{key, value, count, offset}`. With `group`, the requested offset and returned total are group-local. |
| `store_database_cell_refs` | `{databaseId, rowId, columnId, offset, limit}` → `{refs, resolvedRefs, total}`. Stored relations retain their order; `$subitems` uses sibling rank then ID, `$parent` has at most one ref. Limit is capped at 200 (zero returns counts only); missing rows or non-relation columns are errors. No snapshot is retained. |
| `store_database_row_position` | `{databaseId, rowId, view}` → zero-based evaluated position or null. |
| `store_database_row_ids` | `{databaseId, view, offset, limit}` → `{revision, ids}` in evaluated order. |
| `store_database_row` | `{databaseId, rowId}` → full row including `body`, or null. |
| `store_database_apply` | `{databaseId, baseRevision, ops}` → `{revision, rows, deletedRowIds, entry}`. `rows` includes explicitly added or edited rows; schema conversions may affect more rows and require a refetch. |
| `store_database_resolve` | `{refs}` → resolved refs in input order. |
| `store_database_suggestions` | `{databaseId, search}` → `{titleColumn, window}` with up to 30 target rows. Concurrent requests temporarily share a snapshot and release it when the last completes unless a pane is shown or warm. |
| `store_database_residency` | `{databaseId, state: "shown" \| "warm" \| "putAway"}` → null; put-away drops the snapshot and cancels an initial load in flight. |
| `store_database_rank_between` | `{left, right}` → fractional rank; either bound may be null. |
| `store_database_operators` | `{types}` → supported filter operators keyed by type. |
| `store_database_formula_check` | `{databaseId, formula, columnId?}` → `{ok, resultType?, error?: {message, from, to}, fields, blocks}`. |
| `store_database_formula_preview` | `{databaseId, formula, rowIds?, limit?}` → `{rows}` with value/text/type or error/hint; at most 20 rows. |
| `store_database_rollup_fields` | `{databaseId, relation}` → `{fields: [{id, name, type, of: "database" \| "source"}]}`. |
| `store_database_delete` | `{databaseId}` → whether a marked table was deleted; legacy saved views are excluded. |
| `store_database_add_choices` | `{databaseId, item}` → `{kind, kindLabel, all, subsets, present}`: what adding one item can mean. Each choice is `{id, label, kind, filters, count}`; `filters` are library filter tokens pre-filled from the item (same journal, author, tag, collection, type, year). |
| `store_database_add_matching` | `{databaseId, kind, filters?, keepAdding?}` → `{matched, added, revision, entry, rule}`: one undoable step adding a bound row per matching item not yet present; `keepAdding` (a label) also saves an auto-add rule. |
| `store_database_auto_add_rules` | `{databaseId}` → `[{id, databaseId, kind, filters, label, createdAt}]`. |
| `store_database_remove_auto_add` | `{databaseId, ruleId}` → whether the rule existed; rows it added stay. |
| `store_item_view` | `{item}` → `{item, facts, resolvedRefs, outgoing, backlinks}`: any item (a row is `record` with a `row:` anchor) with its key facts (`{label, text?, refs}`) and its own links. |

Apply operations are `setCell {rowId, columnId, value}`, `addRow {rowId?, rank,
subject?, cells?, body?, parentId?}`, `deleteRow {rowId}`, `moveRow {rowId, rank}`,
`setParent {rowId, parentId, after?}`, `indent {rowId}`, `outdent {rowId}`, `setBody
{rowId, body}`, `setDoneColumn {columnId}`, `addColumn {column, index?}`, `updateColumn
{column}`, `deleteColumn {columnId}`, `reorderColumns {columnIds}`, `addView {view}`,
`updateView {view}`, `deleteView {viewId}`, `setCellLinks {rowId, columnId, refs}` and `addCellRefs {rowId, columnId,
refs}` (a relation's links plus these, each once, in order). `setParent` moves the subtree after a
sibling or to the first position if `after` is null; indent/outdent are no-ops when no
appropriate sibling/parent exists. Apply emits `database-changed` with workspace, database
and revision. Open pages also refresh after relevant library changes.

## Links, two-way relations and auto-add

Any non-relation column can carry links beside its value: `setCellLinks` stores them under
the row's reserved `$links` cell as `{columnId: ItemRef[]}`. They are indexed with the
column's owner part like relation values, resolved in windows, shown as backlinks, and
dropped with their column. Link ends include `tag` (by name) and `collection` (by id);
`store_link_targets` offers them only when asked for by kind.

A relation limited to a database is two-way when its config names `twoWay`: the partner
column's id in the target. Writing `twoWay: true` (and an optional `reverseName`) on
`addColumn` or `updateColumn` creates the partner, mirrors existing values and stores both
ids; `false`, a type change or deleting either side makes the other one-way. Adding,
removing or deleting rows mirrors into the partner in the same transaction; a target in
another database gets its own revision and `database-changed` event.

Cell edits (`setCell`, `setPersonCell`, `setCellLinks`, `addCellRefs`) are journaled: the
batch watches the edited rows, their links and the rows a two-way edit mirrors into, so one
undo (or redo) puts both sides of a relation and their backlinks back.

"Add all that match" fills one relation cell: `database.cell.linkMatching {databaseId, rowId,
columnId, search, apply?}` finds what the column can link to whose title matches (the target
database's rows, or Key's title search over the column's kinds), at most 200. The cell's link
picker offers it under the results; the matches join what is chosen and Done saves them as
one step. With `apply` the host adds them itself through `addCellRefs`.

Auto-add rules (`db_auto_add`) keep a bulk-add choice: a kind and, for sources, library
filters. Items matching when the rule is saved count as considered (`db_auto_add_seen`);
afterwards each new match gets one bound row, once, so a deleted row is not added back.
The host runs the rules on an idle-class thread when the change generation moves.

## Adding a column type

Implement `ColumnType` and register its name in `crates/key-store/src/databases/column_types.rs`.
Provide validation, editable status, filter operators and matching, sort/group keys, search
text, normalization and conversion as appropriate; the trait has defaults. Register any
special hydration or dependency behavior in the database snapshot/host if the value is
computed or references another item. Add the type and presentation to
`apps/key-office/apps/key/src/renderer/database-column-model.ts`, and add or extend a cell
editor/display and filter input if needed. Keep the renderer's type list and specimen host
operator map aligned with the Rust registry. Test validation, conversions, sort/filter/group,
search, undo and host/renderer behavior as applicable; computed or reference types also
need batched-resolution and invalidation tests. The registered types are `title`, `text`,
`number`, `date`, `checkbox`, `select`, `multiSelect`, `url`, `relation`, `lookup`,
`createdAt`, `updatedAt`, `formula` and `rollup`.

## Memory and scheduling

Host snapshots omit bodies, keep compact column-position cells and option indexes, intern
extra keys and cache at most eight view indexes. The estimated-size cache budget is 256 MiB,
including indexes and computed caches; it evicts least-recently-used non-shown snapshots.
Shown snapshots are protected; an oversized snapshot can exceed the budget and is logged.
The planned SQL-backed escape hatch for a single huge database is not implemented. Inactive
non-shown snapshots expire after five minutes. Database tabs share the existing two warm
viewer slots with PDFs and documents; put-away releases the host snapshot and hidden
renderers clear windows, resolved refs, selection watches and drag state. A target picker
may load a temporary snapshot while its request runs; rollup field discovery reads only its
schema.

Snapshot reads use 256-row chunks, releasing the connection between chunks and yielding at
non-interactive checkpoints. An unsorted, unfiltered, ungrouped, non-nested first window can
return before loading completes. Ordered, filtered and nested views need the full snapshot.
Windows resolve returned refs and lookups in batches; view evaluation that needs them hydrates
bounded chunks and invalidates generation-dependent indexes after library changes. The
renderer retains nearby 200-row pages, ordinarily at most three, with a small extra margin
while structural edits are pending. The sub-item sheet replaces 50-row pages rather than
accumulating children. Interactive writes and click reads use the shared priority scheduler;
focused windows are foreground, shown unfocused windows visible, and orphan/link repair
work idle. Pending optimistic writes are serialized and journal actions wait for them.

These are isolated historical measurements in decimal MB, not guarantees on every machine:

| Fixture | Debug | Release |
| --- | --- | --- |
| 50,000 rows × 12 columns, three-level tree: load / sort / filter / cached 200-row window | 973.3 / 189.3 / 89.4 / 0.879 ms | 127.9 / 18.5 / 9.8 / 0.213 ms |
| Same tree RSS: before / loaded / peak / dropped | 14.93 / 62.10 / 107.66 / 101.27 MB | 10.04 / 56.02 / 101.42 / 95.04 MB |
| 50,000 rows, 12 stored columns including one relation, two formulas and one rollup: load / first 200 / cold formula sort / cached sort / cached filter | 1,022.6 / 17.54 / 1,013.6 / 106.9 / 46.90 ms | 144.1 / 2.30 / 131.4 / 12.83 / 5.97 ms |
| Same computed fixture RSS: before / loaded / evaluation peak | 16.61 / 108.84 / 142.30 MB | 11.09 / 102.79 / 135.40 MB |
| Host dispatch, 50,000 rows, two relation columns, 3,000 sources: open / first 200 / combined | 10.586 / 9.933 / 20.519 ms | 18.281 / 16.227 / 34.508 ms |
| Same dispatch RSS: before / after first window | 39.50 / 52.05 MB | 28.70 / 53.49 MB |

The tree run met the 50 MB load-increase and 100 MB peak-increase targets. The computed
fixture exceeded both original RSS increase targets; its cached formula sort met the
60 ms target. Dispatch RSS was sampled while
loading could still be in progress and is not the full-snapshot peak. RSS fell after drop
but did not return to baseline; allocator and SQLite measurements were consistent with
allocator-held pages. The renderer's end-to-end 50,000-row scroll test checks the number of
cached windows, not an independently measured JavaScript heap profile.

## Verification and remaining work

Phase 7 completed the full store and library suites (291 and 45 tests respectively, in
release with one test thread), host suite (181 passed, one ignored), workspace tests (920
non-socket tests passed), workspace typecheck, theme-colour validation and Electron build.
The host's `web_search/http.rs::a_mock_is_reached_only_through_an_override` and nine tests
in `apps/key-office/apps/key/src/main/ai/client.test.ts` could not bind loopback in the
sandbox and still need an outside rerun. The initial concurrent store run exceeded two
performance assertions under load; the serial full run passed. Focused tests for the
subsequent phase 7 review fixes passed, including the target-snapshot lifecycle and
dispatch tests. The review fixed hidden-pane window, selection and drag retention; target
snapshot retention in suggestion and rollup-field reads; workspace-scoped background
refresh and paged sub-item sheets; overlapping optimistic-edit rollback and failed
first-row retries; row-anchor picker and backlink labels; bound calendar titles; specimen
operator names; and date-range filter inputs. The permanent documentation and command
contract check complete phase 7.5. The normal Git index in this worktree can be stale because commits used a
temporary index; inspect staged work before resetting it to HEAD outside the sandbox.
The Electron production build was repeated successfully after the review fixes.

A later Phase 7 handoff inspection found that 7.5 was implemented and the plan and
checklist deleted in `df2b6956` before its checkbox was recorded. The host documentation
and dispatch contract test passed again; the missing tick was recorded before the retired
checklist was removed again. No Phase 7 items remain open. No product code changed in
that inspection.

The latest handoff inspected the full retired plan at `df2b6956^` and checklist at
`372a80e3`. All five Phase 7 items are checked; there were no open Phase 7 items to
implement or test in this run. No product code changed or tests were rerun. Phase 6c.7 release-budget verification is now complete, as recorded below. Socket-binding
checks remain explicit environment exceptions; they have not been represented as passed.

**Completed: phase 6c.7 relation paging and release budgets.** Relation paging is implemented:
window relation cells include eight refs and `more`, hidden cells are omitted, and only
sent refs and subjects are resolved. The editor and row page show `+N more` and page through
`store_database_cell_refs`. Saving a replacement relation fetches unread refs first; a
failed fetch preserves the editor for retry. Board group moves read the complete stored
relation before editing it. The existing stored/apply/full-row array contract is unchanged.

A9 ran the 20,000-child, six-level host fixture in debug and release. It checks a
200-row payload below 1 MB, eight sub-item refs with `more: 19992`, the last child page and
its resolved labels, hidden hierarchy columns, expansion depth, subtree deletion and undo.
The initial release run missed the first-window budget (30.55 ms) and deletion budget
(1,138.96 ms). Subtree deletion now removes row-owned links, marks incoming anchors and
deletes the complete row set with set SQL operations inside the same journal transaction.
The existing parent foreign-key index remains in use. No constraint or timing limit changed.

Two post-change release runs passed the original limits. The isolated run measured:

| Operation | Release result | Enforced budget |
| --- | --- | --- |
| First 200-row window | 29.78 ms | <30 ms |
| Collapse / expand | 3.94 / 2.75 ms | each <30 ms |
| Subtree delete, 20,006 rows | 265.24 ms | <300 ms |
| Undo | 3,117.88 ms | Functional restoration; no time budget |
| Window payload | 82,701 bytes | <1,000,000 bytes |

The updated debug run measured first/collapse/expand 38.25/4.20/2.84 ms, indent
11.81 ms, delete 282.15 ms and undo 3,259.24 ms, with the same payload and all hierarchy,
paging, hidden-column and restoration assertions passing.

The preceding passing release run measured first/collapse/expand 29.68/3.47/2.78 ms,
delete 265.78 ms and undo 3,107.84 ms. The first-window margin is small; the original
budget assertion remains enabled. An additional regression checks unrelated databases,
already-broken incoming links, nonlexical parent/child IDs and repeated undo/redo.
These are measured local results, not cross-machine latency guarantees.

The people-linking regression test now seeds source text before measurement and calls
`sync_people` directly, excluding FTS, insertion and merge suggestions. It bounds SQLite
VM work at 500 instructions per author rather than applying a wall-time limit. It verifies
36,000 links and exact name matches, then drops the name index in its rolled-back test
transaction as a negative control. Linking used **4,307,993 steps** both alone and alongside
the database tests (2.10 s versus 7.03 s); one unindexed missing-name lookup used 13,527
steps. All 77 focused store database/graph tests passed with four test threads. This checks
linking work under load; it does not benchmark total import or suggestion latency.

A0 verification passed 77 focused store database/graph tests with four threads, 59 host
database tests with one thread, and 248 renderer tests across 63 database files. Renderer
typecheck, theme-colour validation and the static specimen build passed. Follow-up checks
cover bounded snapshot copies, filtering on hidden complete relations, full rollup inputs
(including hidden relations), draft formula previews, active-layout field requirements,
and group refs outside the row preview. Those A0 checks were debug-only; A9 subsequently
ran the release checks above. The socket-binding exceptions remain unverified outside this
sandbox, under A9's explicit allowance to note them without failing the product checks.

**Open: visual verification.** The new paging specimen is selected with `?paging=1`. Its static build passes, but
headless Chrome and Chromium headless shell both fail in this sandbox before opening a
page: macOS `bootstrap_check_in` for the Mach-port rendezvous server returns permission
denied. No new light/dark screenshots could be captured or inspected; paging controls,
scrolling selected links, row-page relations and board moves remain visually unverified.

Headless light/dark screenshots were inspected using a mocked host for the six layouts.
They do not establish real-host rendering, native chrome or Edit menu, split panes,
accessibility, other viewport sizes, picker and missing-column sheets, relation/bound
pickers, row sheet and note editor, row-link highlighting, or pointer and keyboard paths
outside the exercised tests. The new date-filter controls and suggestion lifecycle have not
been visually inspected. All testing in this worktree is headless; no visible app or browser
was launched.
