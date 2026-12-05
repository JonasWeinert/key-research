// Plugin data upgrades through the plugin's own runtime (plugins.md §2.8, K2 with K5 and K8).
// A plugin whose manifest raises `data.version` upgrades its old values with its own code: a JS
// worker's `upgrade` function, a WASM component's `data-upgrade` export. The workspace host
// never runs plugin code, so the upgrade runs ahead of time: the store hands out a page of
// values still at an older version (`store_plugin_data_upgrade_pending`), the plugin's runtime
// takes each one step at a time to the current version, and the store writes back what passes
// the current schema, only where the value is unchanged since (`store_plugin_data_upgrade_apply`).
// It runs before a plugin's first data call in a workspace (the gate waits for it), when the
// kernel turns a plugin on, and with the kernel's idle job `plugin.data.upgrade.step`.

/** A runtime that can run a plugin's upgrade function (the JS worker pool, the WASM host). */
export interface UpgradeRuntime {
  owns(pluginId: string): boolean;
  upgradeRecord(pluginId: string, version: number, value: unknown): Promise<unknown>;
}

export interface UpgradeDeps {
  /** A workspace host's command. */
  invoke<T>(workspaceId: string, command: string, args: Record<string, unknown>): Promise<T>;
  runtimes(): UpgradeRuntime[];
}

type Table = "field" | "record";
interface Cursor { field: number; record: number }
interface Pending { plugin: string; version: number; records: { table: Table; row: number; v: number; revision: number; data: unknown }[]; next: Cursor; remaining: number }
export interface UpgradeProgress { upgraded: number; failed: number; stale: number; remaining: number }

const PAGE = 100;
/** Pages one run takes at most (a run resumes at the next ensure or idle job). */
const MAX_PAGES = 200;

export class PluginDataUpgrades {
  private ensured = new Map<string, Promise<void>>();
  private running = new Map<string, Promise<UpgradeProgress>>();
  constructor(private readonly deps: UpgradeDeps) {}

  /** Upgrades the plugin's old values in the workspace once (per declaration), before its first
   *  data call there. Never fails: a value it could not upgrade stays, and reading it says why. */
  ensure(pluginId: string, workspaceId: string): Promise<void> {
    const key = `${workspaceId}\u0000${pluginId}`;
    let done = this.ensured.get(key);
    if (!done) {
      // A run that could not reach the store (its host not up yet) is tried again next time.
      done = this.run(pluginId, workspaceId).then(() => undefined, () => { this.ensured.delete(key); });
      this.ensured.set(key, done);
    }
    return done;
  }

  /** The plugin declared its data again (turned on, maybe at a new version): ensure runs again. */
  forget(pluginId?: string): void {
    for (const key of [...this.ensured.keys()]) if (!pluginId || key.endsWith(`\u0000${pluginId}`)) this.ensured.delete(key);
  }

  /** Upgrades the plugin's old values in the workspace through its runtime. */
  run(pluginId: string, workspaceId: string): Promise<UpgradeProgress> {
    const key = `${workspaceId}\u0000${pluginId}`;
    const busy = this.running.get(key);
    if (busy) return busy;
    const run = this.drain(pluginId, workspaceId).finally(() => this.running.delete(key));
    this.running.set(key, run);
    return run;
  }

  private async drain(pluginId: string, workspaceId: string): Promise<UpgradeProgress> {
    const total: UpgradeProgress = { upgraded: 0, failed: 0, stale: 0, remaining: 0 };
    let after: Cursor | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const pending = await this.deps.invoke<Pending>(workspaceId, "store_plugin_data_upgrade_pending", { plugin: pluginId, limit: PAGE, ...(after ? { after } : {}) });
      total.remaining = pending.remaining + pending.records.length;
      if (!pending.records.length) break;
      const runtime = this.deps.runtimes().find((r) => r.owns(pluginId));
      // Its runtime is not loaded (yet): the values wait for it, and ensure tries again.
      if (!runtime) throw new Error(`No runtime runs ${pluginId} to upgrade its data`);
      const values = [];
      for (const record of pending.records) {
        let data = record.data;
        let error: string | undefined;
        for (let version = record.v; version < pending.version && error === undefined; version++) {
          try { data = await runtime.upgradeRecord(pluginId, version, data); }
          catch (e) { error = e instanceof Error ? e.message : String(e); }
        }
        values.push({ table: record.table, row: record.row, v: record.v, revision: record.revision, ...(error === undefined ? { data: data ?? null } : { error }) });
      }
      const applied = await this.deps.invoke<UpgradeProgress>(workspaceId, "store_plugin_data_upgrade_apply", { plugin: pluginId, version: pending.version, values });
      total.upgraded += applied.upgraded;
      total.failed += applied.failed;
      total.stale += applied.stale ?? 0;
      total.remaining = pending.remaining;
      if (!pending.remaining) break;
      after = pending.next;
    }
    return total;
  }
}
