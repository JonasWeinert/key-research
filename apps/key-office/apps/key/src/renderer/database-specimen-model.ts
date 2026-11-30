import type {
  DatabaseColumn,
  DatabaseFilter,
  DatabaseRow,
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
    date: `2026-12-${String(index % 28 + 1).padStart(2, "0")}`,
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
  let rows = structuredClone(specimenRows);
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
  ];
  const filtered = (view: DatabaseViewSpec) => {
    const condition = view.filter as Extract<DatabaseFilter, { kind: "condition" }> | null | undefined;
    let result = rows.filter((row) =>
      (!condition || condition.kind !== "condition" || row.cells[condition.column] === condition.value) &&
      (!view.search || String(row.cells.title).toLowerCase().includes(view.search.toLowerCase()))
    );
    if (view.group === "status") {
      result = [...result].sort((a, b) =>
        options.findIndex((option) => option.id === a.cells.status) -
        options.findIndex((option) => option.id === b.cells.status)
      );
    }
    return result;
  };
  return async <T>(command: string, args: Record<string, unknown> = {}) => {
    if (command === "store_formula_catalog") return { fields: [], properties: [], functions: [], templates: [], blocks: [], operators: [] } as T;
    if (command === "ai_status") return { configured: false } as T;
    if (command === "store_database_formula_check") {
      const fields = columns.map(({ id, name, type }) => ({ id, name, type }));
      return (args.formula === "{Title}" ? { ok: true, resultType: "text", fields } : { ok: false, error: { message: "The specimen only checks {Title}.", from: 0, to: String(args.formula ?? "").length }, fields }) as T;
    }
    if (command === "store_database_open") {
      return { revision, rowCount: rows.length, schema: { titleColumn: "title", columns, views } } as T;
    }
    if (command === "store_database_operators") {
      return Object.fromEntries(columns.map((column) => [column.type, ["is", "isNot", "isEmpty", "isNotEmpty"]])) as T;
    }
    if (command === "store_database_window") {
      const view = args.view as DatabaseViewSpec;
      const visible = filtered(view);
      let offset = 0;
      const groups = view.group === "status"
        ? options.flatMap((option) => {
          const count = visible.filter((row) => row.cells.status === option.id).length;
          if (!count) return [];
          const group = { key: option.id, value: { id: option.id, name: option.name }, count, offset };
          offset += count;
          return [group];
        })
        : [];
      return {
        revision,
        total: visible.length,
        groups,
        rows: visible.slice(Number(args.offset), Number(args.offset) + Number(args.limit)).map(row => ({ ...row, parentId: null, depth: 0, childCount: 0, context: false })),
        resolvedRefs: refs,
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
        }[]
      ) {
        if (op.type === "updateView" && op.view) views = views.map((view) => view.id === op.view!.id ? op.view! : view);
        if (op.type === "addColumn" && op.column) columns = [...columns, op.column];
        if (op.type === "updateColumn" && op.column) {
          columns = columns.map((column) => column.id === op.column!.id ? op.column! : column);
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
