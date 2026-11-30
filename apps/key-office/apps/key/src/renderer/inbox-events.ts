// The Inbox's quiet signals (org.key.library): something in it changed (a follow, triage, a
// save), it was looked at (the status bar's "new" count starts again), and opening it. Other
// plugins reach these through the `org.key.library.inbox` seam (renderer/plugins/library.tsx).
import { shellUi } from "./actions-shell";

/** Something about the Inbox changed: counts and lists read again. */
export const inboxChanged = () => window.dispatchEvent(new Event("key:feeds-changed"));
export function onInboxChanged(callback: () => void) {
  window.addEventListener("key:feeds-changed", callback);
  return () => window.removeEventListener("key:feeds-changed", callback);
}

const seenKey = (workspaceId: string) => `key.inbox.seen:${workspaceId}`;
/** When the Inbox was last looked at; the first time, now (nothing counts as new). */
export function inboxSeenAt(workspaceId: string) {
  try {
    if (!localStorage.getItem(seenKey(workspaceId))) localStorage.setItem(seenKey(workspaceId), String(Date.now()));
    return Number(localStorage.getItem(seenKey(workspaceId))) || Date.now();
  } catch {
    return Date.now();
  }
}
/** The Inbox was looked at: the status bar's "new" count starts again. */
export function markInboxSeen(workspaceId: string) {
  try {
    localStorage.setItem(seenKey(workspaceId), String(Date.now()));
  } catch {
    /* per-viewer convenience only */
  }
  window.dispatchEvent(new Event("key:inbox-seen"));
}
export function onInboxSeen(callback: () => void) {
  window.addEventListener("key:inbox-seen", callback);
  return () => window.removeEventListener("key:inbox-seen", callback);
}

export const openInbox = (workspaceId?: string) => void shellUi.openContent({ section: "inbox", workspaceId });

/** The `org.key.library.inbox` seam's service. */
export interface InboxSignals {
  changed(): void;
  onChanged(callback: () => void): () => void;
  seenAt(workspaceId: string): number;
  onSeen(callback: () => void): () => void;
  open(workspaceId?: string): void;
}
export const inboxSignals: InboxSignals = { changed: inboxChanged, onChanged: onInboxChanged, seenAt: inboxSeenAt, onSeen: onInboxSeen, open: openInbox };
