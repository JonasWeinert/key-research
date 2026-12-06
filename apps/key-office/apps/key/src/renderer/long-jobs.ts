// X1: spoken updates for long background jobs. The window reads the scheduler's ledger
// (`scheduler.activity.list`, the same the Activity page reads) while it has focus, and says
// through the polite live region when a plugin's job has been running a while and when it ends.
// Short jobs say nothing: only what someone could wonder about is spoken.
import { bridge } from "./preload-bridge";
import { announce } from "./a11y";
import type { ActivityRow, SchedulerBridge } from "../shared/scheduler";

/** A job running this long is spoken. */
export const LONG_JOB_MS = 10_000;
const POLL_MS = 5_000;

/** What the announcer remembers between reads: when each running job was first seen, and which
 *  have been spoken. Keys are `<plugin> <job>`. */
export interface JobWatch {
  since: Map<string, number>;
  spoken: Set<string>;
}
export const newJobWatch = (): JobWatch => ({ since: new Map(), spoken: new Set() });

/** A job id as words: `index.embed-chunks` → "index embed chunks". */
const jobWords = (id: string) => id.replace(/[._:/-]+/g, " ").trim();

/** What to say for this read of the ledger, and the watch updated in place. */
export function jobAnnouncements(watch: JobWatch, rows: readonly ActivityRow[], now: number): string[] {
  const said: string[] = [];
  const running = new Set<string>();
  for (const row of rows) {
    for (const job of row.jobs ?? []) {
      if (!job.running) continue;
      const key = `${row.plugin} ${job.id}`;
      running.add(key);
      const since = watch.since.get(key) ?? now;
      watch.since.set(key, since);
      if (!watch.spoken.has(key) && now - since >= LONG_JOB_MS) {
        watch.spoken.add(key);
        said.push(`${row.name} is working: ${jobWords(job.id)}`);
      }
    }
  }
  for (const key of [...watch.since.keys()]) {
    if (running.has(key)) continue;
    watch.since.delete(key);
    if (watch.spoken.delete(key)) {
      const [plugin, job] = [key.slice(0, key.indexOf(" ")), key.slice(key.indexOf(" ") + 1)];
      const name = rows.find((r) => r.plugin === plugin)?.name ?? plugin;
      said.push(`${name} finished: ${jobWords(job)}`);
    }
  }
  return said;
}

/** Starts the window's announcer; returns the function that stops it. */
export function installLongJobAnnouncer(given?: SchedulerBridge): () => void {
  let api = given;
  try {
    api ??= (bridge() as { scheduler?: SchedulerBridge }).scheduler;
  } catch {
    // No preload (tests, specimens): nothing to read.
  }
  if (!api) return () => {};
  const ledger = api;
  const watch = newJobWatch();
  let busy = false;
  const read = () => {
    // Only the window someone is in speaks, so two windows never say it twice.
    if (busy || !document.hasFocus()) return;
    busy = true;
    void ledger
      .activity()
      .then((activity) => jobAnnouncements(watch, activity.rows, Date.now()).forEach((line) => announce(line)))
      .catch(() => {})
      .finally(() => (busy = false));
  };
  const timer = setInterval(read, POLL_MS);
  return () => clearInterval(timer);
}
