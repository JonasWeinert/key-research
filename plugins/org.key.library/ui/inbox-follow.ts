// Which follow the Inbox shows: set by the follows nested under Inbox in the sidebar, read by
// InboxPage. `null` is everything, "fits" is "Fits your library", otherwise a subscription id.
import { useSyncExternalStore } from "react";

let current: string | null = null;
const listeners = new Set<() => void>();

export function setInboxFollow(id: string | null) {
  if (id === current) return;
  current = id;
  for (const l of listeners) l();
}

export function getInboxFollow(): string | null {
  return current;
}

export function useInboxFollow(): string | null {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => current,
  );
}
