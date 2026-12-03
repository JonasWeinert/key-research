// The reader's render slots. PDF.js draws on the window's UI thread in ~15 ms slices, one slice
// per frame for each render under way, so every concurrent render costs scrolling frame time.
// Every raster the reader makes takes a slot here: visible tiles first, then the low-resolution
// fallbacks of visible pages (the tile controller starts those two), then reading mode's regions,
// then the rail's thumbnails (queued here). While the person scrolls or zooms one render runs at a
// time; once they pause, two. Regions and thumbnails start only after such a pause, give their
// slot back to tiles when the person starts moving again (they are started over later), and are
// dropped when whoever asked for them no longer wants them (left the view, unmounted).

/** Renders under way at once while the person scrolls or zooms. */
export const BUSY_RENDERS = 1;
/** Renders under way at once otherwise. */
export const IDLE_RENDERS = 2;
/** How long after the last scroll, wheel or pinch the reader counts as idle again. */
export const INTERACTION_QUIET_MS = 160;

/** Background work, best first. */
export type BackgroundLane = 'region' | 'thumbnail';
const LANE_RANK: Record<BackgroundLane, number> = { region: 0, thumbnail: 1 };

interface BackgroundJob {
  lane: BackgroundLane;
  seq: number;
  run: (signal: AbortSignal) => Promise<unknown>;
  resolve: (value: unknown) => void;
  /** The current attempt, while it runs: aborted to cancel or to give the slot back. */
  attempt?: AbortController;
  /** Whoever asked no longer wants it. */
  dropped: boolean;
  /** Set while a running attempt is aborted to make room for tiles: queued again, not dropped. */
  preempted: boolean;
}

export interface RenderSchedulerOptions {
  /** Called when a slot may have come free or the reader became idle: start what waits. */
  onSlotFree: () => void;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  quietMs?: number;
}

export class RenderScheduler {
  private active = 0;
  private lastInteraction = -Infinity;
  private quietTimer: unknown;
  private seq = 0;
  private readonly waiting: BackgroundJob[] = [];
  private readonly running = new Set<BackgroundJob>();
  private disposed = false;
  private readonly now: () => number;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;
  private readonly quietMs: number;

  constructor(private readonly options: RenderSchedulerOptions) {
    this.now = options.now ?? (() => performance.now());
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? (timer => clearTimeout(timer as ReturnType<typeof setTimeout>));
    this.quietMs = options.quietMs ?? INTERACTION_QUIET_MS;
  }

  /** The person scrolled, zoomed or panned: one render at a time until they pause. */
  markInteraction() {
    if (this.disposed) return;
    this.lastInteraction = this.now();
    if (this.quietTimer !== undefined) this.clearTimer(this.quietTimer);
    this.quietTimer = this.setTimer(() => {
      this.quietTimer = undefined;
      if (!this.disposed && !this.interacting()) this.options.onSlotFree();
    }, this.quietMs + 5);
  }

  interacting() {
    return this.now() - this.lastInteraction < this.quietMs;
  }

  limit() {
    return this.interacting() ? BUSY_RENDERS : IDLE_RENDERS;
  }

  hasSlot() {
    return !this.disposed && this.active < this.limit();
  }

  activeRenders() {
    return this.active;
  }

  /** Takes a slot for a tile or fallback the controller starts itself. */
  begin() {
    this.active += 1;
  }

  /** Gives a slot back; whatever waits may start. */
  end() {
    this.active = Math.max(0, this.active - 1);
    if (!this.disposed) this.options.onSlotFree();
  }

  /** Queues background work; its answer, or null once `signal` aborts or the reader closes. */
  enqueue<T>(lane: BackgroundLane, run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T | null> {
    if (this.disposed || signal?.aborted) return Promise.resolve(null);
    return new Promise<T | null>(resolve => {
      const job: BackgroundJob = {
        lane,
        seq: (this.seq += 1),
        run,
        resolve: resolve as (value: unknown) => void,
        dropped: false,
        preempted: false,
      };
      signal?.addEventListener('abort', () => this.drop(job), { once: true });
      this.waiting.push(job);
      this.options.onSlotFree();
    });
  }

  /** Background jobs waiting or running (diagnostics, tests). */
  backgroundCount() {
    return { waiting: this.waiting.length, running: this.running.size };
  }

  /**
   * Starts waiting background work into free slots, best lane first, unless foreground work
   * (`foregroundWaiting`: visible tiles or their fallbacks) still needs a slot or the person is
   * moving. Foreground work that waits for a slot takes one back from running background work.
   */
  pumpBackground(foregroundWaiting: boolean) {
    if (this.disposed) return;
    if (foregroundWaiting) {
      if (this.active >= this.limit()) this.preemptOne();
      return;
    }
    if (this.interacting()) return;
    while (this.hasSlot() && this.waiting.length > 0) {
      this.waiting.sort((a, b) => LANE_RANK[a.lane] - LANE_RANK[b.lane] || a.seq - b.seq);
      const job = this.waiting.shift()!;
      this.start(job);
    }
  }

  /** Every queued and running background job ends (answers null). */
  dispose() {
    this.disposed = true;
    if (this.quietTimer !== undefined) this.clearTimer(this.quietTimer);
    for (const job of [...this.waiting, ...this.running]) this.drop(job);
  }

  private start(job: BackgroundJob) {
    const attempt = new AbortController();
    job.attempt = attempt;
    job.preempted = false;
    this.running.add(job);
    this.active += 1;
    let outcome: { ok: true; value: unknown } | { ok: false };
    void job
      .run(attempt.signal)
      .then(
        value => (outcome = { ok: true, value }),
        () => (outcome = { ok: false }),
      )
      .then(() => {
        this.running.delete(job);
        job.attempt = undefined;
        this.active = Math.max(0, this.active - 1);
        if (job.dropped) job.resolve(null);
        else if (job.preempted || attempt.signal.aborted) {
          // Gave its slot to tiles: waits for the next pause, ahead of newer work of its lane.
          this.waiting.push(job);
        } else job.resolve(outcome.ok ? outcome.value : null);
        if (!this.disposed) this.options.onSlotFree();
      });
  }

  private preemptOne() {
    const victim = [...this.running]
      .filter(job => !job.preempted && !job.dropped)
      .sort((a, b) => LANE_RANK[b.lane] - LANE_RANK[a.lane] || b.seq - a.seq)[0];
    if (!victim) return;
    victim.preempted = true;
    victim.attempt?.abort();
  }

  private drop(job: BackgroundJob) {
    if (job.dropped) return;
    job.dropped = true;
    const index = this.waiting.indexOf(job);
    if (index >= 0) {
      this.waiting.splice(index, 1);
      job.resolve(null);
      return;
    }
    // Running: cancel it; it answers null once its render has stopped.
    job.attempt?.abort();
  }
}

/** Runs a PDF.js render task until `signal` aborts it (which cancels the task). */
export async function renderUntilAborted(task: { promise: Promise<void>; cancel(): void }, signal: AbortSignal) {
  if (signal.aborted) {
    task.cancel();
    throw new DOMException('Aborted', 'AbortError');
  }
  const cancel = () => task.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await task.promise;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
}
