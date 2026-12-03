// "The person is busy": scrolling, zooming or typing somewhere in Key. Views call
// `reportUserBusy()` from their scroll and input handlers; it sends `processing_interaction` at
// most once per USER_BUSY_INTERVAL_MS, and main hands it to every running workspace host
// (main/user-busy.ts), whose background work (indexing, analysis, embeddings) then gives way
// until the person pauses (key-scheduler's `mark_interaction`).

/** At most one signal per this many milliseconds from one window. */
export const USER_BUSY_INTERVAL_MS = 150;

/** A throttled caller of `send`: the first call goes at once, then one per `intervalMs`. */
export function busyReporter(send: () => void, intervalMs = USER_BUSY_INTERVAL_MS, now: () => number = () => performance.now()) {
  let last = -Infinity;
  return () => {
    const at = now();
    if (at - last < intervalMs) return;
    last = at;
    try {
      send();
    } catch {
      // A signal that can't go out (no bridge, a closing window) is simply skipped.
    }
  };
}

type KeyBridge = { invoke?: (command: string, args?: unknown) => Promise<unknown> | undefined };

function sendToHosts() {
  if (typeof window === "undefined") return;
  const bridge = (window as unknown as { key?: KeyBridge }).key;
  void bridge?.invoke?.("processing_interaction", {})?.catch(() => undefined);
}

/** Tells every workspace host the person is busy now (throttled; safe to call per event). */
export const reportUserBusy = busyReporter(sendToHosts);
