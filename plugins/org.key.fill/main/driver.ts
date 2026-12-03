// org.key.fill's driver in main: it sends the requests a run's host builds to the AI provider and
// hands the answers back, in the background (progress in the status bar, pause, cancel, resume
// after a restart, rate limits), and starts the runs of recipes kept automatic. The host does the
// rest (org.key.fill's engine: requests, validation, review). The provider is main's AI service,
// reached through its seam (`org.key.ai.completion`): keys and settings stay there.
import type { AiCompletionSeam } from "../../org.key.ai/main/service";
import type { CompletionRequest } from "../../org.key.ai/main/client";

export interface DriverDeps {
  /** One of fill's host commands in a workspace's host. */
  invoke<T = any>(workspaceId: string, command: string, args: Record<string, unknown>): Promise<T>;
  /** The AI service, while it runs. */
  ai(): AiCompletionSeam | undefined;
  /** A renderer event (`fill-progress`, `library-changed`). */
  emit(event: string, value?: unknown): void;
  /** An error for the status bar. */
  notify(message: string): void;
}

interface ActiveRun {
  workspaceId: string;
  runId: string;
  controller: AbortController;
  summary?: any;
}

const NO_PROVIDER = "Choose an AI provider in Key Settings › AI assistant";
/** While org.key.ai is off its seam is gone: AI recipes wait, rule recipes still run. */
const AI_OFF = "AI providers is turned off in Key Settings › Plugins";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Requests at most `limit` at a time, spaced; slower after the provider says so (429). */
class Throttle {
  private active = 0;
  private queue: (() => void)[] = [];
  private nextAt = 0;
  constructor(
    private limit: number,
    private spacingMs: number,
  ) {}
  slowDown() {
    this.spacingMs = Math.min(Math.max(this.spacingMs * 2, 500), 20_000);
  }
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
    try {
      const wait = this.nextAt - Date.now();
      this.nextAt = Math.max(Date.now(), this.nextAt) + this.spacingMs;
      if (wait > 0) await sleep(wait);
      return await task();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

const statusOf = (error: unknown) => (error as { status?: number } | undefined)?.status;

export class FillDriver {
  private runs = new Map<string, ActiveRun>();
  private watched = new Set<string>();
  private stopped = false;
  constructor(private deps: DriverDeps) {}

  /** The provider now: what it is, or why there is none. */
  private async provider() {
    const ai = this.deps.ai();
    await ai?.ready?.();
    const status = ai?.status();
    return { ai, status, available: !!ai && !!status?.available, reason: ai ? status?.reason ?? NO_PROVIDER : AI_OFF };
  }

  private keyOf(workspaceId: string, runId: string) {
    return `${workspaceId}:${runId}`;
  }

  async start(workspaceId: string, args: any) {
    const recipe = args?.recipe;
    const ids: string[] = Array.isArray(args?.ids) ? args.ids.map(String) : [];
    const ai = recipe?.method !== "rule";
    const { status, available, reason } = await this.provider();
    if (ai && !available) throw Error(reason);
    const summary = await this.deps.invoke(workspaceId, "store_fill_run_create", {
      recipe,
      ids,
      collectionId: args?.collectionId ?? null,
      all: !!args?.all,
      sample: !!args?.sample,
      auto: !!args?.auto,
      again: !!args?.again,
      provider: ai ? (status?.provider ?? null) : "rule",
      model: ai ? (status?.model ?? null) : null,
    });
    this.watched.add(workspaceId);
    void this.drive(workspaceId, summary.id);
    return summary;
  }

  async setRun(workspaceId: string, runId: string, status: "paused" | "running" | "cancelled") {
    const active = this.runs.get(this.keyOf(workspaceId, runId));
    if (status !== "running") active?.controller.abort();
    const summary = await this.deps.invoke(workspaceId, "store_fill_run_status", { runId, status });
    if (status === "running") void this.drive(workspaceId, runId);
    else {
      this.runs.delete(this.keyOf(workspaceId, runId));
      this.publish(workspaceId, summary);
    }
    return summary;
  }

  /** Runs in progress for a workspace (and, the first time, resumes those a restart stopped). */
  async active(workspaceId: string) {
    if (!this.watched.has(workspaceId)) {
      this.watched.add(workspaceId);
      const runs = await this.deps.invoke<any[]>(workspaceId, "store_fill_runs", { limit: 20 }).catch(() => []);
      for (const run of runs) if (run.status === "running") void this.drive(workspaceId, run.id);
    }
    return [...this.runs.values()].filter((r) => r.workspaceId === workspaceId && r.summary).map((r) => r.summary);
  }

  /** Recipes kept automatic, in a workspace whose driver is watched: a run over the sources added
   * since, and (for recipes that fill again when a source changes) over the values that went out
   * of date and have settled. The host keeps each recipe within its daily token limit; a recipe
   * at its limit is announced. The plugin's `auto` job runs this (`fill.driver.auto`). */
  async auto(workspaceId: string) {
    if (!this.watched.has(workspaceId)) return;
    const settleMs = process.env.KEY_FILL_SETTLE_MS !== undefined ? Number(process.env.KEY_FILL_SETTLE_MS) : 20_000;
    const candidates = await this.deps
      .invoke<{ recipe: any; ids: string[]; again?: boolean; capped?: boolean; waiting?: number; dailyTokens?: number }[]>(workspaceId, "store_fill_auto_candidates", { limit: 50, settleMs })
      .catch(() => []);
    const capped = candidates.filter((c) => c.capped).map((c) => ({ recipeId: c.recipe.id, property: c.recipe.property, waiting: (c.waiting ?? 0) - c.ids.length, dailyTokens: c.dailyTokens }));
    this.deps.emit("fill-progress", { workspaceId, auto: { capped } });
    const { available } = await this.provider();
    for (const { recipe, ids, again } of candidates) {
      if (!ids.length || (recipe.method !== "rule" && !available)) continue;
      if ([...this.runs.values()].some((r) => r.workspaceId === workspaceId && r.summary?.recipe?.id === recipe.id)) continue;
      await this.start(workspaceId, { recipe, ids, auto: true, again: !!again }).catch(() => {});
    }
  }

  private publish(workspaceId: string, summary: any) {
    const cost = summary?.provider && summary.provider !== "rule" ? this.deps.ai()?.cost?.(summary.provider, summary.model ?? "", summary.tokensIn ?? 0, summary.tokensOut ?? 0) : 0;
    this.deps.emit("fill-progress", { workspaceId, run: { ...summary, cost } });
    if (summary?.status === "done") this.deps.emit("library-changed");
  }

  /** Sends a run's requests until it is done, paused or cancelled. */
  async drive(workspaceId: string, runId: string) {
    const key = this.keyOf(workspaceId, runId);
    if (this.runs.has(key) || this.stopped) return;
    const active: ActiveRun = { workspaceId, runId, controller: new AbortController() };
    this.runs.set(key, active);
    const { signal } = active.controller;
    const invoke = <T = any>(command: string, args: Record<string, unknown>) => this.deps.invoke<T>(workspaceId, command, args);
    try {
      const { ai, status, available, reason } = await this.provider();
      const local = !!status?.local;
      const throttle = new Throttle(local ? 1 : 3, local ? 0 : 200);
      const rule = (await invoke<{ run: any }>("store_fill_run", { runId, limit: 1 })).run?.recipe?.method === "rule";
      for (;;) {
        if (signal.aborted) return;
        const next = await invoke<{ requests: (CompletionRequest & { sourceId: string })[]; status: string }>("store_fill_run_next", { runId, max: rule ? 50 : local ? 1 : 6 });
        active.summary = await invoke<{ run: any }>("store_fill_run", { runId, limit: 1 }).then((r) => r.run);
        this.publish(workspaceId, active.summary);
        if (!next.requests.length) {
          if (next.status !== "running") break;
          // A rule recipe fills in the host; otherwise sources still being asked settle.
          if (!rule) await sleep(150);
          continue;
        }
        if (!available || !ai || rule) {
          for (const request of next.requests) await invoke("store_fill_run_answer", { runId, sourceId: request.sourceId, error: (await this.provider()).reason ?? reason });
          continue;
        }
        await Promise.all(
          next.requests.map((request) =>
            throttle.run(async () => {
              if (signal.aborted) return;
              try {
                // Background: while the person waits for an answer of their own, no new request goes.
                const answer = await ai.ask(request, signal, { lane: "background" });
                await invoke("store_fill_run_answer", { runId, sourceId: request.sourceId, content: answer.content, tokensIn: answer.tokensIn, tokensOut: answer.tokensOut });
              } catch (error) {
                if (signal.aborted) return;
                if (statusOf(error) === 429) throttle.slowDown();
                // A refused key stops the run instead of failing every source.
                if (statusOf(error) === 401 || statusOf(error) === 403) {
                  active.controller.abort();
                  await invoke("store_fill_run_status", { runId, status: "paused" }).catch(() => {});
                  this.deps.notify((error as Error).message);
                  return;
                }
                await invoke("store_fill_run_answer", { runId, sourceId: request.sourceId, error: (error as Error).message });
              }
            }),
          ),
        );
      }
    } catch (error) {
      if (!signal.aborted) this.deps.emit("fill-progress", { workspaceId, run: { ...(active.summary ?? { id: runId }), status: "failed", error: (error as Error).message } });
    } finally {
      this.runs.delete(key);
      const final = await invoke("store_fill_run", { runId, limit: 1 })
        .then((r: any) => r.run)
        .catch(() => undefined);
      if (final) this.publish(workspaceId, final);
    }
  }

  /** The plugin was turned off: provider work in flight stops (runs stay as they are stored and
   *  resume when it is back and a workspace asks for its active runs). */
  stop() {
    this.stopped = true;
    for (const run of this.runs.values()) run.controller.abort();
    this.runs.clear();
    this.watched.clear();
  }
}
