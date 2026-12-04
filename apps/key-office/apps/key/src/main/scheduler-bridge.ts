// The workspace hosts' channel to the kernel's ledger (crates/key-kernel/src/ledger.rs), the
// only scheduler authority. A host asks for a background slot and returns it, and reports what
// its calls, AI tokens and shown databases cost, as events on its own channel; main forwards
// them to the kernel. The kernel's answers come back as `scheduler_remote` requests: a granted
// slot (by ticket), a running slot it wants back (`yield`, a click in any window), and what
// every host holds (a paused plugin, critical pressure). Main keeps
// no ledger and decides nothing here: it only carries the messages.
import type { HostRequest } from "./rust-bridge";
import type { KernelClient } from "./kernel/client";

export interface SchedulerBridgeDeps {
  kernel(): KernelClient;
  /** Sends `scheduler_remote` to one workspace's host. */
  toHost(workspaceId: string, args: Record<string, unknown>): Promise<unknown>;
  /** Workspaces whose host runs now. */
  running(): string[];
  /** How often to tick the ledger while a slot waits (ms). */
  tickMs?: number;
}

type Held = { held: string[]; backgroundLimit: number };

export class SchedulerBridge {
  /** `${host}\n${ticket}` → the kernel's task for it (null: runs unscheduled). */
  private readonly tasks = new Map<string, Promise<number | null>>();
  private held: Held | undefined;
  private ticking?: ReturnType<typeof setInterval>;
  constructor(private readonly deps: SchedulerBridgeDeps) {}

  /** The request each host gets first (and again after a restart): attach to the kernel's ledger. */
  prelude(): HostRequest {
    return { command: "scheduler_remote", args: { attach: true, ...(this.held ?? {}) } };
  }

  /** Main asks the kernel what hosts hold, once it runs. */
  async start(): Promise<void> {
    this.held = await this.deps.kernel().scheduler.held().catch(() => this.held);
  }

  /** A host's event; true when it was the scheduler's. */
  hostEvent(host: string, name: string, result: unknown): boolean {
    const r = (result ?? {}) as Record<string, unknown>;
    const kernel = this.deps.kernel();
    const key = `${host}\n${String(r.ticket)}`;
    switch (name) {
      case "scheduler.permit.request": {
        const ticket = Number(r.ticket);
        const asked = kernel.scheduler.request(host, ticket, String(r.plugin ?? ""), { class: String(r.class ?? "background"), kind: String(r.kind ?? "work") });
        this.tasks.set(key, asked.then((a) => a.task, () => null));
        void asked.then((a) => {
          if (a.granted) void this.deps.toHost(host, { granted: [ticket] }).catch(() => undefined);
          else this.tick();
        }, () => undefined);
        return true;
      }
      case "scheduler.permit.finish": {
        const task = this.tasks.get(key);
        this.tasks.delete(key);
        void task?.then((id) => (id === null ? undefined : kernel.scheduler.finish(id, r.usage ?? {}, r.ok !== false))).catch(() => undefined);
        return true;
      }
      // A plugin package in the host asks to run its own manifest job now (org.key.metadata's
      // lookups after an import): the kernel decides it as that plugin's `scheduler.job.run`.
      case "scheduler.job.run":
        if (typeof r.plugin === "string" && typeof r.job === "string")
          void kernel.scheduler.action("scheduler.job.run", { job: r.job }, { kind: "plugin", pluginId: r.plugin }).catch(() => undefined);
        return true;
      case "scheduler.report":
        void kernel.scheduler.report(Array.isArray(r.reports) ? r.reports : []).catch(() => undefined);
        return true;
    }
    return false;
  }

  /** A kernel event; true when it was the scheduler's. */
  kernelEvent(name: string, result: unknown): boolean {
    const r = (result ?? {}) as Record<string, unknown>;
    if (name === "scheduler.permit.granted" && typeof r.host === "string") {
      void this.deps.toHost(r.host, { granted: [r.ticket] }).catch(() => undefined);
      return true;
    }
    // The ledger wants a running slot back (the person is at the keyboard in some window,
    // better work waits): the host's background loop yields at its next checkpoint.
    if (name === "scheduler.permit.yield" && typeof r.host === "string") {
      void this.deps.toHost(r.host, { yield: [r.ticket] }).catch(() => undefined);
      return true;
    }
    // The ledger unloaded a plugin (idle past its timeout, or Unload in the activity monitor):
    // each host's compiled-in instance lets go of what it rebuilds on demand. Others hear the
    // state change too, so this answers false.
    if (name === "plugin.stateChanged" && r.state === "idle" && typeof r.id === "string") {
      for (const host of this.deps.running()) void this.deps.toHost(host, { unload: [r.id] }).catch(() => undefined);
      return false;
    }
    if (name === "scheduler.held") {
      this.held = { held: Array.isArray(r.held) ? r.held.map(String) : [], backgroundLimit: Number(r.backgroundLimit ?? 1) };
      for (const host of this.deps.running()) void this.deps.toHost(host, this.held).catch(() => undefined);
      return true;
    }
    return false;
  }

  /** A host stopped: its slots go back to the ledger. */
  hostClosed(host: string): void {
    for (const key of [...this.tasks.keys()]) if (key.startsWith(`${host}\n`)) this.tasks.delete(key);
    void this.deps.kernel().scheduler.release(host).catch(() => undefined);
  }

  /** While slots wait, the ledger ticks (signals change, idle capacity is lent). */
  private tick(): void {
    if (this.ticking) return;
    this.ticking = setInterval(async () => {
      const tick = await this.deps.kernel().scheduler.tick().catch(() => ({ waiting: 0 }));
      if (!tick.waiting) this.stop();
    }, this.deps.tickMs ?? 1000);
    this.ticking.unref?.();
  }

  stop(): void {
    clearInterval(this.ticking);
    this.ticking = undefined;
  }
}
