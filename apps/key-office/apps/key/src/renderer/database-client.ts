// Host-backed user databases. Rows remain in the host; only nearby windows are kept here.
import type { Invoke } from "./library-api";
import type { RangeGroup } from "./database-range-model";

export interface DatabaseRef { kind: string; id: string; anchor?: string | null }
export interface ResolvedDatabaseRef extends DatabaseRef { title: string; exists: boolean; detail?: string | null; anchorLabel?: string | null }
export interface DatabaseColumn { id: string; name: string; type: string; config: unknown }
export interface DatabaseSchema { columns: DatabaseColumn[]; titleColumn: string; views: Record<string, unknown>[] }
export interface DatabaseRow { id: string; rank: string; subject: DatabaseRef | null; cells: Record<string, unknown>; revision: number; createdAt: number; updatedAt: number }
export interface DatabasePageRow extends DatabaseRow { databaseId: string; body: string }
export type DatabaseFilter = { kind: "all" | "any"; filters: DatabaseFilter[] } | { kind: "not"; filter: DatabaseFilter } | { kind: "condition"; column: string; op: string; value: unknown };
export interface DatabaseViewSpec { filter?: DatabaseFilter | null; sorts?: { column: string; descending?: boolean }[]; group?: string | null; search?: string }
export interface DatabaseWindow { revision: number; rows: DatabaseRow[]; groups: { value: unknown; count: number; offset: number }[]; total: number; resolvedRefs: ResolvedDatabaseRef[] }
export interface DatabaseOpen { schema: DatabaseSchema; revision: number; rowCount: number }
export interface DatabaseRecord { id: string; kind: string; documentHash: string | null; title: string; properties: Record<string, unknown>; body: string; revision: number; updatedAt: number }
export type DatabaseOp =
  | { type: "setCell"; rowId: string; columnId: string; value: unknown }
  | { type: "addRow"; rowId?: string; rank: string; subject?: DatabaseRef | null; cells?: Record<string, unknown>; body?: string }
  | { type: "deleteRow"; rowId: string } | { type: "moveRow"; rowId: string; rank: string }
  | { type: "setBody"; rowId: string; body: string }
  | { type: "addColumn"; column: DatabaseColumn; index?: number } | { type: "updateColumn"; column: DatabaseColumn }
  | { type: "deleteColumn"; columnId: string } | { type: "reorderColumns"; columnIds: string[] }
  | { type: "addView" | "updateView"; view: Record<string, unknown> } | { type: "deleteView"; viewId: string };
export interface DatabaseJournalEntry { seq: number; kind: string; label: string; count: number; createdAt: number; ids: string[]; undone: boolean }
export interface DatabaseApply { revision: number; rows: DatabasePageRow[]; deletedRowIds: string[]; entry: DatabaseJournalEntry | null }
export type DatabaseResidency = "shown" | "warm" | "putAway";

/** Typed command surface. The host controls ordering, filtering and grouping. */
export function databaseCommands(invoke: Invoke, workspaceId: string) {
  return {
    create: (title: string) => invoke<DatabaseRecord>("store_database_create", { title }, workspaceId),
    open: (databaseId: string) => invoke<DatabaseOpen>("store_database_open", { databaseId }, workspaceId),
    window: (databaseId: string, view: DatabaseViewSpec, offset: number, limit: number, priority: "foreground" | "visible" = "foreground") =>
      invoke<DatabaseWindow>("store_database_window", { databaseId, view, offset, limit, $priority: priority }, workspaceId),
    apply: (databaseId: string, baseRevision: number, ops: DatabaseOp[]) => invoke<DatabaseApply>("store_database_apply", { databaseId, baseRevision, ops }, workspaceId),
    rowIds: (databaseId: string, view: DatabaseViewSpec, offset: number, limit: number) => invoke<string[]>("store_database_row_ids", { databaseId, view, offset, limit }, workspaceId),
    rowPosition: (databaseId: string, rowId: string, view: DatabaseViewSpec) => invoke<number | null>("store_database_row_position", { databaseId, rowId, view }, workspaceId),
    row: (databaseId: string, rowId: string) => invoke<DatabasePageRow | null>("store_database_row", { databaseId, rowId }, workspaceId),
    resolve: (refs: DatabaseRef[]) => invoke<ResolvedDatabaseRef[]>("store_database_resolve", { refs }, workspaceId),
    rankBetween: (left: string | null, right: string | null) => invoke<string>("store_database_rank_between", { left, right }, workspaceId),
    operators: (types: string[]) => invoke<Record<string, string[]>>("store_database_operators", { types }, workspaceId),
    residency: (databaseId: string, state: DatabaseResidency) => invoke<null>("store_database_residency", { databaseId, state }, workspaceId),
    delete: (databaseId: string) => invoke<boolean>("store_database_delete", { databaseId }, workspaceId),
  };
}

type Commands = ReturnType<typeof databaseCommands>;
type OnEvent = (event: string, callback: (value: unknown) => void) => () => void;
type Pending = { ops: DatabaseOp[]; resolve: (result: DatabaseApply) => void; reject: (error: unknown) => void };
const WINDOW = 200;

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
  private pending: Pending[] = [];
  private applying = false;
  private listeners = new Set<() => void>();
  private offs: (() => void)[];
  private priority: "foreground" | "visible" = "foreground";
  private windowTotal?: number;
  private windowGroups: RangeGroup[] = [];
  error: unknown = null;

  constructor(private commands: Commands, private workspaceId: string, readonly databaseId: string, on: OnEvent) {
    this.offs = [on("library-changed", () => this.refresh()), on("database-changed", value => {
      const event = value as { workspaceId?: string; databaseId?: string; revision?: number } | null;
      if (event?.workspaceId !== this.workspaceId || event.databaseId !== this.databaseId) return;
      if (this.opened && typeof event.revision === "number") this.opened.revision = Math.max(this.opened.revision, event.revision);
      this.refresh();
    })];
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private notify() { for (const listener of this.listeners) listener(); }
  async open() {
    const opened = await this.commands.open(this.databaseId);
    if (this.disposed) return opened;
    if (!this.opened || opened.revision >= this.opened.revision) this.opened = opened;
    this.notify();
    this.fetchDesired();
    return this.opened;
  }
  get schema() { return this.opened?.schema; }
  get revision() { return this.opened?.revision; }
  get rowCount() { return this.windowTotal ?? this.opened?.rowCount; }
  get databaseRowCount() { return this.opened?.rowCount; }
  get groups() { return this.windowGroups; }
  get cachedWindowCount() { return this.windows.size; }
  /** Row positions and groups are always those supplied by the host. */
  getWindow(offset: number): DatabaseWindow | undefined {
    const window = this.windows.get(Math.floor(offset / WINDOW) * WINDOW);
    if (!window) return undefined;
    const changes = this.pending.flatMap(item => item.ops).filter((op): op is Extract<DatabaseOp, { type: "setCell" }> => op.type === "setCell");
    if (!changes.length) return window;
    return { ...window, rows: window.rows.map(row => {
      const edits = changes.filter(change => change.rowId === row.id);
      if (!edits.length) return row;
      const cells = { ...row.cells };
      for (const edit of edits) cells[edit.columnId] = edit.value;
      return { ...row, cells };
    }) };
  }
  setPriority(priority: "foreground" | "visible") { this.priority = priority; }
  /** Requests the visible range and one page of margin on either side. */
  setViewport(view: DatabaseViewSpec, offset: number, count: number, priority: "foreground" | "visible" = "foreground") {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(count) || count < 0) throw new Error("Invalid database range");
    this.priority = priority;
    const key = JSON.stringify(view);
    if (key !== this.viewKey) {
      this.view = structuredClone(view);
      this.viewKey = key;
      this.invalidate();
    }
    const first = Math.max(0, Math.floor(offset / WINDOW) * WINDOW - WINDOW);
    const last = count ? Math.floor((offset + count - 1) / WINDOW) * WINDOW + WINDOW : -1;
    this.desired = new Set<number>();
    for (let page = first; page <= last; page += WINDOW) this.desired.add(page);
    for (const page of this.windows.keys()) if (!this.desired.has(page)) this.windows.delete(page);
    for (const page of this.inFlight.keys()) if (!this.desired.has(page)) this.inFlight.delete(page);
    this.fetchDesired();
    this.notify();
  }
  private invalidate() { this.epoch++; this.windows.clear(); this.inFlight.clear(); this.windowTotal = undefined; this.windowGroups = []; }
  refresh() {
    if (this.disposed) return;
    this.invalidate();
    // Schema and row count may have changed as well as the window.
    void this.open().then(() => this.fetchDesired()).catch(error => { this.error = error; this.notify(); });
    this.notify();
  }
  private fetchDesired() {
    if (!this.opened || this.disposed) return;
    for (const offset of this.desired) {
      if (this.windows.has(offset) || this.inFlight.has(offset)) continue;
      const epoch = this.epoch;
      const request = ++this.requestId;
      this.inFlight.set(offset, request);
      void this.commands.window(this.databaseId, this.view, offset, WINDOW, this.priority).then(window => {
        if (this.disposed || epoch !== this.epoch || this.inFlight.get(offset) !== request) return;
        this.inFlight.delete(offset);
        if (window.revision < this.opened!.revision) { this.fetchDesired(); return; }
        if (window.revision > this.opened!.revision) {
          this.opened!.revision = window.revision;
          this.invalidate();
        }
        if (this.desired.has(offset)) this.windows.set(offset, window);
        this.windowTotal = window.total;
        this.windowGroups = window.groups;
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
      this.notify();
      void this.drain();
    });
  }
  private async drain() {
    if (this.applying || this.disposed) return;
    this.applying = true;
    while (this.pending.length && !this.disposed) {
      const item = this.pending[0];
      try {
        const result = await this.commands.apply(this.databaseId, this.opened!.revision, item.ops);
        this.opened!.revision = Math.max(this.opened!.revision, result.revision);
        this.pending.shift();
        item.resolve(result);
      } catch (error) {
        this.pending.shift();
        item.reject(error);
      }
      this.refresh();
    }
    this.applying = false;
  }
  dispose() {
    this.disposed = true;
    this.invalidate();
    this.offs.forEach(off => off());
    for (const item of this.pending.splice(0)) item.reject(new Error("Database client disposed"));
    this.listeners.clear();
  }
}
