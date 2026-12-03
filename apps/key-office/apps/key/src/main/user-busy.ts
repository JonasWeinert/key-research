// The "person is busy" signal (`processing_interaction`, renderer/user-busy.ts) from any view of
// any window goes to every running workspace host, not only the view's own: background work in
// every workspace gives way while the person scrolls or types. Windows throttle their own
// signals; this throttles them together.

/** At most one broadcast per this many milliseconds, whichever windows send. */
export const USER_BUSY_BROADCAST_MS = 100;

export function userBusyBroadcaster(
  broadcast: (command: string, args: Record<string, unknown>) => Promise<unknown>,
  intervalMs = USER_BUSY_BROADCAST_MS,
  now: () => number = () => Date.now(),
) {
  let last = -Infinity;
  return (): { sent: boolean } => {
    const at = now();
    if (at - last < intervalMs) return { sent: false };
    last = at;
    void broadcast("processing_interaction", {}).catch(() => undefined);
    return { sent: true };
  };
}
