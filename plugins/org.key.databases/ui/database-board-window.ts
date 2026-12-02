import type { DatabaseViewSpec, DatabaseWindow, databaseCommands } from "../../../apps/key-office/apps/key/src/renderer/database-client";

const PAGE = 100;

/** One board column retains only pages near its own viewport. */
export class DatabaseBoardWindow {
  private pages = new Map<number, DatabaseWindow>();
  private pending = new Map<number, number>();
  private desired = new Set<number>();
  private epoch = 0;
  private request = 0;
  private disposed = false;
  private viewport = { offset: 0, count: 0 };
  private revision?: number;
  total: number;
  error: unknown = null;

  constructor(
    private commands: ReturnType<typeof databaseCommands>, private databaseId: string,
    private view: DatabaseViewSpec, private group: string, count: number,
    private priority: "foreground" | "visible", private changed: () => void,
  ) { this.total = count; }

  rowAt(index: number) {
    const page = this.pages.get(Math.floor(index / PAGE) * PAGE);
    const row = page?.rows[index % PAGE];
    return row && page ? { row, refs: page.resolvedRefs } : undefined;
  }

  setViewport(offset: number, count: number) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(count) || count < 0) throw Error("Invalid board range");
    this.viewport = { offset, count };
    const first = Math.max(0, Math.floor(offset / PAGE) * PAGE - PAGE);
    const last = Math.min(Math.max(0, this.total - 1), offset + count - 1 + PAGE);
    this.desired = new Set();
    if (count && this.total) for (let page = first; page <= last; page += PAGE) this.desired.add(page);
    for (const page of this.pages.keys()) if (!this.desired.has(page)) this.pages.delete(page);
    for (const page of this.pending.keys()) if (!this.desired.has(page)) this.pending.delete(page);
    this.fetch();
  }

  refresh(count: number, priority: "foreground" | "visible") {
    this.total = count;
    this.priority = priority;
    this.epoch++;
    this.pages.clear();
    this.pending.clear();
    this.revision = undefined;
    this.error = null;
    this.setViewport(this.viewport.offset, this.viewport.count);
    this.changed();
  }

  dispose() { this.disposed = true; this.epoch++; this.pages.clear(); this.pending.clear(); }

  private fetch() {
    for (const offset of this.desired) {
      if (offset >= this.total || this.pages.has(offset) || this.pending.has(offset)) continue;
      const epoch = this.epoch, request = ++this.request;
      this.pending.set(offset, request);
      void this.commands.window(this.databaseId, this.view, offset, PAGE, this.priority, this.group).then(window => {
        if (this.disposed || epoch !== this.epoch || this.pending.get(offset) !== request) return;
        this.pending.delete(offset);
        if (this.revision !== undefined && window.revision < this.revision) {
          this.error = Error("The board window is stale");
          this.changed();
          return;
        }
        if (this.revision !== undefined && window.revision > this.revision) {
          this.epoch++;
          this.pages.clear();
          this.pending.clear();
        }
        this.revision = window.revision;
        this.total = window.total;
        this.pages.set(offset, window);
        this.error = null;
        this.fetch();
        this.changed();
      }).catch(error => {
        if (this.disposed || epoch !== this.epoch || this.pending.get(offset) !== request) return;
        this.pending.delete(offset);
        this.error = error;
        this.changed();
      });
    }
  }
}
