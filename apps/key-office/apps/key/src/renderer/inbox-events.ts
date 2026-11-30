// The Inbox's quiet signals (org.key.library): something in it changed (a follow, triage, a
// save), it was looked at (the status bar's "new" count starts again), opening it, and its
// counts (the sidebar row's unread, the status bar's new). Other plugins reach these through the
// `org.key.library.inbox` seam (renderer/plugins/library.tsx). Its item types are here too.
import { useEffect, useState } from "react";
import { shellUi } from "./actions-shell";
import { libraryAction } from "./actions-library";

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

/** A work in the Inbox: saved by the user (origin) or delivered by a sender (a feed or alert). */
export interface InboxWork {
  title: string;
  authors?: string[];
  year?: number | null;
  venue?: string | null;
  abstract?: string | null;
  doi?: string | null;
  ids?: { openalex?: string; arxiv?: string; pmid?: string };
  landingUrl?: string | null;
  pdfUrl?: string | null;
  type?: string | null;
  published?: string | null;
}
export interface InboxItem {
  id: string;
  work: InboxWork;
  published?: string | null;
  foundAt: number;
  read: boolean;
  saved: boolean;
  dismissed: boolean;
  sourceId?: string | null;
  added: boolean;
  inLibrary?: string | null;
  /** The titles and ids of the senders (feeds, alerts) that delivered it. */
  subscriptions: string[];
  subscriptionIds: string[];
  /** Saved by the user from somewhere (not delivered). */
  origin?: { kind: string; label?: string | null; query?: string | null; sourceId?: string | null; url?: string | null; at?: number } | null;
}
export interface InboxItemPage {
  items: InboxItem[];
  total: number;
  nextOffset: number | null;
  unread: number;
  saved: number;
}
export interface InboxCounts {
  unread: number;
  /** Unread and found since the Inbox was last looked at. */
  fresh: number;
  /** How many senders deliver into it. */
  subscriptions: number;
  latest?: number | null;
}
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
