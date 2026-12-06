import type {
  DatabaseColumn,
  DatabaseFilter,
  DatabaseRow,
  DatabaseRef,
  DatabaseViewSpec,
  ResolvedDatabaseRef,
} from "./database-client";
import type { Invoke } from "./library-api";
import { relationItems } from "../../../../../../plugins/org.key.databases/ui/database-relation-model";
import hostFixture from "./fixtures/database-host.json";
import { dayNumber } from "../../../../../../plugins/org.key.databases/ui/database-calendar-model";
import { libraryCommand, libraryEnds } from "./database-specimen-library";

const options = [{ id: "ready", name: "Ready", color: "green" }, { id: "review", name: "In review", color: "blue" }, {
  id: "planned",
  name: "Planned",
  color: "orange",
}];
const hostColumns = hostFixture.open.schema.columns as DatabaseColumn[];
const hostColumn = (id: string) => structuredClone(hostColumns.find(column => column.id === id)!);
export const specimenColumns: DatabaseColumn[] = [
  hostColumn("title"),
  { ...hostColumn("status"), config: { options } },
  { id: "tags", name: "Tags", type: "multiSelect", config: { options } },
  hostColumn("done"),
  { id: "amount", name: "Budget", type: "number", config: { format: "currency", currency: "GBP", decimals: 2 } },
  { ...hostColumn("date"), name: "Due date" },
  { id: "url", name: "Link", type: "url", config: {} },
  { ...hostColumn("relation"), name: "Related" },
  hostColumn("lookup"),
  hostColumn("formula"), hostColumn("bad"), hostColumn("ambiguous"), hostColumn("progress"),
  { id: "text", name: "Notes", type: "text", config: {} },
  { id: "created", name: "Created", type: "createdAt", config: {} },
  { id: "updated", name: "Updated", type: "updatedAt", config: {} },
];
export const specimenRows: DatabaseRow[] = Array.from({ length: 200 }, (_, index) => ({
  ...structuredClone(hostFixture.list.rows[1]),
  id: `row-${index}`,
  rank: String(index).padStart(4, "0"),
  subject: null,
  cells: {
    ...structuredClone(hostFixture.list.rows[1].cells),
    title: `Research project ${String(index + 1).padStart(3, "0")}`,
    status: options[index % options.length].id,
    tags: [options[index % 3].id, options[(index + 1) % 3].id],
    done: index % 2 === 0,
    amount: 1200 + index * 37.5,
    date: index === 4 ? { start: "2026-12-05", end: "2026-12-07" } : index === 199 ? null : `2026-12-${String(index % 28 + 1).padStart(2, "0")}`,
    url: "https://example.com/research",
    relation: index === 0 ? [{ kind: "record", id: "missing" }] : index % 4 === 1 ? [{ kind: "source", id: "s1" }, { kind: "tag", id: "malaria" }] : index % 4 === 2 ? [{ kind: "source", id: "s2" }] : [{ kind: "record", id: "reference" }],
    ...(index % 3 === 1 ? { $links: { text: [{ kind: "source", id: "s3" }, { kind: "person", id: "p1" }] } } : {}),
    lookup: "Research notes",
    text: "A longer note that should truncate neatly",
  },
  revision: 1,
  createdAt: Date.UTC(2026, 9, 12),
  updatedAt: Date.UTC(2026, 10, 20),
}));
const refs: ResolvedDatabaseRef[] = [
  hostFixture.board.resolvedRefs.find(ref => ref.id === "missing")!,
  { kind: "record", id: "reference", title: "Research notes", exists: true },
  ...libraryEnds,
];

/** A deterministic in-memory host: group/filter/window behavior matches the visible fixture. */
export function createDatabaseSpecimen(seedFromHost = false, pagingFixture = false): Invoke {
  let revision = seedFromHost ? hostFixture.open.revision : 1;
  let columns = structuredClone(seedFromHost ? hostColumns : specimenColumns);
  let doneColumn: string | null = "done";
  let rows: DatabaseRow[] = structuredClone(seedFromHost ? hostFixture.list.rows : specimenRows);
  for (const row of rows) for (const column of columns.filter(column => column.type === "relation")) if (row.cells[column.id] != null) row.cells[column.id] = relationItems(row.cells[column.id]);
  if (pagingFixture) rows[0].cells.relation = Array.from({ length: 130 }, (_, i) => ({ kind: "record", id: `reference-${i + 1}` }));
  const parents = new Map<string, string>(seedFromHost ? [["child", "parent"]] : [["row-1", "row-0"], ["row-2", "row-0"], ["row-3", "row-2"]]);
  const groupOptions = seedFromHost ? (hostColumns.find(column => column.id === "status")!.config as { options: typeof options }).options : options;
  const filter = { kind: "condition", column: "done", op: "is", value: true };
  const viewColumns = (visible: string[]) =>
    columns.map((column) => ({
      id: column.id,
      width: column.id === "title" ? 230 : 150,
      hidden: !visible.includes(column.id),
    }));
  let views: Record<string, unknown>[] = [
    {
      id: "all",
      name: "Research",
      layout: "table",
      group: "status",
      filter,
      sorts: [],
      columns: viewColumns(["title", "status", "tags", "done", "amount", "date", "relation"]),
    },
    {
      id: "details",
      name: "Details",
      layout: "table",
      group: "status",
      filter,
      sorts: [],
      columns: viewColumns(["title", "status", "url", "lookup", "text", "created", "updated"]),
    },
    {
      id: "manual",
      name: "Manual",
      layout: "table",
      sorts: [],
      columns: viewColumns(["title", "status", "tags", "done", "amount", "date", "relation"]),
    },
    {
      id: "tasks",
      name: "Tasks",
      layout: "list",
      nested: true,
      sorts: [],
      options: { list: { properties: ["status", "done", "date"] } },
      columns: viewColumns(["title", "status", "done", "date"]),
    },
    {
      id: "gallery",
      name: "Gallery",
      layout: "gallery",
      sorts: [],
      options: { gallery: { properties: ["status", "date"], size: "medium" } },
      columns: viewColumns(["title", "status", "date"]),
    },
    { id: "board", name: "Board", layout: "board", nested: true, sorts: [], options: { board: { groupColumn: "status", hiddenGroups: [], collapsedGroups: [], properties: ["date"] } }, columns: viewColumns(["title", "status", "date"]) },
    { id: "calendar", name: "Calendar", layout: "calendar", sorts: [], options: { calendar: { dateColumn: "date", mode: "month" } }, columns: viewColumns(["title", "date"]) },
    { id: "timeline", name: "Timeline", layout: "timeline", nested: true, sorts: [], options: { timeline: { startColumn: "date", zoom: "week", properties: ["status"] } }, columns: viewColumns(["title", "status", "date"]) },
  ];
  if (seedFromHost) views = structuredClone(hostFixture.open.schema.views);
  // The specimen stands in for the host: date comparisons use civil dates or instants.
  const compareDate = (value: string, bound: string) => value.includes("T")
    ? Date.parse(value) - Date.parse(bound)
    : value.localeCompare(bound.slice(0, 10));
  const matches = (row: DatabaseRow, filter: DatabaseFilter, view: DatabaseViewSpec): boolean => {
    if (filter.kind === "all") return filter.filters.every(child => matches(row, child, view));
    if (filter.kind === "any") return filter.filters.some(child => matches(row, child, view));
    if (filter.kind === "not") return !matches(row, filter.filter, view);
    if (filter.kind !== "condition") return false;
    const value = filter.column === "$parent" ? parents.get(row.id) ?? null : row.cells[filter.column];
    if (filter.op === "empty") return value == null || value === "" || Array.isArray(value) && !value.length;
    if (filter.op === "notEmpty") return value != null && value !== "" && (!Array.isArray(value) || value.length > 0);
    if (filter.op === "is") return value === filter.value;
    if (filter.op === "isNot") return value !== filter.value;
    const date = typeof value === "string" ? { start: value, end: value } : value && typeof value === "object" && "start" in value ? value as { start: string; end?: string } : undefined;
    if (!date || typeof date.start !== "string") return false;
    const end = typeof date.end === "string" ? date.end : date.start;
    if (filter.op === "relative" && typeof filter.value === "string") {
      const offset = view.utcOffsetMinutes ?? 0;
      const local = new Date(Date.now() + offset * 60_000);
      const today = Math.floor(local.getTime() / 86_400_000);
      let first = today, last = today;
      if (filter.value === "thisWeek") { first -= (local.getUTCDay() + 6) % 7; last = first + 6; }
      else if (filter.value === "thisMonth") {
        first = dayNumber(`${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, "0")}-01`)!;
        last = Math.floor(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) / 86_400_000) - 1;
      } else if (filter.value !== "today") {
        const match = /^(nextDays|pastDays):([1-9]\d*)$/.exec(filter.value);
        if (!match || !Number.isSafeInteger(Number(match[2]))) return false;
        if (match[1] === "nextDays") last += Number(match[2]) - 1;
        else first -= Number(match[2]) - 1;
      }
      const sign = offset < 0 ? "-" : "+", absolute = Math.abs(offset);
      const zone = `${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
      const bound = (day: number, time: string) => `${new Date(day * 86_400_000).toISOString().slice(0, 10)}T${time}${zone}`;
      return compareDate(date.start, bound(last, "23:59:59.999")) <= 0 && compareDate(end, bound(first, "00:00:00.000")) >= 0;
    }
    if (filter.op === "between" && filter.value && typeof filter.value === "object" && "start" in filter.value && "end" in filter.value) {
      const range = filter.value as { start: string; end: string };
      return compareDate(date.start, range.end) <= 0 && compareDate(end, range.start) >= 0;
    }
    if (typeof filter.value !== "string") return false;
    if (filter.op === "onOrAfter") return compareDate(end, filter.value) >= 0;
    if (filter.op === "onOrBefore") return compareDate(date.start, filter.value) <= 0;
    return false;
  };
  const relationValue = (row: DatabaseRow): DatabaseRef | null => {
    const value = row.cells.relation;
    return Array.isArray(value) && value.length ? value[0] as DatabaseRef : null;
  };
  const relationKey = (row: DatabaseRow): string => {
    const value = relationValue(row);
    return value ? `${value.kind}:${value.id}${value.anchor ? `#${value.anchor}` : ""}` : "";
  };
  const groupRow = (row: DatabaseRow, view: DatabaseViewSpec): DatabaseRow => {
    if (!view.nested) return row;
    let root = row, parent = parents.get(root.id);
    while (parent) {
      const next = rows.find(item => item.id === parent);
      if (!next) break;
      root = next;
      parent = parents.get(root.id);
    }
    return root;
  };
  const rowMatches = (row: DatabaseRow, view: DatabaseViewSpec) =>
      (!view.filter || matches(row, view.filter, view)) &&
      (!view.search || String(row.cells.title ?? "").toLowerCase().includes(view.search.toLowerCase()));
  const filtered = (view: DatabaseViewSpec) => {
    let result = rows.filter(row => rowMatches(row, view));
    if (view.nested) {
      const included = new Set(result.map(row => row.id));
      for (const row of result) {
        let parent = parents.get(row.id);
        while (parent && !included.has(parent)) {
          included.add(parent);
          parent = parents.get(parent);
        }
      }
      result = rows.filter(row => included.has(row.id));
    }
    if (view.group === "status") {
      const optionOrder = (row: DatabaseRow) => {
        const index = groupOptions.findIndex(option => option.id === groupRow(row, view).cells.status);
        return index < 0 ? groupOptions.length : index;
      };
      result = [...result].sort((a, b) =>
        optionOrder(a) - optionOrder(b)
      );
    }
    if (view.group === "done") {
      const checkboxOrder = (row: DatabaseRow) => {
        const value = groupRow(row, view).cells.done;
        return value === false ? 0 : value === true ? 1 : 2;
      };
      result = [...result].sort((a, b) => checkboxOrder(a) - checkboxOrder(b));
    }
    if (view.group === "relation") {
      const order = [...new Set(result.map(row => relationKey(groupRow(row, view))))];
      result = [...result].sort((a, b) => order.indexOf(relationKey(groupRow(a, view))) - order.indexOf(relationKey(groupRow(b, view))));
    }
    if (view.nested) {
      const ordered: typeof result = [];
      const add = (parent: string | undefined) => {
        for (const row of result.filter(item => parents.get(item.id) === parent)) {
          ordered.push(row);
          if (!view.collapsedRows?.includes(row.id)) add(row.id);
        }
      };
      add(undefined); return ordered;
    }
    return result;
  };
  const rowEnd = (item: DatabaseRef): ResolvedDatabaseRef => {
    const row = rows.find(candidate => item.anchor === `row:${candidate.id}`);
    return { ...item, title: "Research projects", detail: "database", anchorLabel: row ? String(row.cells.title ?? "Untitled row") : "Missing row", exists: !!row };
  };
  const rowFacts = (item: DatabaseRef) => {
    const row = rows.find(candidate => item.anchor === `row:${candidate.id}`);
    if (!row) return [];
    const option = (id: unknown) => options.find(o => o.id === id)?.name;
    const links = (id: string) => relationItems(((row.cells.$links ?? {}) as Record<string, unknown>)[id]);
    return [
      { label: "Status", text: option(row.cells.status) },
      { label: "Due date", text: typeof row.cells.date === "string" ? row.cells.date : undefined },
      { label: "Related", refs: relationItems(row.cells.relation) },
      { label: "Notes", text: String(row.cells.text ?? ""), refs: links("text") },
    ].filter(fact => fact.text || fact.refs?.length);
  };
  const invoke: Invoke = async <T>(command: string, args: Record<string, unknown> = {}) => {
    if (command === "store_formula_catalog") return { fields: [], properties: [], functions: [], templates: [], blocks: [], operators: [] } as T;
    if (command === "ai_status") return { configured: false } as T;
    if (command === "store_database_formula_check") {
      if (seedFromHost) return (args.formula === "{Title}" ? hostFixture.check : hostFixture.invalidCheck) as T;
      const fields = columns.map(({ id, name, type }) => ({ id, name, type }));
      return (args.formula === "{Title}" ? { ...hostFixture.check, fields } : { ok: false, error: { message: "The specimen only checks {Title}.", from: 0, to: String(args.formula ?? "").length }, fields, blocks: null }) as T;
    }
    if (command === "store_database_formula_preview") {
      const selected = Array.isArray(args.rowIds) ? rows.filter(row => (args.rowIds as unknown[]).includes(row.id)) : rows;
      return { rows: selected.slice(0, Number(args.limit ?? 6)).map(row => ({ id: row.id, title: String(row.cells.title ?? ""), value: args.formula === "{Title}" ? row.cells.title : null, type: "text" })) } as T;
    }
    if (command === "store_database_rollup_fields") {
      const relation = String(args.relation);
      if (seedFromHost) return (relation === "$subitems" ? hostFixture.fields : hostFixture.sourceFields) as T;
      const relatedColumn = columns.find(column => column.id === relation && column.type === "relation");
      const target = (relatedColumn?.config as { targetDatabase?: unknown } | undefined)?.targetDatabase;
      const fieldColumns = relation === "$subitems" || target === "specimen" ? columns.map(({ id, name, type }) => ({ id, name, type, of: "database" })) : typeof target === "string" ? [] : hostFixture.sourceFields.fields;
      return { fields: fieldColumns } as T;
    }
    if (command === "store_database_open") {
      return { revision, rowCount: rows.length, schema: { titleColumn: "title", doneColumn, ...(doneColumn ? { roles: { done: doneColumn } } : {}), columns, views } } as T;
    }
    if (command === "store_database_suggestions") {
      const window = await invoke("store_database_window", { view: { search: String(args.search ?? "") }, offset: 0, limit: 30 });
      return { titleColumn: "title", window } as T;
    }
    if (command === "store_database_operators") {
      const basic = ["is", "isNot", "empty", "notEmpty"];
      const text = [...basic, "contains"];
      const ordered = [...basic, "greater", "less"];
      const known = ["title", "text", "url", "multiSelect", "date", "number", "createdAt", "updatedAt", "rollup", "lookup", "formula", "checkbox", "select", "relation"];
      if ((args.types as string[]).some(type => !known.includes(type))) throw Error("Unknown database column type");
      return Object.fromEntries((args.types as string[]).map(type => [type,
        ["title", "text", "url", "multiSelect"].includes(type) ? text
          : type === "date" ? [...ordered, "onOrAfter", "onOrBefore", "between", "relative"]
            : ["number", "createdAt", "updatedAt", "rollup"].includes(type) ? ordered
              : ["lookup", "formula"].includes(type) ? [...text, "greater", "less"] : basic,
      ])) as T;
    }
    if (command === "store_database_window") {
      const view = args.view as DatabaseViewSpec;
      const visible = filtered(view);
      let offset = 0;
      const groups = view.group === "status"
        ? [...groupOptions, { id: "", name: "No value", color: "" }].flatMap((option) => {
          const count = visible.filter((row) => String(groupRow(row, view).cells.status ?? "") === option.id).length;
          if (!count) return [];
          const group = { key: option.id, value: option.id ? option : null, count, offset };
          offset += count;
          return [group];
        })
        : view.group === "done" ? [false, true, null].flatMap(value => {
          const count = visible.filter(row => (groupRow(row, view).cells.done ?? null) === value).length;
          if (!count) return [];
          const group = { key: value === null ? "" : String(value), value, count, offset };
          offset += count;
          return [group];
        })
        : view.group === "relation" ? [...new Set(visible.map(row => relationKey(groupRow(row, view))))].map(key => {
          const members = visible.filter(row => relationKey(groupRow(row, view)) === key);
          const group = { key, value: relationValue(groupRow(members[0], view)), count: members.length, offset };
          offset += members.length;
          return group;
        }) : [];
      const ordered = typeof args.group === "string" && view.group === "status" ? visible.filter(row => String(groupRow(row, view).cells.status ?? "") === args.group)
        : typeof args.group === "string" && view.group === "done" ? visible.filter(row => {
          const value = groupRow(row, view).cells.done;
          return (value == null ? "" : String(value)) === args.group;
        })
        : typeof args.group === "string" && view.group === "relation" ? visible.filter(row => relationKey(groupRow(row, view)) === args.group) : visible;
      const result = {
        revision,
        total: ordered.length,
        groups,
        rows: ordered.slice(Number(args.offset), Number(args.offset) + Number(args.limit)).map(row => {
          let depth = 0, parent = parents.get(row.id);
          while (view.nested && parent) { depth++; parent = parents.get(parent); }
          const children = rows.filter(item => parents.get(item.id) === row.id);
          const parentId = parents.get(row.id) ?? null;
          const ref = (id: string) => ({ kind: "record", id: seedFromHost ? "fixture-db" : "specimen", anchor: `row:${id}` });
          const cells = { ...row.cells, "$parent": parentId ? [ref(parentId)] : [], "$subitems": children.map(child => ref(child.id)), formula: row.subject ? row.cells.lookup : row.cells.title ?? null, progress: { done: children.filter(child => child.cells.done === true).length, total: children.length } };
          const projected: Record<string, unknown> = { ...cells };
          for (const id of [...columns.filter(column => column.type === "relation").map(column => column.id), "$parent", "$subitems"]) {
            if (projected[id] != null) { const items = relationItems(projected[id]); projected[id] = { refs: items.slice(0, 8), more: Math.max(0, items.length - 8) }; }
          }
          for (const id of view.hiddenColumns ?? []) delete projected[id];
          return { ...row, cells: projected, parentId, depth, childCount: children.length, childDone: doneColumn ? children.filter(item => item.cells[doneColumn!] === true).length : 0, context: !!view.nested && !rowMatches(row, view) };
        }),
        resolvedRefs: seedFromHost ? hostFixture.list.resolvedRefs.filter(ref => {
          const selected = ordered.slice(Number(args.offset), Number(args.offset) + Number(args.limit));
          return selected.some(row => (row.subject?.id === ref.id && !ref.anchor) || (Array.isArray(row.cells.relation) && row.cells.relation.some((item: DatabaseRef) => item.id === ref.id && (item.anchor ?? null) === (ref.anchor ?? null))) || (ref.anchor === `row:${parents.get(row.id)}`) || (ref.anchor && rows.some(child => parents.get(child.id) === row.id && ref.anchor === `row:${child.id}`)));
        }) : view.group === "relation" ? [...refs, ...groups.flatMap(group => {
          const ref = group.value as DatabaseRef | null;
          return ref && !refs.some(item => item.kind === ref.kind && item.id === ref.id && (item.anchor ?? null) === (ref.anchor ?? null)) ? [{ ...ref, title: ref.id, exists: true }] : [];
        })] : refs,
      };
      const sent = [...result.rows.flatMap(row => [...(row.subject ? [row.subject] : []), ...Object.values(row.cells).flatMap(relationItems), ...Object.values((row.cells.$links ?? {}) as Record<string, unknown>).flatMap(relationItems)]), ...groups.flatMap(group => relationItems([group.value]))];
      result.resolvedRefs = result.resolvedRefs.filter(ref => sent.some(item => item.kind === ref.kind && item.id === ref.id && (item.anchor ?? null) === (ref.anchor ?? null)));
      return result as T;
    }
    if (command === "store_database_row_position") {
      const index = filtered(args.view as DatabaseViewSpec).findIndex((row) => row.id === args.rowId);
      return (index < 0 ? null : index) as T;
    }
    if (command === "store_database_row_ids") {
      return {
        revision,
        ids: filtered(args.view as DatabaseViewSpec).slice(
          Number(args.offset),
          Number(args.offset) + Number(args.limit),
        ).map((row) => row.id),
      } as T;
    }
    if (command === "store_database_cell_refs") {
      const row = rows.find(row => row.id === args.rowId);
      if (!row) throw Error("Unknown database row");
      const ref = (id: string) => ({ kind: "record", id: seedFromHost ? "fixture-db" : "specimen", anchor: `row:${id}` });
      const all = args.columnId === "$subitems" ? rows.filter(child => parents.get(child.id) === row.id).map(child => ref(child.id)) : args.columnId === "$parent" ? (parents.has(row.id) ? [ref(parents.get(row.id)!)] : []) : relationItems(row.cells[String(args.columnId)]);
      const selected = all.slice(Number(args.offset), Number(args.offset) + Math.min(200, Number(args.limit)));
      return { refs: selected, total: all.length, resolvedRefs: selected.map(item => refs.find(end => end.id === item.id && (end.anchor ?? null) === (item.anchor ?? null)) ?? { ...item, title: item.id.startsWith("reference-") ? item.id.replace("reference-", "Reference ") : "Research projects", anchorLabel: item.anchor ? String(rows.find(row => item.anchor === `row:${row.id}`)?.cells.title ?? "Untitled") : undefined, exists: true }) } as T;
    }
    if (command === "store_database_row") {
      const row = rows.find((row) => row.id === args.rowId);
      return (row ? { ...row, databaseId: "specimen", body: "A note about this row." } : null) as T;
    }
    if (command === "store_database_resolve") {
      const asked = (args.refs as DatabaseRef[] | undefined) ?? [];
      if (!asked.length) return refs as T;
      return asked.map(item => item.kind === "record" && item.anchor?.startsWith("row:") ? rowEnd(item) : refs.find(end => end.kind === item.kind && end.id === item.id && (end.anchor ?? null) === (item.anchor ?? null)) ?? { ...item, title: item.id, exists: false }) as T;
    }
    const library = libraryCommand(command, args, rowEnd, rowFacts);
    if (library !== undefined) return library as T;
    if (command === "store_database_rank_between") return "z" as T;
    if (command === "store_database_apply") {
      const changed = new Set<string>();
      for (
        const op of args.ops as {
          type: string;
          view?: Record<string, unknown>;
          column?: DatabaseColumn;
          rowId?: string;
          columnId?: string; role?: string;
          value?: unknown;
          parentId?: string | null;
          after?: string | null;
          rank?: string;
          cells?: Record<string, unknown>;
        }[]
      ) {
        if (op.type === "updateView" && op.view) views = views.map((view) => view.id === op.view!.id ? op.view! : view);
        if (op.type === "addColumn" && op.column) { columns = [...columns, op.column]; if (!doneColumn && op.column.type === "checkbox") doneColumn = op.column.id; }
        if (op.type === "updateColumn" && op.column) {
          columns = columns.map((column) => column.id === op.column!.id ? op.column! : column);
          if (doneColumn === op.column.id && op.column.type !== "checkbox") doneColumn = null;
        }
        if (op.type === "deleteColumn" && op.columnId) { columns = columns.filter(column => column.id !== op.columnId); if (doneColumn === op.columnId) doneColumn = null; }
        if (op.type === "setDoneColumn" || (op.type === "setRole" && op.role === "done")) doneColumn = op.columnId ?? null;
        if (op.type === "addRow") {
          const id = op.rowId ?? `row-${crypto.randomUUID()}`;
          changed.add(id);
          rows.push({ id, rank: op.rank ?? "z", subject: null, cells: op.cells ?? {}, revision: 1, createdAt: 0, updatedAt: 0 });
          if (op.parentId) parents.set(id, op.parentId);
        }
        if ((op.type === "indent" || op.type === "outdent") && op.rowId) {
          const id = op.rowId;
          const parent = parents.get(id);
          const siblings = rows.filter(row => parents.get(row.id) === parent);
          const index = siblings.findIndex(row => row.id === id);
          if (op.type === "indent" && index > 0) parents.set(id, siblings[index - 1].id);
          if (op.type === "outdent" && parent) {
            const grandparent = parents.get(parent);
            if (grandparent) parents.set(id, grandparent); else parents.delete(id);
            const rowIndex = rows.findIndex(row => row.id === id);
            const [moving] = rows.splice(rowIndex, 1);
            rows.splice(rows.findIndex(row => row.id === parent) + 1, 0, moving);
          }
        }
        if (op.type === "setParent" && op.rowId && op.rowId !== op.parentId) {
          let ancestor = op.parentId;
          while (ancestor) { if (ancestor === op.rowId) throw Error("Cannot move a row into its subtree"); ancestor = parents.get(ancestor); }
          if (op.parentId) parents.set(op.rowId, op.parentId); else parents.delete(op.rowId);
          const index = rows.findIndex(row => row.id === op.rowId);
          if (index >= 0) {
            const [moving] = rows.splice(index, 1);
            const after = op.after ? rows.findIndex(row => row.id === op.after) : -1;
            const firstSibling = rows.findIndex(row => (parents.get(row.id) ?? null) === (op.parentId ?? null));
            rows.splice(after >= 0 ? after + 1 : firstSibling >= 0 ? firstSibling : rows.length, 0, moving);
          }
        }
        if (op.type === "setCellLinks") {
          if (op.rowId) changed.add(op.rowId);
          rows = rows.map(row => row.id === op.rowId ? { ...row, revision: row.revision + 1, cells: { ...row.cells, $links: { ...((row.cells.$links as Record<string, unknown>) ?? {}), [op.columnId!]: (op as { refs?: unknown }).refs } } } : row);
        }
        if (op.type === "setCell") {
          if (op.rowId) changed.add(op.rowId);
          rows = rows.map((row) =>
            row.id === op.rowId ? { ...row, revision: row.revision + 1, cells: { ...row.cells, [op.columnId!]: op.value } } : row
          );
        }
      }
      return { ...hostFixture.apply, revision: ++revision, rows: rows.filter(row => changed.has(row.id)).map(row => {
        const cells = Object.fromEntries(Object.entries(row.cells).filter(([id]) => (id === "$links" || !id.startsWith("$")) && !columns.some(column => column.id === id && ["formula", "rollup", "lookup"].includes(column.type))));
        return { id: row.id, databaseId: seedFromHost ? "fixture-db" : "specimen", parentId: parents.get(row.id) ?? null, rank: row.rank, subject: row.subject, cells, body: "", revision: row.revision, createdAt: row.createdAt, updatedAt: row.updatedAt };
      }) } as T;
    }
    throw new Error(`Specimen command not implemented: ${command}`);
  };
  return invoke;
}
