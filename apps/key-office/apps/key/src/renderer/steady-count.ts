// "N of M" counts that never go backwards within one run. Hosts may recount a run's total as it
// goes (duplicates folded, entries dropped) and polls can arrive out of order, so a view shows
// the largest done and total seen for a run, and starts over only when a new run begins: a
// different key, the run seen ending (`endCount`), or no word of it for a while.

export interface Count {
  done: number;
  total: number;
}

/** A run not heard of for this long is over; the next reading starts a new one. */
const STALE_MS = 30_000;
const runs = new Map<string, Count & { at: number }>();

/** The count to show for run `key`, given its latest reading. */
export function steadyCount(key: string, done: number, total: number, now = Date.now()): Count {
  for (const [k, run] of runs) if (now - run.at > STALE_MS) runs.delete(k);
  const last = runs.get(key);
  const next = { done: Math.max(done, last?.done ?? 0), total: Math.max(total, last?.total ?? 0), at: now };
  runs.set(key, next);
  return { done: Math.min(next.done, next.total || next.done), total: next.total };
}

/** Run `key` is over (it left its counting stage): the next reading starts afresh. */
export function endCount(key: string) {
  runs.delete(key);
}
