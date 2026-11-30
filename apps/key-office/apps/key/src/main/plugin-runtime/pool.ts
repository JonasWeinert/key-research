// The pooling rule for sandboxed JS plugins (docs/architecture/plugins.md §3.3, Q11):
//   1. one hidden sandboxed renderer per trust tier; tiers never share a process, and each
//      development plugin gets a renderer of its own;
//   2. each plugin runs in its own dedicated worker inside it;
//   3. at most 8 plugins per renderer; the ninth opens another in the same tier;
//   4. a plugin that crashes its renderer twice in 10 minutes moves to a renderer of its own;
//      its neighbours restart and re-activate on demand;
//   5. a renderer exits 60 s after its last worker unloads.
// This file is the rule only; `sandbox.ts` is the Electron renderer it places plugins in.

export type Tier = "directory" | "sideloaded" | "development";
export const TIERS: readonly Tier[] = ["directory", "sideloaded", "development"];

/** One hidden renderer, as the pool sees it. */
export interface SandboxProcess {
  readonly label: string;
  /** Starts the plugin's worker with its bundle and its port to main. */
  load(pluginId: string, bundle: string, port: unknown): Promise<void>;
  /** Ends the plugin's worker (unload or an overrun call). */
  terminate(pluginId: string): void;
  destroy(): void;
  /** Called once when the process dies (crash, OOM, kill). */
  onExit(listener: (reason: string) => void): void;
  pid(): number | undefined;
}

export interface PoolOptions {
  maxPerRenderer: number;
  crashLimit: number;
  crashWindowMs: number;
  idleExitMs: number;
  /** The fallback when the escape suite cannot pass: every plugin alone. */
  onePerPlugin: boolean;
}
export const DEFAULT_POOL: PoolOptions = { maxPerRenderer: 8, crashLimit: 2, crashWindowMs: 10 * 60_000, idleExitMs: 60_000, onePerPlugin: false };

export interface Renderer {
  readonly id: number;
  readonly tier: Tier;
  /** Holds one plugin only (development, quarantined, or the fallback). */
  readonly solo: boolean;
  readonly plugins: Set<string>;
  readonly process: SandboxProcess;
  idleTimer?: ReturnType<typeof setTimeout>;
}

export interface PoolEvents {
  /** A renderer died; these plugins lost their workers (and re-activate on demand). */
  crashed?(renderer: Renderer, plugins: string[], reason: string): void;
  /** A plugin crossed the crash limit and will run alone from now on. */
  isolated?(pluginId: string): void;
}

export class RendererPool {
  private renderers: Renderer[] = [];
  private placement = new Map<string, Renderer>();
  private crashes = new Map<string, number[]>();
  private soloPlugins = new Set<string>();
  private seq = 0;
  readonly options: PoolOptions;

  constructor(
    private readonly spawn: (tier: Tier, solo: boolean, label: string) => SandboxProcess,
    options: Partial<PoolOptions> = {},
    private readonly events: PoolEvents = {},
    private readonly now: () => number = Date.now,
  ) {
    this.options = { ...DEFAULT_POOL, ...options };
  }

  /** The renderer a plugin runs in, opening one when none has room. */
  place(pluginId: string, tier: Tier): Renderer {
    const placed = this.placement.get(pluginId);
    if (placed) return placed;
    const solo = this.options.onePerPlugin || tier === "development" || this.soloPlugins.has(pluginId);
    let renderer = solo ? undefined : this.renderers.find((r) => r.tier === tier && !r.solo && r.plugins.size < this.options.maxPerRenderer);
    if (!renderer) {
      const id = ++this.seq;
      const label = `${tier}-${id}${solo ? `-${pluginId}` : ""}`;
      const process = this.spawn(tier, solo, label);
      const created: Renderer = { id, tier, solo, plugins: new Set(), process };
      process.onExit((reason) => this.exited(created, reason));
      this.renderers.push(created);
      renderer = created;
    }
    if (renderer.idleTimer) clearTimeout(renderer.idleTimer);
    renderer.idleTimer = undefined;
    renderer.plugins.add(pluginId);
    this.placement.set(pluginId, renderer);
    return renderer;
  }

  rendererOf = (pluginId: string) => this.placement.get(pluginId);
  all = (): readonly Renderer[] => this.renderers;
  isSolo = (pluginId: string) => this.soloPlugins.has(pluginId);

  /** The plugin's worker is gone (unloaded or terminated); an empty renderer exits later. */
  release(pluginId: string) {
    const renderer = this.placement.get(pluginId);
    if (!renderer) return;
    this.placement.delete(pluginId);
    renderer.plugins.delete(pluginId);
    renderer.process.terminate(pluginId);
    if (renderer.plugins.size === 0) {
      renderer.idleTimer = setTimeout(() => this.close(renderer), this.options.idleExitMs);
      (renderer.idleTimer as { unref?: () => void }).unref?.();
    }
  }

  /** Records a crash against a plugin (a renderer crash counts for every plugin in it, and
   *  an out-of-memory or overrun for the plugin that caused it). */
  recordCrash(pluginId: string): boolean {
    const now = this.now();
    const recent = (this.crashes.get(pluginId) ?? []).filter((t) => now - t < this.options.crashWindowMs);
    recent.push(now);
    this.crashes.set(pluginId, recent);
    if (recent.length >= this.options.crashLimit && !this.soloPlugins.has(pluginId)) {
      this.soloPlugins.add(pluginId);
      this.events.isolated?.(pluginId);
      return true;
    }
    return false;
  }

  private exited(renderer: Renderer, reason: string) {
    if (!this.renderers.includes(renderer)) return;
    this.renderers = this.renderers.filter((r) => r !== renderer);
    if (renderer.idleTimer) clearTimeout(renderer.idleTimer);
    const lost = [...renderer.plugins];
    for (const id of lost) this.placement.delete(id);
    if (reason !== "closed") {
      // A shared crash cannot be pinned on one worker: each plugin it held is charged. A
      // plugin alone in its renderer is charged too, so the count is the same either way.
      for (const id of lost) this.recordCrash(id);
      this.events.crashed?.(renderer, lost, reason);
    }
  }

  private close(renderer: Renderer) {
    if (renderer.plugins.size) return;
    this.exited(renderer, "closed");
    renderer.process.destroy();
  }

  dispose() {
    for (const renderer of [...this.renderers]) {
      this.exited(renderer, "closed");
      renderer.process.destroy();
    }
  }
}
