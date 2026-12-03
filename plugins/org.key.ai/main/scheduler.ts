// One gate for every request Key sends an AI provider, app-wide: the person's asks (a screening
// suggestion, a formula, tag merges) go ahead of background runs (org.key.fill). While an ask
// waits, background work sends nothing new (what it has in flight finishes); a local server
// (Ollama, LM Studio) answers one request at a time, so the waiting ask is next. A rate limit
// (429) from the provider holds every request back for a while, whoever sent the one refused.
import { AiError } from "./client";

/** `interactive`: the person waits for this answer. `background`: a run over many (fill). */
export type AiLane = "interactive" | "background";

/** Requests at once to a remote provider, and how many of those background work may hold:
 *  the person always finds one free. A local server takes one. */
const REMOTE = 4;
const REMOTE_BACKGROUND = 3;
const BACKOFF_FIRST = 1_000;
const BACKOFF_MAX = 60_000;

type Waiter = { lane: AiLane; local: boolean; go: () => void };

export class AiScheduler {
  private active = { interactive: 0, background: 0 };
  private readonly waiting: Waiter[] = [];
  private backoffUntil = 0;
  private backoffMs = 0;
  constructor(private readonly clock: { now(): number; sleep(ms: number, signal?: AbortSignal): Promise<void> } = { now: Date.now, sleep: wait }) {}

  /** Runs `task` when its lane may send; `local`: the provider answers one at a time. */
  async run<T>(lane: AiLane, local: boolean, task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.admit(lane, local, signal);
    try {
      return await task();
    } finally {
      this.active[lane]--;
      this.next();
    }
  }

  /** Before each request leaves (also a retry): waits out a rate limit the provider set. */
  async ready(signal?: AbortSignal): Promise<void> {
    for (let wait = this.backoffUntil - this.clock.now(); wait > 0; wait = this.backoffUntil - this.clock.now()) {
      await this.clock.sleep(wait, signal);
      if (signal?.aborted) throw new AiError("Stopped");
    }
  }
  /** The provider answered: a 429 holds everyone back (its Retry-After, else doubling from a
   *  second up to a minute); anything else ends the backoff. */
  answered(status: number, retryAfterMs?: number): void {
    if (status === 429) {
      this.backoffMs = Math.min(Math.max(this.backoffMs * 2, BACKOFF_FIRST), BACKOFF_MAX);
      this.backoffUntil = Math.max(this.backoffUntil, this.clock.now() + (retryAfterMs ?? this.backoffMs));
    } else if (status < 500) this.backoffMs = 0;
  }
  /** Whether an ask of the person's is waiting for a turn (for tests and the status). */
  interactiveWaiting(): boolean {
    return this.waiting.some((w) => w.lane === "interactive");
  }

  private may(lane: AiLane, local: boolean): boolean {
    const total = this.active.interactive + this.active.background;
    if (local) return total < 1 && (lane === "interactive" || !this.interactiveWaiting());
    if (lane === "interactive") return total < REMOTE;
    return !this.interactiveWaiting() && this.active.background < REMOTE_BACKGROUND && total < REMOTE;
  }
  private admit(lane: AiLane, local: boolean, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new AiError("Stopped"));
    const queuedAhead = lane === "interactive" ? this.interactiveWaiting() : this.waiting.length > 0;
    if (!queuedAhead && this.may(lane, local)) {
      this.active[lane]++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        lane,
        local,
        go: () => {
          signal?.removeEventListener("abort", abort);
          this.active[lane]++;
          resolve();
        },
      };
      const abort = () => {
        const index = this.waiting.indexOf(waiter);
        if (index < 0) return;
        this.waiting.splice(index, 1);
        reject(new AiError("Stopped"));
        this.next();
      };
      signal?.addEventListener("abort", abort, { once: true });
      // The person's asks wait ahead of every background one, in order among themselves.
      const after = lane === "interactive" ? this.waiting.findIndex((w) => w.lane === "background") : -1;
      this.waiting.splice(after < 0 ? this.waiting.length : after, 0, waiter);
    });
  }
  private next(): void {
    while (this.waiting.length) {
      const first = this.waiting[0];
      if (!this.may(first.lane, first.local)) return;
      this.waiting.shift();
      first.go();
    }
  }
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}
