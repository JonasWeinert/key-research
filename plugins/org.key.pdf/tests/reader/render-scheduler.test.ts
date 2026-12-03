import { describe, expect, it, vi } from 'vitest';
import {
  BUSY_RENDERS,
  IDLE_RENDERS,
  INTERACTION_QUIET_MS,
  RenderScheduler,
  renderUntilAborted,
} from '../../ui/reader/pdfjs/render-scheduler';

/** A scheduler on a fake clock, with timers run by hand. */
function setup() {
  let clock = 1_000;
  const timers: Array<{ at: number; run: () => void }> = [];
  const onSlotFree = vi.fn();
  const scheduler = new RenderScheduler({
    onSlotFree,
    now: () => clock,
    setTimer: (run, ms) => {
      const timer = { at: clock + ms, run };
      timers.push(timer);
      return timer;
    },
    clearTimer: timer => {
      const index = timers.indexOf(timer as (typeof timers)[number]);
      if (index >= 0) timers.splice(index, 1);
    },
  });
  const advance = (ms: number) => {
    clock += ms;
    for (const timer of timers.filter(t => t.at <= clock)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.run();
    }
  };
  return { scheduler, onSlotFree, advance };
}

/** A job that finishes when told to, or stops when aborted. */
function job(value: string) {
  let finish!: () => void;
  const started = vi.fn();
  const run = (signal: AbortSignal) => {
    started(signal);
    return new Promise<string>((resolve, reject) => {
      finish = () => resolve(value);
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    });
  };
  return { run, started, finish: () => finish() };
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('the reader render scheduler', () => {
  it('allows one render while the person scrolls and two once they pause', () => {
    const { scheduler, onSlotFree, advance } = setup();
    expect(scheduler.limit()).toBe(IDLE_RENDERS);
    scheduler.markInteraction();
    expect(scheduler.limit()).toBe(BUSY_RENDERS);
    scheduler.begin();
    expect(scheduler.hasSlot()).toBe(false);
    onSlotFree.mockClear();
    advance(INTERACTION_QUIET_MS + 10);
    // The pause itself frees the second slot: whatever waits is started.
    expect(onSlotFree).toHaveBeenCalled();
    expect(scheduler.limit()).toBe(IDLE_RENDERS);
    expect(scheduler.hasSlot()).toBe(true);
    scheduler.end();
    expect(scheduler.activeRenders()).toBe(0);
  });

  it('starts background work only when no visible work waits and the person is still', async () => {
    const { scheduler, advance } = setup();
    const region = job('region');
    const thumb = job('thumb');
    const thumbAnswer = scheduler.enqueue('thumbnail', thumb.run);
    const regionAnswer = scheduler.enqueue('region', region.run);
    scheduler.pumpBackground(true);
    expect(region.started).not.toHaveBeenCalled();
    scheduler.markInteraction();
    scheduler.pumpBackground(false);
    expect(region.started).not.toHaveBeenCalled();
    advance(INTERACTION_QUIET_MS + 10);
    // Regions before thumbnails; both fit in the two idle slots.
    scheduler.pumpBackground(false);
    expect(region.started).toHaveBeenCalled();
    expect(thumb.started).toHaveBeenCalled();
    region.finish();
    thumb.finish();
    await expect(regionAnswer).resolves.toBe('region');
    await expect(thumbAnswer).resolves.toBe('thumb');
    expect(scheduler.activeRenders()).toBe(0);
  });

  it('runs regions ahead of thumbnails when only one slot is free', () => {
    const { scheduler } = setup();
    scheduler.begin();
    const thumb = job('thumb');
    const region = job('region');
    void scheduler.enqueue('thumbnail', thumb.run);
    void scheduler.enqueue('region', region.run);
    scheduler.pumpBackground(false);
    expect(region.started).toHaveBeenCalled();
    expect(thumb.started).not.toHaveBeenCalled();
  });

  it('drops a queued job whose requester left, and cancels a running one', async () => {
    const { scheduler } = setup();
    scheduler.begin();
    scheduler.begin();
    const waiting = job('waiting');
    const leave = new AbortController();
    const answer = scheduler.enqueue('thumbnail', waiting.run, leave.signal);
    leave.abort();
    await expect(answer).resolves.toBeNull();
    scheduler.end();
    scheduler.end();
    scheduler.pumpBackground(false);
    expect(waiting.started).not.toHaveBeenCalled();

    const running = job('running');
    const stop = new AbortController();
    const runningAnswer = scheduler.enqueue('region', running.run, stop.signal);
    scheduler.pumpBackground(false);
    expect(running.started).toHaveBeenCalled();
    stop.abort();
    await expect(runningAnswer).resolves.toBeNull();
    expect(scheduler.activeRenders()).toBe(0);
  });

  it('gives a background slot back to visible tiles and runs that job again later', async () => {
    const { scheduler, onSlotFree, advance } = setup();
    const thumb = job('thumb');
    const answer = scheduler.enqueue('thumbnail', thumb.run);
    scheduler.pumpBackground(false);
    expect(thumb.started).toHaveBeenCalledTimes(1);
    // The person scrolls: one slot, held by the thumbnail, and a visible tile waits.
    scheduler.markInteraction();
    onSlotFree.mockClear();
    scheduler.pumpBackground(true);
    await flush();
    expect(onSlotFree).toHaveBeenCalled();
    expect(scheduler.activeRenders()).toBe(0);
    expect(scheduler.backgroundCount()).toEqual({ waiting: 1, running: 0 });
    advance(INTERACTION_QUIET_MS + 10);
    scheduler.pumpBackground(false);
    expect(thumb.started).toHaveBeenCalledTimes(2);
    thumb.finish();
    await expect(answer).resolves.toBe('thumb');
  });

  it('answers null for everything when the reader closes', async () => {
    const { scheduler } = setup();
    scheduler.begin();
    scheduler.begin();
    const answer = scheduler.enqueue('thumbnail', job('x').run);
    scheduler.dispose();
    await expect(answer).resolves.toBeNull();
    await expect(scheduler.enqueue('region', job('y').run)).resolves.toBeNull();
  });
});

describe('renderUntilAborted', () => {
  it('cancels the PDF.js task when the signal aborts', async () => {
    let reject!: (error: Error) => void;
    const task = {
      promise: new Promise<void>((_, r) => (reject = r)),
      cancel: vi.fn(() => reject(new Error('RenderingCancelledException'))),
    };
    const abort = new AbortController();
    const done = renderUntilAborted(task, abort.signal);
    abort.abort();
    await expect(done).rejects.toThrow();
    expect(task.cancel).toHaveBeenCalled();
  });
});
