import type {
  DatabaseColumn,
  DatabaseFilter,
  DatabaseRow,
  DatabaseRef,
  DatabaseViewSpec,
  ResolvedDatabaseRef,
} from "./database-client";
import type { Invoke } from "./library-api";

const options = [{ id: "ready", name: "Ready", color: "green" }, { id: "review", name: "In review", color: "blue" }, {
  id: "planned",
  name: "Planned",
  color: "orange",
}];
export const specimenColumns: DatabaseColumn[] = [
  { id: "title", name: "Title", type: "title", config: {} },
  { id: "status", name: "Status", type: "select", config: { options } },
  { id: "tags", name: "Tags", type: "multiSelect", config: { options } },
  { id: "done", name: "Done", type: "checkbox", config: {} },
  { id: "amount", name: "Budget", type: "number", config: { format: "currency", currency: "GBP", decimals: 2 } },
  { id: "date", name: "Due date", type: "date", config: {} },
  { id: "url", name: "Link", type: "url", config: {} },
  { id: "relation", name: "Related", type: "relation", config: {} },
  { id: "lookup", name: "Lookup", type: "lookup", config: { field: "title" } },
  { id: "text", name: "Notes", type: "text", config: {} },
  { id: "created", name: "Created", type: "createdAt", config: {} },
  { id: "updated", name: "Updated", type: "updatedAt", config: {} },
];
export const specimenRows: DatabaseRow[] = Array.from({ length: 200 }, (_, index) => ({
  id: `row-${index}`,
  rank: String(index).padStart(4, "0"),
  subject: null,
  cells: {
    title: `Research project ${String(index + 1).padStart(3, "0")}`,
    status: options[index % options.length].id,
    tags: [options[index % 3].id, options[(index + 1) % 3].id],
    done: index % 2 === 0,
    amount: 1200 + index * 37.5,
    date: index === 4 ? { start: "2026-12-05", end: "2026-12-07" } : index === 199 ? null : `2026-12-${String(index % 28 + 1).padStart(2, "0")}`,
    url: "https://example.com/research",
    relation: [{ kind: "record", id: index === 0 ? "missing" : "reference" }],
    lookup: "Research notes",
    text: "A longer note that should truncate neatly",
  },
  revision: 1,
  createdAt: Date.UTC(2026, 9, 12),
  updatedAt: Date.UTC(2026, 10, 20),
}));
const refs: ResolvedDatabaseRef[] = [
  { kind: "record", id: "missing", title: "Archived source", exists: false },
  { kind: "record", id: "reference", title: "Research notes", exists: true },
];

/** A deterministic in-memory host: group/filter/window behavior matches the visible fixture. */
export function createDatabaseSpecimen(): Invoke {
  let revision = 1;
  let columns = structuredClone(specimenColumns);
  let doneColumn: string | null = "done";
  let rows = structuredClone(specimenRows);
  const parents = new Map<string, string>([["row-1", "row-0"], ["row-2", "row-0"], ["row-3", "row-2"]]);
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
  // The specimen stands in for the host: date comparisons use civil dates or instants.
  const compareDate = (value: string, bound: string) => value.includes("T")
    ? Date.parse(value) - Date.parse(bound)
    : value.localeCompare(bound.slice(0, 10));
  const matches = (row: DatabaseRow, filter: DatabaseFilter): boolean => {
    if (filter.kind === "all") return filter.filters.every(child => matches(row, child));
    if (filter.kind === "any") return filter.filters.some(child => matches(row, child));
    if (filter.kind === "not") return !matches(row, filter.filter);
    if (filter.kind !== "condition") return false;
    const value = filter.column === "$parent" ? parents.get(row.id) ?? null : row.cells[filter.column];
    if (filter.op === "empty") return value == null || value === "" || Array.isArray(value) && !value.length;
    if (filter.op === "notEmpty") return value != null && value !== "" && (!Array.isArray(value) || value.length > 0);
    if (filter.op === "is") return value === filter.value;
    if (filter.op === "isNot") return value !== filter.value;
    const date = typeof value === "string" ? { start: value, end: value } : value && typeof value === "object" && "start" in value ? value as { start: string; end?: string } : undefined;
    if (!date || typeof date.start !== "string") return false;
    const end = typeof date.end === "string" ? date.end : date.start;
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
      (!view.filter || matches(row, view.filter)) &&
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
        const index = options.findIndex(option => option.id === groupRow(row, view).cells.status);
        return index < 0 ? options.length : index;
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
  return async <T>(command: string, args: Record<string, unknown> = {}) => {
    if (command === "store_formula_catalog") return { fields: [], properties: [], functions: [], templates: [], blocks: [], operators: [] } as T;
    if (command === "ai_status") return { configured: false } as T;
    if (command === "store_database_formula_check") {
      const fields = columns.map(({ id, name, type }) => ({ id, name, type }));
      return (args.formula === "{Title}" ? { ok: true, resultType: "text", fields, blocks: { t: "field", name: "Title" } } : { ok: false, error: { message: "The specimen only checks {Title}.", from: 0, to: String(args.formula ?? "").length }, fields }) as T;
    }
    if (command === "store_database_formula_preview") {
      const selected = Array.isArray(args.rowIds) ? rows.filter(row => (args.rowIds as unknown[]).includes(row.id)) : rows;
      return { rows: selected.slice(0, Number(args.limit ?? 6)).map(row => ({ id: row.id, title: String(row.cells.title ?? ""), value: args.formula === "{Title}" ? row.cells.title : null, type: "text" })) } as T;
    }
    if (command === "store_database_rollup_fields") {
      const relation = String(args.relation);
      const relatedColumn = columns.find(column => column.id === relation && column.type === "relation");
      const target = (relatedColumn?.config as { targetDatabase?: unknown } | undefined)?.targetDatabase;
      const fieldColumns = relation === "$subitems" || target === "specimen" ? columns.map(({ id, name, type }) => ({ id, name, type, of: "database" })) : typeof target === "string" ? [] : [{ id: "title", name: "Title", type: "text", of: "source" }];
      return { fields: fieldColumns } as T;
    }
    if (command === "store_database_open") {
      return { revision, rowCount: rows.length, schema: { titleColumn: "title", doneColumn, columns, views } } as T;
    }
    if (command === "store_database_operators") {
      return Object.fromEntries(columns.map((column) => [column.type, ["is", "isNot", "isEmpty", "isNotEmpty"]])) as T;
    }
    if (command === "store_database_window") {
      const view = args.view as DatabaseViewSpec;
      const visible = filtered(view);
      let offset = 0;
      const groups = view.group === "status"
        ? [...options, { id: "", name: "No value", color: "" }].flatMap((option) => {
          const count = visible.filter((row) => String(groupRow(row, view).cells.status ?? "") === option.id).length;
          if (!count) return [];
          const group = { key: option.id, value: option.id ? { id: option.id, name: option.name } : null, count, offset };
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
      return {
        revision,
        total: ordered.length,
        groups,
        rows: ordered.slice(Number(args.offset), Number(args.offset) + Number(args.limit)).map(row => {
          let depth = 0, parent = parents.get(row.id);
          while (view.nested && parent) { depth++; parent = parents.get(parent); }
          const children = rows.filter(item => parents.get(item.id) === row.id);
          return { ...row, parentId: parents.get(row.id) ?? null, depth, childCount: children.length, childDone: doneColumn ? children.filter(item => item.cells[doneColumn!] === true).length : 0, context: !!view.nested && !rowMatches(row, view) };
        }),
        resolvedRefs: view.group === "relation" ? [...refs, ...groups.flatMap(group => {
          const ref = group.value as DatabaseRef | null;
          return ref && !refs.some(item => item.kind === ref.kind && item.id === ref.id && (item.anchor ?? null) === (ref.anchor ?? null)) ? [{ ...ref, title: ref.id, exists: true }] : [];
        })] : refs,
      } as T;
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
    if (command === "store_database_row") {
      const row = rows.find((row) => row.id === args.rowId);
      return (row ? { ...row, databaseId: "specimen", body: "A note about this row." } : null) as T;
    }
    if (command === "store_database_resolve") return refs as T;
    if (command === "store_database_rank_between") return "z" as T;
    if (command === "store_database_apply") {
      for (
        const op of args.ops as {
          type: string;
          view?: Record<string, unknown>;
          column?: DatabaseColumn;
          rowId?: string;
          columnId?: string;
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
        if (op.type === "setDoneColumn") doneColumn = op.columnId ?? null;
        if (op.type === "addRow") {
          const id = op.rowId ?? `row-${crypto.randomUUID()}`;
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
        if (op.type === "setCell") {
          rows = rows.map((row) =>
            row.id === op.rowId ? { ...row, cells: { ...row.cells, [op.columnId!]: op.value } } : row
          );
        }
      }
      return { revision: ++revision, rows: [], deletedRowIds: [], entry: null } as T;
    }
    throw new Error(`Specimen command not implemented: ${command}`);
  };
}
