# User databases: contract for phase 6, round 2

Answers to the interface agent's contract requests and to the store agent's contract
change. Both agents build to this file as well as "Contract for phase 6" in the plan. It is
committed identically on both branches; neither agent edits it.

1. Dates and time zones. A date cell is either a civil date (`2026-12-01`, no time) or a
   date-time with an offset. Calendars and timelines place rows in the user's local time
   zone. The renderer sends range bounds as full ISO date-times with the local offset:
   the start of the first visible local day and the end of the last. The host compares
   date-times as instants against those bounds, and a civil date matches when it falls on
   or between the civil dates of the bounds (read in the bounds' own offset). The same
   rule serves `onOrAfter`, `onOrBefore`, `between` and `relative` (the request carries
   the user's UTC offset in minutes as `utcOffsetMinutes` on the `ViewSpec` so that
   `relative` and civil-date buckets are evaluated in local time; absent means UTC).
   Dragging a date-time to another day keeps its local time of day and its offset;
   dragging a civil date keeps it a civil date.
   If the destination local time does not exist, the move uses the first valid local
   time after the gap. If it occurs twice, the move uses the earlier occurrence. The
   resulting instant is serialized with the original offset, which can make the written
   wall-clock time differ from the user's local time after a daylight-saving change.
2. Completion. A schema has an optional `doneColumn`: the id of the checkbox column that
   means "done". The host sets it to the first checkbox column when one is created and
   none is set, and clears it when that column is deleted or changes type; an apply op
   `{type: "setDoneColumn", columnId: string | null}` changes it. Each window row gains
   `childDone: number`: its direct sub-items whose `doneColumn` is checked (0 when there
   is no `doneColumn`), beside `childCount`. Board cards, list rows and the row page's
   sub-item list use `doneColumn`; with none set they show counts only and no checks.
3. Grouping by a relation column. A row is grouped under its first ref; rows with no ref
   are in the `""` group. The group's `value` is that one `ItemRef` (`{kind, id, anchor?}`)
   or `null`, and its `key` is `kind:id` or `kind:id#anchor`. The group's resolved ref is
   in the window's `resolvedRefs`. Dropping a card on another group replaces the row's
   first ref with the group's ref (or removes it for the `""` group) and keeps the rest.
4. Rollup fields. `store_database_rollup_fields({databaseId, relation})` →
   `{fields: [{id, name, type, of: "database" | "source"}]}`: for a relation limited to a
   target database, that database's columns; for `$subitems`, this database's columns;
   otherwise the source lookup fields that `lookup` columns offer.
5. Formula editor. `store_database_formula_check` also returns `blocks`: the parsed block
   tree in exactly the shape the source formula analysis already returns for
   `FormulaBuilder`'s block mode. `store_database_formula_preview({databaseId, formula,
   rowIds?: string[], limit?: number})` returns previews in exactly the shape the source
   formula preview returns, with rows in place of sources.
6. Formula result types. A formula's `resultType` may be absent when the host cannot
   settle one (list-valued or ambiguous results are rejected by the check). The interface
   treats an absent type as text and shows the check's error in the editor.
