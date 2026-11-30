// The event bus in main (docs/architecture/kernel-api.md, "Events"; plugins.md §2.5). The
// kernel decides which facts a command or a host event makes, numbers them in its journal and
// wakes the plugins whose declared filters take them; this class only delivers them to main's
// listeners (windows, app plugins, the local API's stream) in the order they came, at once.
// Live events (a window's context, an agent's progress, a proxy list) are delivered the same
// way but never journaled. While the kernel is down, host events wait and are sent on when it
// is back, so a refresh is late rather than lost.
import type { BusEvent } from "../../shared/kernel";
import { KernelUnavailableError, type KernelClient } from "./client";

export type BusListener = (event: BusEvent) => void;

export class EventBus {
  private listeners: { listener: BusListener; filter?: (event: BusEvent) => boolean }[] = [];
  /** Kernel requests run one at a time, so facts reach listeners in journal order. */
  private chain: Promise<unknown> = Promise.resolve();
  private waiting: { workspaceId: string; name: string; result: unknown }[] = [];
  constructor(private readonly kernel?: () => KernelClient | undefined) {}

  /** Listens to every event (or those `filter` takes) until the returned function is called. */
  on(listener: BusListener, filter?: (event: BusEvent) => boolean): () => void {
    const entry = { listener, filter };
    this.listeners.push(entry);
    return () => { this.listeners = this.listeners.filter((e) => e !== entry); };
  }

  /** Delivers events to every listener, in order, now. One failing listener does not stop the rest. */
  deliver(events: BusEvent[]): void {
    for (const event of events) {
      for (const { listener, filter } of [...this.listeners]) {
        if (filter && !filter(event)) continue;
        try { listener(event); } catch (error) { console.warn(`Event listener failed on ${event.name}:`, error); }
      }
    }
  }

  /** A live event on a renderer channel, as main's `emit` sent it: app plugins hear it when
   *  its payload names a workspace. Never journaled. */
  emit(channel: string, payload?: unknown, windows: "shells" | "all" = "shells"): void {
    const workspaceId = (payload as { workspaceId?: unknown } | undefined)?.workspaceId;
    const scoped = typeof workspaceId === "string" ? workspaceId : undefined;
    this.deliver([{ name: channel, renderer: channel, payload, ...(scoped ? { workspaceId: scoped, change: channel } : {}), ...(windows === "all" ? { windows } : {}) }]);
  }

  /** A live event without a renderer channel (main's listeners only); with `change`, app
   *  plugins hear it as a change in `workspaceId`. */
  live(name: string, payload?: unknown, workspaceId?: string, change?: string): void {
    this.deliver([{ name, ...(payload === undefined ? {} : { payload }), ...(workspaceId ? { workspaceId } : {}), ...(workspaceId && change ? { change } : {}) }]);
  }

  /** A fact main itself observed (an API client's write): delivered now, journaled after, in order. */
  fact(name: string, workspaceId: string, change?: string, data?: unknown): void {
    this.deliver([{ name, workspaceId, ...(change ? { change } : {}), ...(data === undefined ? {} : { payload: data }) }]);
    const kernel = this.kernel?.();
    if (kernel) this.serial(() => kernel.events.publish([{ name, workspaceId, ...(data === undefined ? {} : { data }) }])).catch(() => undefined);
  }

  /** A host command that succeeded: the kernel's facts for it, delivered in order. Resolves
   *  with whether open readers of a linked pair's shared file should follow. */
  async command(command: string, args: unknown, result: unknown, workspaceId: string): Promise<{ followSharedFiles: boolean }> {
    const kernel = this.kernel?.();
    if (!kernel) return { followSharedFiles: false };
    try {
      const reply = await this.serial(() => kernel.events.command(command, args, result, workspaceId));
      this.deliver(reply.notices);
      return { followSharedFiles: reply.followSharedFiles };
    } catch (error) {
      if (!(error instanceof KernelUnavailableError)) console.warn(`Key's kernel could not name the facts of ${command}:`, error);
      return { followSharedFiles: false };
    }
  }

  /** A desktop host's own event. Kept until the kernel is back when it is down. */
  async host(workspaceId: string, name: string, result: unknown): Promise<void> {
    this.waiting.push({ workspaceId, name, result });
    await this.flush();
  }

  /** Sends host events that waited for the kernel (main calls it when the kernel is back). */
  async flush(): Promise<void> {
    const kernel = this.kernel?.();
    if (!kernel) { this.waiting = []; return; }
    await this.serial(async () => {
      while (this.waiting.length) {
        const next = this.waiting[0];
        try {
          const reply = await kernel.events.host(next.workspaceId, next.name, next.result);
          this.waiting.shift();
          this.deliver(reply.notices);
        } catch (error) {
          if (error instanceof KernelUnavailableError) { if (this.waiting.length > 512) this.waiting.splice(0, this.waiting.length - 512); return; }
          this.waiting.shift();
          console.warn(`Key's kernel could not take the host event ${next.name}:`, error);
        }
      }
    }).catch(() => undefined);
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task);
    this.chain = run.catch(() => undefined);
    return run;
  }
}
