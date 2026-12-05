// The Inbox's quiet signals (org.key.library): something in it changed (a follow, triage, a
// save), it was looked at (the status bar's "new" count starts again), opening it, and its
// counts (the sidebar row's unread, the status bar's new). Other plugins reach these through the
// `org.key.library.inbox` seam (renderer/plugins/library.tsx). Its item types are here too.
import { useEffect, useState } from "react";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { libraryAction, type InboxCounts } from "../../../apps/key-office/apps/key/src/renderer/actions-library";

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

export type { InboxCounts, InboxFit, InboxItem, InboxItemPage, InboxWork } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
/** The Inbox's counts, new ones since it was last looked at (the first time, nothing is new). */
export const inboxCounts = (workspaceId: string) => libraryAction("library.inbox.counts", { workspaceId, since: inboxSeenAt(workspaceId) });

/** The Inbox's counts, read every minute and after any change or look. */
export function useInboxCounts(workspaceId?: string): InboxCounts | undefined {
  const [counts, setCounts] = useState<InboxCounts>();
  useEffect(() => {
    if (!workspaceId) return setCounts(undefined);
    let live = true;
    const read = () =>
      void inboxCounts(workspaceId)
        .then((c) => live && setCounts(c))
        .catch(() => {});
    read();
    const timer = setInterval(read, 60_000);
    const off = onInboxChanged(read);
    const offSeen = onInboxSeen(read);
    return () => {
      live = false;
      clearInterval(timer);
      off();
      offSeen();
    };
  }, [workspaceId]);
  return counts;
}

/** The `org.key.library.inbox` seam's service. */
export interface InboxSignals {
  changed(): void;
  onChanged(callback: () => void): () => void;
  seenAt(workspaceId: string): number;
  onSeen(callback: () => void): () => void;
  open(workspaceId?: string): void;
  /** Its counts now, with what is new since it was last looked at. */
  counts(workspaceId: string): Promise<InboxCounts>;
}
export const inboxSignals: InboxSignals = { changed: inboxChanged, onChanged: onInboxChanged, seenAt: inboxSeenAt, onSeen: onInboxSeen, open: openInbox, counts: inboxCounts };
