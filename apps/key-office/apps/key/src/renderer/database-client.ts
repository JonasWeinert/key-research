// Host-backed user databases. Rows remain in the host; only nearby windows are kept here.
import { libraryAction } from "./actions-library";
import { RowProjection, rebaseIntent, rebaseToken, type RowIntent, type RowToken } from "./database-row-projection";
import type { RangeGroup } from "./database-range-model";
import { seam } from "./contributions/seams";
import type { ReviewViewer } from "../../../../../../plugins/org.key.review/ui/api";

export interface DatabaseRef { kind: string; id: string; anchor?: string | null }
export interface ResolvedDatabaseRef extends DatabaseRef { title: string; exists: boolean; detail?: string | null; anchorLabel?: string | null }
export interface DatabaseColumn { id: string; name: string; type: string; config: unknown; resultType?: "text" | "number" | "date" | "boolean" }
export interface DatabaseRollupField { id: string; name: string; type: string; of: "database" | "source" }
export interface DatabaseFormulaCheck { ok: boolean; resultType?: "text" | "number" | "date" | "boolean"; error?: { message: string; from: number; to: number }; fields: { id: string; name: string; type: string }[]; blocks?: import("./FormulaBuilder").Block | null }
export type DatabaseLayout = "table" | "board" | "list" | "gallery" | "calendar" | "timeline";
/** Column roles every database understands (F11): `done` is `doneColumn`. */
export type DatabaseRole = "done" | "due" | "assignee" | "status";
/** A task from the global index (B2): a row of a database with a done role. */
export interface DatabaseTask { databaseId: string; databaseTitle: string; databaseRevision: number; doneColumn?: string | null; rowId: string; title: string; done: boolean; due?: string; assignee?: string; assignees?: string[]; status?: string }
export interface DatabaseTasks { tasks: DatabaseTask[]; databases: import("./actions-library").LibraryRecord[] }
export interface DatabaseTaskFilter { includeDone?: boolean; assignee?: string; dueBy?: string; databaseId?: string; limit?: number }
/** A shared type (B3): fields databases adopt by mapping each to a column of its type. */
export interface DatabaseTypeField { key: string; name: string; type: string; config?: unknown }
export interface DatabaseSharedType { id: string; name: string; fields: DatabaseTypeField[]; revision: number }
export interface DatabaseTypeView { view: import("./actions-library").LibraryRecord; type: DatabaseSharedType; window: DatabaseWindow; databases: Record<string, string>; databaseTitles: Record<string, string> }
/** A template (B4): rows a database makes in another (or itself) for each new row. */
export interface DatabaseTemplate { id: string; name: string; database: string; relation?: string; rows: { cells: Record<string, unknown> }[]; revision: number }
export interface DatabaseSchema { columns: DatabaseColumn[]; titleColumn: string; doneColumn?: string | null; roles?: Partial<Record<DatabaseRole, string>>; /** The container this table is in (B1). */ container?: string | null; /** The shared type it adopts (B3). */ adopts?: { type: string; fields: Record<string, string> } | null; /** The template made for each new row (B4). */ addTemplate?: string | null; views: Record<string, unknown>[] }
export interface DatabaseRow { id: string; rank: string; subject: DatabaseRef | null; cells: Record<string, unknown>; revision: number; createdAt: number; updatedAt: number }
export interface DatabaseWindowRow extends DatabaseRow { parentId: string | null; depth: number; childCount: number; childDone: number; context: boolean }
export interface DatabasePageRow extends DatabaseRow { databaseId: string; body: string; parentId?: string | null }
export type DatabaseFilter = { kind: "all" | "any"; filters: DatabaseFilter[] } | { kind: "not"; filter: DatabaseFilter } | { kind: "condition"; column: string; op: string; value: unknown };
export interface DatabaseViewSpec { hiddenColumns?: string[]; filter?: DatabaseFilter | null; sorts?: { column: string; descending?: boolean }[]; group?: string | null; search?: string; nested?: boolean; collapsedRows?: string[]; utcOffsetMinutes?: number }
export interface DatabaseWindow { revision: number; rows: DatabaseWindowRow[]; groups: { key: string; value: unknown; count: number; offset: number }[]; total: number; resolvedRefs: ResolvedDatabaseRef[] }
interface DatabaseOpen { schema: DatabaseSchema; revision: number; rowCount: number }
export interface DatabaseRecord { id: string; kind: string; documentHash: string | null; title: string; properties: Record<string, unknown>; body: string; revision: number; updatedAt: number }
export type DatabaseOp =
  | { type: "setCell"; rowId: string; columnId: string; value: unknown }
  | { type: "addRow"; rowId?: string; rank: string; subject?: DatabaseRef | null; cells?: Record<string, unknown>; body?: string; parentId?: string | null }
  | { type: "setParent"; rowId: string; parentId: string | null; after?: string | null }
  | { type: "indent" | "outdent"; rowId: string }
  | { type: "deleteRow"; rowId: string } | { type: "moveRow"; rowId: string; rank: string }
  | { type: "setDoneColumn"; columnId: string | null }
  | { type: "setRole"; role: DatabaseRole; columnId: string | null }
  | { type: "setBody"; rowId: string; body: string }
  | { type: "addColumn"; column: DatabaseColumn; index?: number } | { type: "updateColumn"; column: DatabaseColumn }
  | { type: "deleteColumn"; columnId: string } | { type: "reorderColumns"; columnIds: string[] }
  | { type: "addView" | "updateView"; view: Record<string, unknown> } | { type: "deleteView"; viewId: string }
  | { type: "setCellLinks"; rowId: string; columnId: string; refs: DatabaseRef[] }
  /** Adds items to a relation cell after its links, each once (two-way partners mirror). */
  | { type: "addCellRefs"; rowId: string; columnId: string; refs: DatabaseRef[] }
  /** Adopts a shared type (B3), each field to a column of its type; `typeId` null stops. */
  | { type: "adoptType"; typeId: string | null; fields: Record<string, string> }
  /** Makes a template's rows for each new row (B4); `templateId` null stops. */
  | { type: "setAddTemplate"; templateId: string | null };
/** The reserved cell holding links attached to any column: `{columnId: refs}`. */
export const CELL_LINKS = "$links";
export function cellLinks(cells: Record<string, unknown>, columnId: string): DatabaseRef[] {
  const links = cells[CELL_LINKS] as Record<string, unknown> | undefined;
  const refs = links && typeof links === "object" ? links[columnId] : undefined;
  return Array.isArray(refs) ? refs.filter((ref): ref is DatabaseRef => !!ref && typeof ref === "object" && typeof (ref as DatabaseRef).id === "string" && typeof (ref as DatabaseRef).kind === "string") : [];
}
/** A library filter token, as the search field shows it and the store reads it. */
export interface DatabaseFilterToken { field: string; op: string; value: string; label: string; key?: string; negate?: boolean; scope?: string; any?: DatabaseFilterToken[]; valueType?: string }
export interface DatabaseAddChoice { id: string; label: string; kind: string; filters: DatabaseFilterToken[]; count: number }
export interface DatabaseAddChoices { kind: string; kindLabel: string; all: DatabaseAddChoice; subsets: DatabaseAddChoice[]; present: boolean }
export interface DatabaseAutoAddRule { id: string; databaseId: string; kind: string; filters: { field: string; op?: string | null; value: string; key?: string | null }[]; label: string; createdAt: number }
export interface DatabaseAddResult { matched: number; added: string[]; revision: number; entry?: DatabaseJournalEntry | null; rule?: DatabaseAutoAddRule | null }
export interface ItemFact { label: string; text?: string; refs?: DatabaseRef[] }
export interface ItemLinkEnd { kind: string; id: string; anchor?: string | null; title: string; detail?: string | null; anchorLabel?: string | null; exists: boolean }
export interface ItemViewLink { id: number; from: ItemLinkEnd; to: ItemLinkEnd; label?: string | null; context?: string | null; broken: boolean }
export interface ItemView { item: ResolvedDatabaseRef | null; facts: ItemFact[]; resolvedRefs: ResolvedDatabaseRef[]; outgoing: ItemViewLink[]; backlinks: ItemViewLink[] }
interface DatabaseJournalEntry { seq: number; kind: string; label: string; count: number; createdAt: number; ids: string[]; undone: boolean }
export interface DatabaseApply { revision: number; rows: DatabasePageRow[]; deletedRowIds: string[]; entry: DatabaseJournalEntry | null }
type DatabaseResidency = "shown" | "warm" | "putAway";

/** Every database call is one typed catalogue action (crates/key-actions/src/databases.rs);
 * the host controls ordering, filtering and grouping. Tests and the specimen pass a runner
 * over their in-memory host (database-specimen-actions.ts). */
export type DatabaseActionRun = typeof libraryAction;
export function databaseCommands(workspaceId: string, databaseAction: DatabaseActionRun = libraryAction) {
  return {
    create: (title: string) => databaseAction("database.create", { workspaceId, title }),
    formulaCheck: (databaseId: string, formula: string, columnId?: string) => databaseAction("database.formula.check", { workspaceId, databaseId, formula, ...(columnId ? { columnId } : {}) }),
    formulaPreview: (databaseId: string, formula: string, rowIds: string[] | undefined, limit: number) => databaseAction("database.formula.previewRows", { workspaceId, databaseId, formula, ...(rowIds?.length ? { rowIds } : {}), limit }),
    rollupFields: (databaseId: string, relation: string) => databaseAction("database.rollupFields", { workspaceId, databaseId, relation }),
    suggestions: (databaseId: string, search: string) => databaseAction("database.suggestions", { workspaceId, databaseId, search }),
    /** "Add all that match": what a relation cell can link to whose title matches `search`,
     *  decided by the host; with `apply` they join the cell as one undoable step. */
    linkMatching: (databaseId: string, rowId: string, columnId: string, search: string, apply = false) =>
      databaseAction("database.cell.linkMatching", { workspaceId, databaseId, rowId, columnId, search, ...(apply ? { apply } : {}) }),
    open: (databaseId: string) => databaseAction("database.open", { workspaceId, databaseId }),
    window: (databaseId: string, view: DatabaseViewSpec, offset: number, limit: number, priority: "foreground" | "visible" = "foreground", group?: string) =>
      databaseAction("database.window", { workspaceId, databaseId, view, offset, limit, ...(group !== undefined ? { group } : {}) }, { priority }),
    apply: (databaseId: string, baseRevision: number, ops: DatabaseOp[]) => databaseAction("database.apply", { workspaceId, databaseId, baseRevision, ops }),
    rowIds: (databaseId: string, view: DatabaseViewSpec, offset: number, limit: number) => databaseAction("database.rowIds", { workspaceId, databaseId, view, offset, limit }),
    rowPosition: (databaseId: string, rowId: string, view: DatabaseViewSpec) => databaseAction("database.rowPosition", { workspaceId, databaseId, rowId, view }),
    cellRefs: (databaseId: string, rowId: string, columnId: string, offset: number, limit: number) => databaseAction("database.cellRefs", { workspaceId, databaseId, rowId, columnId, offset, limit }),
    /** One row, as the person the window acts as sees it when the database is a review's
     *  (`org.key.review.viewer`): blind person cells show them their own entries. */
    row: async (databaseId: string, rowId: string) => {
      const viewer = await rowViewer(workspaceId, databaseId);
      return databaseAction("database.row", { workspaceId, databaseId, rowId, ...(viewer ? { viewer } : {}) });
    },
    resolve: (refs: DatabaseRef[]) => databaseAction("database.resolve", { workspaceId, refs }),
    rankBetween: (left: string | null, right: string | null) => databaseAction("database.rankBetween", { workspaceId, left, right }),
    operators: (types: string[]) => databaseAction("database.operators", { workspaceId, types }),
    residency: (databaseId: string, state: DatabaseResidency) => databaseAction("scheduler.residency.set", { workspaceId, databaseId, state }),
    delete: (databaseId: string) => databaseAction("database.delete", { workspaceId, databaseId }),
    addChoices: (databaseId: string, item: DatabaseRef) => databaseAction("database.addChoices", { workspaceId, databaseId, item: plainRef(item) }),
    addMatching: (databaseId: string, kind: string, filters: DatabaseFilterToken[], keepAdding?: string) =>
      databaseAction("database.addMatching", { workspaceId, databaseId, kind, ...(filters.length ? { filters } : {}), ...(keepAdding ? { keepAdding } : {}) }),
    autoAddRules: (databaseId: string) => databaseAction("database.autoAddRules", { workspaceId, databaseId }),
    removeAutoAdd: (databaseId: string, ruleId: string) => databaseAction("database.removeAutoAdd", { workspaceId, databaseId, ruleId }),
    itemView: (item: DatabaseRef) => databaseAction("library.item.view", { workspaceId, item: plainRef(item) }),
    /** Containers (B1): table databases kept together, in order. */
    container: (id: string) => databaseAction("database.container.get", { workspaceId, id }),
    saveContainer: (title: string, databases: string[], id?: string, expectedRevision?: number) =>
      databaseAction("database.container.save", { workspaceId, title, databases, ...(id ? { id } : {}), ...(expectedRevision !== undefined ? { expectedRevision } : {}) }),
    addTable: (id: string, title: string) => databaseAction("database.container.addTable", { workspaceId, id, title }),
    /** Tasks across the workspace's databases (B2). */
    tasks: (filter: DatabaseTaskFilter = {}) => databaseAction("database.tasks.list", { workspaceId, ...filter }),
    /** Shared types and views of one across databases (B3). */
    types: () => databaseAction("database.type.list", { workspaceId }),
    saveType: (type: { id?: string; name: string; fields: DatabaseTypeField[] }, expectedRevision?: number) =>
      databaseAction("database.type.save", { workspaceId, type, ...(expectedRevision !== undefined ? { expectedRevision } : {}) }),
    deleteType: (id: string) => databaseAction("database.type.delete", { workspaceId, id }),
    /** Templates each new row of a database can make (B4). */
    templates: () => databaseAction("database.template.list", { workspaceId }),
    saveTemplate: (template: Omit<DatabaseTemplate, "id" | "revision"> & { id?: string }, expectedRevision?: number) =>
      databaseAction("database.template.save", { workspaceId, template, ...(expectedRevision !== undefined ? { expectedRevision } : {}) }),
    deleteTemplate: (id: string) => databaseAction("database.template.delete", { workspaceId, id }),
    /** The workspace's records (table databases among them), for pickers. */
    records: () => databaseAction("library.record.list", { workspaceId, limit: 1000 }),
    typeView: (id: string, offset: number, limit: number) => databaseAction("database.typeView.window", { workspaceId, id, offset, limit }),
    saveTypeView: (title: string, typeId: string, id?: string, expectedRevision?: number) =>
      databaseAction("database.typeView.save", { workspaceId, title, typeId, ...(id ? { id } : {}), ...(expectedRevision !== undefined ? { expectedRevision } : {}) }),
    typeViewSetCell: (rowId: string, field: string, value: unknown) => databaseAction("database.typeView.setCell", { workspaceId, rowId, field, value }),
  };
}
async function rowViewer(workspaceId: string, databaseId: string): Promise<string | undefined> {
  try {
    return await seam<ReviewViewer>("org.key.review.viewer")?.viewerFor(workspaceId, databaseId);
  } catch {
    return undefined;
  }
}
/** Only kind, id and anchor: the catalogue refuses resolved fields. */
export function plainRef(ref: DatabaseRef): DatabaseRef {
  return { kind: ref.kind, id: ref.id, ...(ref.anchor ? { anchor: ref.anchor } : {}) };
}
/** The catalogue's type mirror (actions-library.ts) names these. */
export interface DatabaseTypes {
  DatabaseRecord: DatabaseRecord; DatabaseOpen: DatabaseOpen; DatabaseViewSpec: DatabaseViewSpec; DatabaseWindow: DatabaseWindow;
  DatabasePageRow: DatabasePageRow; DatabaseRef: DatabaseRef; ResolvedDatabaseRef: ResolvedDatabaseRef; DatabaseFormulaCheck: DatabaseFormulaCheck;
  DatabaseRollupField: DatabaseRollupField; DatabaseOp: DatabaseOp; DatabaseApply: DatabaseApply; DatabaseResidency: DatabaseResidency;
  DatabaseAddChoices: DatabaseAddChoices; DatabaseFilterToken: DatabaseFilterToken; DatabaseAddResult: DatabaseAddResult; DatabaseAutoAddRule: DatabaseAutoAddRule; ItemView: ItemView;
  DatabaseTaskFilter: DatabaseTaskFilter; DatabaseTasks: DatabaseTasks;
  DatabaseSharedType: DatabaseSharedType; DatabaseTypeView: DatabaseTypeView; DatabaseTemplate: DatabaseTemplate;
}

/** Apply schema operations only; row ordering and membership remain host-owned. */
export function applySchemaOps(base: DatabaseSchema, ops: DatabaseOp[]): DatabaseSchema {
  let columns = base.columns, views = base.views, doneColumn = base.doneColumn;
  for (const op of ops) {
    if (op.type === "addColumn") { columns = [...columns]; columns.splice(Math.min(op.index ?? columns.length, columns.length), 0, op.column); if (!doneColumn && op.column.type === "checkbox") doneColumn = op.column.id; }
    else if (op.type === "updateColumn") { columns = columns.map(column => column.id === op.column.id ? op.column : column); if (doneColumn === op.column.id && op.column.type !== "checkbox") doneColumn = null; }
    else if (op.type === "deleteColumn") { columns = columns.filter(column => column.id !== op.columnId); if (doneColumn === op.columnId) doneColumn = null; }
    else if (op.type === "reorderColumns") { const byId = new Map(columns.map(column => [column.id, column])); columns = op.columnIds.flatMap(id => byId.has(id) ? [byId.get(id)!] : []); }
    else if (op.type === "setDoneColumn" || (op.type === "setRole" && op.role === "done")) doneColumn = op.columnId;
    else if (op.type === "addView") views = [...views, op.view];
    else if (op.type === "updateView") views = views.map(view => view.id === op.view.id ? op.view : view);
    else if (op.type === "deleteView") views = views.filter(view => view.id !== op.viewId);
  }
  return columns === base.columns && views === base.views && doneColumn === base.doneColumn ? base : { ...base, columns, views, doneColumn };
}

type Commands = ReturnType<typeof databaseCommands>;
type OnEvent = (event: string, callback: (value: unknown) => void) => () => void;
type Pending = {
  ops?: DatabaseOp[];
  prepare?: () => Promise<DatabaseOp[]>;
  barrier?: () => Promise<void>;
  outcome?: "success" | "failure";
  intent?: RowIntent;
  viewKey?: string;
  resolve: (result: DatabaseApply) => void;
  reject: (error: unknown) => void;
};
const WINDOW = 200;
/** While the person scrolls, library-wide changes (indexing, lookups) wait until the rows
 *  have been still this long, then refresh once: a refresh redraws every visible row. */
export const SCROLL_QUIET_MS = 400;

/** A single view's bounded windows and serialized optimistic edits. */
export class DatabaseClient {
  private opened?: DatabaseOpen;
  private view: DatabaseViewSpec = {};
  private viewKey = JSON.stringify(this.view);
  private desired = new Set<number>();
  private windows = new Map<number, DatabaseWindow>();
  private inFlight = new Map<number, number>();
  private requestId = 0;
  private epoch = 0;
  private disposed = false;
  private suspended = false;
  private pending: Pending[] = [];
  private applying = false;
  private refreshAfterApply = false;
  private deferredDatabaseRevision = 0;
  private staleWindows = new Set<number>();
  private cacheRevision?: number;
  private discardStaleOnRefresh = false;
  private viewports: { offset: number; count: number }[] = [];
  private projected?: RowProjection;
  private projectedSchema?: DatabaseSchema;
  private projectedGroups?: RangeGroup[];
  private cellOverlay?: Map<string, Map<string, unknown>>;
  private watched = new Set<{ token?: RowToken; viewKey: string }>();
  private settledWaiters: (() => void)[] = [];
  private listeners = new Set<() => void>();
  private offs: (() => void)[];
  private priority: "foreground" | "visible" = "foreground";
  private windowTotal?: number;
  private windowGroups: RangeGroup[] = [];
  error: unknown = null;

  private viewportMovedAt = -Infinity;
  private viewportMoves = 0;
  private libraryRefreshTimer?: ReturnType<typeof setTimeout>;

  constructor(private commands: Commands, private workspaceId: string, readonly databaseId: string, on: OnEvent, private now: () => number = () => performance.now()) {
    this.offs = [on("library-changed", () => this.libraryRefresh()), on("library-sources-changed", value => {
      if ((value as { workspaceId?: string } | null)?.workspaceId === this.workspaceId) this.libraryRefresh();
    }), on("database-changed", value => {
      const event = value as { workspaceId?: string; databaseId?: string; revision?: number } | null;
      if (event?.workspaceId !== this.workspaceId || event.databaseId !== this.databaseId) return;
      if (this.applying) {
        if (typeof event.revision === "number") this.deferredDatabaseRevision = Math.max(this.deferredDatabaseRevision, event.revision);
        else this.refreshAfterApply = true;
        return;
      }
      if (this.opened && typeof event.revision === "number") {
        if (event.revision <= this.opened.revision) return;
        this.opened.revision = event.revision;
      }
      this.eventRefresh();
    })];
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private notify() { for (const listener of this.listeners) listener(); }
  async open() {
    if (this.suspended && this.opened) return this.opened;
    const opened = await this.commands.open(this.databaseId);
    if (this.disposed || this.suspended) return opened;
    if (this.applying && this.opened && opened.revision > this.opened.revision) { this.deferredDatabaseRevision = Math.max(this.deferredDatabaseRevision, opened.revision); return this.opened; }
    if (!this.opened || opened.revision >= this.opened.revision) { this.opened = opened; this.projectedSchema = undefined; }
    this.changedProjection();
    this.updateDesired();
    this.notify();
    this.fetchDesired();
    return this.opened;
  }
  get schema() {
    if (!this.opened) return undefined;
    if (!this.projectedSchema) this.projectedSchema = applySchemaOps(this.opened.schema, this.pending.flatMap(item => item.ops ?? []));
    return this.projectedSchema;
  }
  get revision() { return this.opened?.revision; }
  get isSuspended() { return this.suspended; }
  get rowVersion() { return this.cacheRevision; }
  get rowCount() { return this.opened ? this.projection().length : undefined; }
  get databaseRowCount() { return this.opened?.rowCount; }
  get groups() {
    if (!this.projectedGroups) {
      const projection = this.projection();
      let offset = 0;
      this.projectedGroups = this.windowGroups.flatMap(group => {
        const count = projection.countBaseRange(group.offset, group.offset + group.count);
        if (!count) return [];
        const value = { ...group, offset, count }; offset += count; return [value];
      });
    }
    return this.projectedGroups;
  }
  get cachedWindowCount() { return this.windows.size; }
  /** Group references are supplied alongside each window and follow the bounded cache. */
  get groupRefs(): ResolvedDatabaseRef[] { return this.windows.values().next().value?.resolvedRefs ?? []; }
  /** Row positions and groups are always those supplied by the host. */
  getWindow(offset: number): DatabaseWindow | undefined {
    const window = this.windows.get(Math.floor(offset / WINDOW) * WINDOW);
    if (!window) return undefined;
    if (!this.pending.length) return window;
    return { ...window, rows: window.rows.map(row => row ? this.withPendingCells(row) : row) };
  }
  private projection(): RowProjection {
    if (!this.projected) this.projected = new RowProjection(this.windowTotal ?? this.opened?.rowCount ?? 0, this.pending.flatMap(item => item.intent && item.viewKey === this.viewKey ? [item.intent] : []));
    return this.projected;
  }
  private changedProjection() { this.projected = undefined; this.projectedSchema = undefined; this.projectedGroups = undefined; this.cellOverlay = undefined; }
  /** A row in the displayed order, including pending structural edits. */
  rowAt(index: number): { row: DatabaseRow; refs: ResolvedDatabaseRef[] } | undefined {
    const projection = this.projection();
    const token = projection.tokenAt(index);
    if (!token) return undefined;
    if ("added" in token) {
      const row = projection.row(token);
      return row ? { row: this.withPendingCells(row), refs: [] } : undefined;
    }
    const window = this.windows.get(Math.floor(token.base / WINDOW) * WINDOW);
    const row = window?.rows[token.base % WINDOW];
    if (row && window) return { row: this.withPendingCells(row), refs: window.resolvedRefs };
    const fallback = this.pending.flatMap(item => item.viewKey === this.viewKey && item.intent?.kind === "move" && "base" in item.intent.row && item.intent.row.base === token.base && item.intent.fallback ? [item.intent.fallback] : []).at(-1);
    return fallback ? { row: this.withPendingCells(fallback.row), refs: fallback.refs } : undefined;
  }
  private withPendingCells<T extends DatabaseRow>(row: T): T {
    if (!this.cellOverlay) {
      this.cellOverlay = new Map();
      for (const item of this.pending) for (const op of item.ops ?? []) if (op.type === "setCell") {
        let cells = this.cellOverlay.get(op.rowId);
        if (!cells) { cells = new Map(); this.cellOverlay.set(op.rowId, cells); }
        cells.set(op.columnId, op.value);
      } else if (op.type === "setCellLinks") {
        let cells = this.cellOverlay.get(op.rowId);
        if (!cells) { cells = new Map(); this.cellOverlay.set(op.rowId, cells); }
        const links = { ...((cells.get(CELL_LINKS) as Record<string, unknown> | undefined) ?? {}), [op.columnId]: op.refs };
        cells.set(CELL_LINKS, links);
      }
    }
    const edits = this.cellOverlay.get(row.id);
    if (!edits) return row;
    const pending = Object.fromEntries(edits);
    // Pending links merge into the row's own links map.
    if (pending[CELL_LINKS]) pending[CELL_LINKS] = { ...((row.cells[CELL_LINKS] as Record<string, unknown> | undefined) ?? {}), ...(pending[CELL_LINKS] as Record<string, unknown>) };
    return { ...row, cells: { ...row.cells, ...pending } };
  }
  private invalidateWatches() { for (const ref of this.watched) ref.token = undefined; }
  /** A library-wide change: at once while the rows are still, else once scrolling pauses
   *  (several changes during one scroll make one refresh). */
  private libraryRefresh() {
    if (this.disposed) return;
    // Scrolling is a run of moves; one move (a jump, the first page) is not.
    const waited = this.now() - this.viewportMovedAt;
    if (waited >= SCROLL_QUIET_MS || this.viewportMoves < 2) { this.eventRefresh(); return; }
    if (this.libraryRefreshTimer !== undefined) return;
    this.libraryRefreshTimer = setTimeout(() => { this.libraryRefreshTimer = undefined; this.libraryRefresh(); }, SCROLL_QUIET_MS - waited);
  }
  private eventRefresh() {
    if (this.suspended) return;
    if (this.applying) { this.refreshAfterApply = true; this.epoch++; this.inFlight.clear(); }
    else { this.invalidateWatches(); this.discardStaleOnRefresh = true; this.refresh(); }
  }
  private updateDesired() {
    const projection = this.projection();
    this.desired = new Set<number>();
    for (const { offset, count } of this.viewports) {
      if (!count) continue;
      const first = Math.max(0, offset - WINDOW);
      const last = offset + count + WINDOW - 1;
      for (let index = first; index <= last && index < projection.length; index++) {
        const token = projection.tokenAt(index);
        if (token && "base" in token) this.desired.add(Math.floor(token.base / WINDOW) * WINDOW);
      }
    }
    if (!this.desired.size && this.viewports.some(range => range.count)) this.desired.add(0);
    const extras = [...this.windows.keys()].filter(page => !this.desired.has(page));
    const keep = this.pending.some(item => item.intent && item.viewKey === this.viewKey) ? 3 : 0;
    for (const page of extras.slice(0, Math.max(0, extras.length - keep))) { this.windows.delete(page); this.staleWindows.delete(page); }
    for (const page of this.inFlight.keys()) if (!this.desired.has(page)) this.inFlight.delete(page);
  }
  setPriority(priority: "foreground" | "visible") { this.priority = priority; }
  /** Hidden panes release their windows and do not reload them on background events. */
  setSuspended(suspended: boolean) {
    if (this.disposed || this.suspended === suspended) return;
    this.suspended = suspended;
    if (suspended) {
      this.invalidateWatches();
      this.invalidate();
      this.notify();
    } else {
      this.refresh();
    }
  }
  /** Requests the visible range and one page of margin on either side. */
  setViewport(view: DatabaseViewSpec, offset: number, count: number, priority: "foreground" | "visible" = "foreground") {
    this.setViewportRanges(view, [{ offset, count }], priority);
  }
  /** Request separate visible spans without fetching hidden rows between groups. */
  setViewportRanges(view: DatabaseViewSpec, ranges: { offset: number; count: number }[], priority: "foreground" | "visible" = "foreground") {
    if (ranges.some(({ offset, count }) => !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(count) || count < 0)) throw new Error("Invalid database range");
    this.priority = priority;
    const key = JSON.stringify(view);
    const changedView = key !== this.viewKey;
    if (changedView) {
      this.view = structuredClone(view);
      this.viewKey = key;
      this.invalidate();
    }
    const resident = this.windows.size;
    if (!changedView && (ranges.length !== this.viewports.length || ranges.some((range, i) => range.offset !== this.viewports[i].offset))) {
      const at = this.now();
      this.viewportMoves = at - this.viewportMovedAt < SCROLL_QUIET_MS ? this.viewportMoves + 1 : 1;
      this.viewportMovedAt = at;
    }
    this.viewports = ranges.map(range => ({ ...range }));
    this.updateDesired();
    this.fetchDesired();
    // Scrolling moves the viewport every frame: views redraw only when what they show changed
    // (another view, or windows let go); arriving windows notify on their own.
    if (changedView || this.windows.size !== resident) this.notify();
  }
  private invalidate() { this.epoch++; this.windows.clear(); this.cacheRevision = undefined; this.discardStaleOnRefresh = false; this.staleWindows.clear(); this.inFlight.clear(); this.windowTotal = undefined; this.windowGroups = []; this.changedProjection(); }
  refresh() {
    if (this.disposed || this.suspended) return;
    this.epoch++;
    this.inFlight.clear();
    this.staleWindows = new Set(this.windows.keys());
    // Keep the visible rows until their replacement arrives.
    const epoch = this.epoch;
    void this.open().then(() => this.fetchDesired()).catch(error => {
      if (!this.disposed && !this.suspended && this.epoch === epoch) { this.error = error; this.notify(); }
    });
    this.notify();
  }
  private fetchDesired() {
    if (!this.opened || this.disposed || this.suspended || (this.applying && this.refreshAfterApply)) return;
    for (const offset of this.desired) {
      if ((this.windows.has(offset) && !this.staleWindows.has(offset)) || this.inFlight.has(offset)) continue;
      const epoch = this.epoch;
      const request = ++this.requestId;
      this.inFlight.set(offset, request);
      void this.commands.window(this.databaseId, this.view, offset, WINDOW, this.priority).then(window => {
        if (this.disposed || epoch !== this.epoch || this.inFlight.get(offset) !== request) return;
        this.inFlight.delete(offset);
        if (window.revision < this.opened!.revision) { this.fetchDesired(); return; }
        if (window.revision > this.opened!.revision && this.applying) { this.staleWindows.add(offset); return; }
        if (window.revision > this.opened!.revision) {
          this.opened!.revision = window.revision;
          this.invalidate();
        }
        if (this.discardStaleOnRefresh || (this.cacheRevision !== undefined && this.cacheRevision !== window.revision)) { this.windows.clear(); this.staleWindows.clear(); }
        this.discardStaleOnRefresh = false;
        this.cacheRevision = window.revision;
        if (this.desired.has(offset)) { this.windows.set(offset, window); this.staleWindows.delete(offset); }
        this.windowTotal = window.total;
        this.windowGroups = window.groups;
        this.changedProjection();
        this.error = null;
        this.notify();
        this.fetchDesired();
      }).catch(error => {
        if (epoch !== this.epoch || this.disposed || this.inFlight.get(offset) !== request) return;
        this.inFlight.delete(offset);
        this.error = error;
        this.notify();
      });
    }
  }
  apply(ops: DatabaseOp[]): Promise<DatabaseApply> {
    if (!this.opened || this.disposed) return Promise.reject(new Error("Database is not open"));
    return new Promise((resolve, reject) => {
      this.pending.push({ ops: structuredClone(ops), resolve, reject });
      this.changedProjection();
      this.notify();
      void this.drain();
    });
  }
  /** Stage a user action before rank or other host reads, then serialize its write. */
  stageRow(intent: RowIntent, prepare: () => Promise<DatabaseOp[]>): Promise<DatabaseApply> {
    if (!this.opened || this.disposed) return Promise.reject(new Error("Database is not open"));
    return new Promise((resolve, reject) => {
      this.pending.push({ intent, viewKey: this.viewKey, prepare, resolve, reject });
      this.changedProjection();
      this.updateDesired();
      this.fetchDesired();
      this.notify();
      void this.drain();
    });
  }
  /** Align a provisional insertion once the host has located its manual-order anchor. */
  alignStagedInsertion(id: string, baseIndex: number): number | undefined {
    const item = this.pending.find(entry => entry.intent?.kind === "insert" && entry.intent.row.id === id && entry.viewKey === this.viewKey);
    if (!item?.intent || item.intent.kind !== "insert") return undefined;
    const base = new RowProjection(this.windowTotal ?? this.opened?.rowCount ?? 0);
    item.intent = { ...item.intent, before: base.tokenAt(baseIndex) ?? null };
    this.changedProjection();
    this.updateDesired();
    this.fetchDesired();
    this.notify();
    return this.projection().indexOf({ added: id });
  }
  tokenAt(index: number) { return this.projection().tokenAt(index); }
  watchToken(index: number) {
    const ref = { token: this.tokenAt(index), viewKey: this.viewKey };
    this.watched.add(ref);
    return ref;
  }
  unwatchToken(ref: { token?: RowToken; viewKey: string }) { this.watched.delete(ref); }
  indexOfToken(token: RowToken) { return this.projection().indexOf(token); }
  get hasPending() { return this.pending.length > 0; }
  whenSettled(): Promise<void> { return this.hasPending ? new Promise(resolve => this.settledWaiters.push(resolve)) : Promise.resolve(); }
  /** Place a journal action after the writes already requested by the user. */
  afterPending(action: () => Promise<void>): Promise<void> {
    if (this.disposed) return Promise.reject(new Error("Database client disposed"));
    const previous = this.pending.at(-1);
    if (!previous) return action();
    return new Promise((resolve, reject) => {
      this.pending.push({
        barrier: async () => { if (previous.outcome !== "success") throw new Error("The preceding change failed"); await action(); },
        resolve: () => resolve(), reject,
      });
      void this.drain();
    });
  }
  private async drain() {
    if (this.applying || this.disposed) return;
    this.applying = true;
    while (this.pending.length && !this.disposed) {
      const item = this.pending[0];
      try {
        if (item.barrier) {
          await item.barrier();
          item.outcome = "success";
          this.pending.shift();
          item.resolve({ revision: this.opened!.revision, rows: [], deletedRowIds: [], entry: null });
          continue;
        }
        const ops = item.ops ?? await item.prepare!();
        item.ops = ops;
        this.changedProjection();
        this.notify();
        const result = await this.commands.apply(this.databaseId, this.opened!.revision, ops);
        if (item.intent && item.viewKey === this.viewKey) this.adopt(item.intent, result);
        this.opened!.schema = applySchemaOps(this.opened!.schema, ops);
        this.adoptCells(ops, result);
        this.opened!.revision = Math.max(this.opened!.revision, result.revision);
        item.outcome = "success";
        this.pending.shift();
        this.changedProjection();
        this.updateDesired();
        item.resolve(result);
      } catch (error) {
        item.outcome = "failure";
        this.pending.shift();
        this.changedProjection();
        this.updateDesired();
        item.reject(error);
      }
      this.notify();
      if (!this.refreshAfterApply || this.pending.length === 0) this.refresh();
    }
    this.applying = false;
    for (const resolve of this.settledWaiters.splice(0)) resolve();
    const changedElsewhere = this.refreshAfterApply || this.deferredDatabaseRevision > (this.opened?.revision ?? 0);
    this.refreshAfterApply = false;
    this.deferredDatabaseRevision = 0;
    if (changedElsewhere) { this.invalidateWatches(); this.discardStaleOnRefresh = true; this.refresh(); }
  }
  private viewDependsOn(columnId: string): boolean {
    const depends = (filter: DatabaseFilter | null | undefined): boolean => {
      if (!filter) return false;
      if (filter.kind === "condition") return filter.column === columnId;
      if (filter.kind === "not") return depends(filter.filter);
      return filter.filters.some(depends);
    };
    return !!this.view.search?.trim() || this.view.group === columnId || !!this.view.sorts?.some(sort => sort.column === columnId) || depends(this.view.filter);
  }
  private adoptCells(ops: DatabaseOp[], result: DatabaseApply) {
    const edits = ops.filter((op): op is Extract<DatabaseOp, { type: "setCell" }> => op.type === "setCell");
    if (!edits.length) return;
    const orderUnchanged = edits.every(edit => !this.viewDependsOn(edit.columnId));
    if (orderUnchanged) this.cacheRevision = result.revision;
    for (const window of this.windows.values()) {
      if (orderUnchanged) window.revision = result.revision;
      window.rows = window.rows.map(row => {
        if (!row) return row;
        const changes = edits.filter(edit => edit.rowId === row.id);
        if (!changes.length) return row;
        const saved = result.rows.find(item => item.id === row.id);
        const cells = { ...row.cells };
        for (const edit of changes) cells[edit.columnId] = saved && Object.prototype.hasOwnProperty.call(saved.cells, edit.columnId) ? saved.cells[edit.columnId] : edit.value;
        return { ...row, cells, revision: saved?.revision ?? row.revision };
      });
    }
  }
  /** Make an acknowledged structural action the new base without dropping visible rows. */
  private adopt(intent: RowIntent, result: DatabaseApply) {
    const baseCount = this.windowTotal ?? this.opened?.rowCount ?? 0;
    const acknowledged = new RowProjection(baseCount, [intent]);
    const next = new Map<number, DatabaseWindow>();
    const referenceKeys = new Map<number, Set<string>>();
    const referenceSources = new Map<number, Set<number>>();
    const place = (index: number, row: DatabaseRow, refs: ResolvedDatabaseRef[], source?: number) => {
      const page = Math.floor(index / WINDOW) * WINDOW;
      let window = next.get(page);
      if (!window) { window = { revision: result.revision, rows: [], total: acknowledged.length, groups: [], resolvedRefs: [] }; next.set(page, window); }
      window.rows[index - page] = { parentId: null, depth: 0, childCount: 0, childDone: 0, context: false, ...row };
      let sources = referenceSources.get(page);
      if (!sources) { sources = new Set(); referenceSources.set(page, sources); }
      if (source !== undefined && sources.has(source)) return;
      if (source !== undefined) sources.add(source);
      let keys = referenceKeys.get(page);
      if (!keys) { keys = new Set(); referenceKeys.set(page, keys); }
      for (const ref of refs) { const key = JSON.stringify([ref.kind, ref.id, ref.anchor]); if (!keys.has(key)) { keys.add(key); window.resolvedRefs.push(ref); } }
    };
    for (const [offset, window] of this.windows) window.rows.forEach((row, index) => {
      if (!row) return;
      const position = acknowledged.indexOf({ base: offset + index });
      if (position !== undefined) place(position, row, window.resolvedRefs, offset);
    });
    if (intent.kind === "move" && intent.fallback) {
      const position = acknowledged.indexOf(intent.row);
      if (position !== undefined && !next.get(Math.floor(position / WINDOW) * WINDOW)?.rows[position % WINDOW]) place(position, intent.fallback.row, intent.fallback.refs);
    }
    if (intent.kind === "insert") {
      const position = acknowledged.indexOf({ added: intent.row.id });
      const row = result.rows.find(item => item.id === intent.row.id) ?? intent.row;
      if (position !== undefined) place(position, row, []);
    }
    this.windows = next;
    this.cacheRevision = result.revision;
    this.staleWindows = new Set(next.keys());
    this.windowTotal = acknowledged.length;
    if (this.opened) this.opened.rowCount += intent.kind === "insert" ? 1 : intent.kind === "delete" ? -intent.rows.length : 0;
    if (this.windowGroups.length) {
      let offset = 0;
      this.windowGroups = this.windowGroups.flatMap(group => {
        const count = acknowledged.countBaseRange(group.offset, group.offset + group.count);
        if (!count) return [];
        const value = { ...group, offset, count }; offset += count; return [value];
      });
    }
    for (const ref of this.watched) if (ref.viewKey === this.viewKey && ref.token) ref.token = rebaseToken(ref.token, acknowledged);
    for (const pending of this.pending.slice(1)) if (pending.intent && pending.viewKey === this.viewKey) pending.intent = rebaseIntent(pending.intent, acknowledged);
  }
  dispose() {
    this.disposed = true;
    if (this.libraryRefreshTimer !== undefined) clearTimeout(this.libraryRefreshTimer);
    this.invalidate();
    this.offs.forEach(off => off());
    for (const resolve of this.settledWaiters.splice(0)) resolve();
    this.watched.clear();
    for (const item of this.pending.splice(0)) item.reject(new Error("Database client disposed"));
    this.listeners.clear();
  }
}
