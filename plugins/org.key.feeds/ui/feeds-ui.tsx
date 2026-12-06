// Feeds and alerts in the renderer (org.key.feeds): the subscriptions its typed actions answer
// with, the status bar's new-items count (read through the library's Inbox seam), and "Follow" /
// "Alert me" buttons for the places where following is natural (a person's, journal's or
// topic's page, a web search, a source page, a collection). The plugin's crate does the
// fetching and delivers into the library's Inbox.
import { useEffect, useState } from "react";
import { seam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import type { InboxCounts, InboxItem, InboxSignals, InboxWork } from "../../org.key.library/ui/inbox-events";
import type { StatusItem } from "../../../apps/key-office/apps/key/src/shared/status-items";
import { Icon, type IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { feedsAction } from "./actions";

export type FeedKind = "rss" | "openalex" | "author" | "venue" | "topic" | "citing" | "related" | "pubmed";
export interface Subscription {
  id: string;
  kind: FeedKind;
  title: string;
  config: Record<string, unknown>;
  intervalMinutes: number;
  paused: boolean;
  createdAt: number;
  checkedAt?: number | null;
  nextAt?: number | null;
  failures: number;
  lastError?: string | null;
  unread: number;
  total: number;
  /** When it last brought something new. */
  lastItemAt?: number | null;
  /** What a failure means: limited | unreachable | gone | blocked | not-a-feed | nothing-to-follow | other. */
  problem?: string | null;
  /** The last 30 days (the kernel's count): what arrived and what was kept (added to the
   *  library), overall and in ten three-day bins, oldest first. Missing on older kernels. */
  recent?: RecentRecord;
  /** A journal follow that checks the journal's own feed (the kernel's journal_feeds.rs):
   *  its address, where it was found ("publisher:<id>" | "wikidata" | "journal"), the rule's
   *  name, and when it was last validated. Missing: it checks OpenAlex. */
  feedUrl?: string | null;
  feedSource?: string | null;
  feedSourceName?: string | null;
  feedCheckedAt?: number | null;
  /** "openalex": the person chose OpenAlex; the journal's feed is not looked for. */
  feedMode?: "openalex" | null;
}
export interface RecentRecord {
  arrived: number;
  kept: number;
  bins: { arrived: number; kept: number }[];
}
/** A work as web search describes it (the Inbox's shape). */
export type FeedWork = InboxWork;

export const KIND_LABEL: Record<FeedKind, string> = {
  rss: "Feed",
  openalex: "Search alert",
  author: "Author",
  venue: "Journal",
  topic: "Topic",
  citing: "Citation alert",
  related: "Related works",
  pubmed: "PubMed search",
};
/** Headings for the list of what is followed, grouped by kind. */
export const KIND_GROUP: Record<FeedKind, string> = {
  venue: "Journals",
  author: "People",
  topic: "Topics",
  openalex: "Search alerts",
  pubmed: "PubMed searches",
  citing: "Citation alerts",
  related: "Related works",
  rss: "Feeds and listings",
};
export const KIND_ORDER: FeedKind[] = ["venue", "author", "topic", "openalex", "pubmed", "citing", "related", "rss"];
export const FEED_KIND_ICON: Record<FeedKind, IconName> = {
  rss: "feed",
  openalex: "databaseSearch",
  author: "person",
  venue: "journal",
  topic: "topic",
  citing: "citedBy",
  related: "related",
  pubmed: "databaseSearch",
};

/** Why an item is in the Inbox, in a sentence. */
export function whyHere(item: InboxItem, subscriptions: Subscription[]) {
  if (item.origin) return `You saved it from ${item.origin.label || "elsewhere in Key"}${item.origin.at ? ` on ${new Date(item.origin.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}.`;
  const subs = item.subscriptionIds.map((id) => subscriptions.find((s) => s.id === id)).filter((s): s is Subscription => !!s);
  if (!subs.length) return item.subscriptions.length ? `It came from ${item.subscriptions.join(", ")}.` : "";
  const first = subs[0];
  const reason: Record<FeedKind, string> = {
    venue: `It is new in ${first.title}, a journal you follow`,
    author: `It is new work by ${first.title}, whom you follow`,
    topic: `It is new in the topic ${first.title}, which you follow`,
    openalex: `It is a new result for your search alert “${first.title}”`,
    pubmed: `It is a new result for your ${first.title}`,
    citing: `It cites works in ${first.title.replace(/^Citing /, "")}`,
    related: `OpenAlex lists it as related to ${first.title.replace(/^Related to /, "")}`,
    rss: `It is new in the feed ${first.title}`,
  };
  const more = subs.length > 1 ? `; ${subs.length - 1} more of what you follow found it too` : "";
  return `${reason[first.kind]}${more}.`;
}

// The Inbox is the library's; feeds reaches its signals through the `org.key.library.inbox`
// seam (what changed, when it was last looked at, opening it).
const inbox = () => seam<InboxSignals>("org.key.library.inbox");
/** Something about feeds changed (a follow, triage): counts and lists read again. */
export const feedsChanged = () => inbox()?.changed();
export const onFeedsChanged = (callback: () => void) => inbox()?.onChanged(callback) ?? (() => {});

/** The Inbox's counts (the library's, through its seam), read every minute and after any change. */
export function useFeedCounts(workspaceId?: string): InboxCounts | undefined {
  const [counts, setCounts] = useState<InboxCounts>();
  useEffect(() => {
    const signals = inbox();
    if (!workspaceId || !signals) return setCounts(undefined);
    let live = true;
    const read = () =>
      void signals
        .counts(workspaceId)
        .then((c) => live && setCounts(c))
        .catch(() => {});
    read();
    const timer = setInterval(read, 60_000);
    const off = signals.onChanged(read);
    const offSeen = signals.onSeen(read);
    return () => {
      live = false;
      clearInterval(timer);
      off();
      offSeen();
    };
  }, [workspaceId]);
  return counts;
}

/** The status bar says nothing unless new items came in. */
export function inboxStatusItem(counts?: InboxCounts): StatusItem | undefined {
  if (!counts?.fresh) return undefined;
  return { id: "inbox", label: `${counts.fresh} new in Inbox`, icon: "inbox", priority: 35, title: `${counts.fresh} new ${counts.fresh === 1 ? "item" : "items"} from your feeds and alerts. Click to open the Inbox.` };
}

export const openInbox = (workspaceId?: string) => inbox()?.open(workspaceId);

/** Follows something; answers the subscription (an existing one when already followed). */
export async function follow(workspaceId: string, kind: FeedKind, title: string, config: Record<string, unknown>) {
  const out = await feedsAction("feeds.subscribe", { workspaceId, kind, title, config });
  feedsChanged();
  const what = out.subscription.title;
  if (out.error) toast(`Following ${what}. ${out.error}`);
  else if (out.existed) toast(`Already following ${what}`);
  else toast(out.added ? `Following ${what}: ${out.added} ${out.added === 1 ? "item" : "items"} in the Inbox` : `Following ${what}`, undefined, { label: "Open Inbox", run: () => openInbox(workspaceId) });
  return out.subscription;
}

/** A "Follow" toggle: follows, or (once following) stops after the user confirms by a second click. */
export function FollowButton({
  workspaceId,
  kind,
  title,
  config,
  label = "Follow",
  following = "Following",
  hint,
}: {
  workspaceId: string;
  kind: FeedKind;
  title: string;
  config: Record<string, unknown> | null;
  label?: string;
  following?: string;
  hint?: string;
}) {
  const [current, setCurrent] = useState<Subscription | null>();
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(config);
  useEffect(() => {
    if (!config) return;
    let live = true;
    const read = () =>
      void feedsAction("feeds.subscription.find", { workspaceId, kind, config })
        .then((s) => live && setCurrent(s))
        .catch(() => live && setCurrent(null));
    read();
    const off = onFeedsChanged(read);
    return () => {
      live = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, kind, key]);
  if (!config) return null;
  const on = !!current;
  return (
    <button
      className="kx-page-action kx-follow-button"
      data-following={on || undefined}
      aria-pressed={on}
      disabled={busy || current === undefined}
      title={on ? `In your Inbox's feeds since ${new Date(current!.createdAt).toLocaleDateString()}. Click to stop.` : hint}
      onClick={() => {
        setBusy(true);
        const run = on
          ? feedsAction("feeds.unsubscribe", { workspaceId, id: current!.id }).then(() => {
              feedsChanged();
              toast(`Stopped following ${current!.title}`);
            })
          : follow(workspaceId, kind, title, config);
        void run.catch((e) => toast(String(e).replace(/^Error: /, ""))).finally(() => setBusy(false));
      }}
    >
      <Icon name={on ? "check" : "follow"} size={12} /> {on ? following : label}
    </button>
  );
}

/** "3 hours", "1 day": a check interval. */
export function intervalLabel(minutes: number) {
  if (minutes % 1440 === 0) return minutes === 1440 ? "Once a day" : minutes === 10080 ? "Once a week" : `Every ${minutes / 1440} days`;
  if (minutes % 60 === 0) return minutes === 60 ? "Every hour" : `Every ${minutes / 60} hours`;
  return `Every ${minutes} minutes`;
}
/** "about once a day": a check interval in a sentence. */
export const intervalPhrase = (minutes: number) => `about ${intervalLabel(minutes).toLowerCase()}`;
/** The interval a new subscription starts with: feeds change more often than catalogues. */
export const defaultInterval = (kind: FeedKind) => (kind === "rss" ? 180 : 720);

/** "About 4 new items a week": how often something posts, from a preview. */
export function cadence(preview: { perWeek?: number | null; perYear?: number | null; count?: number; items: unknown[] }, noun = "articles") {
  const week = preview.perWeek;
  if (week == null) return preview.items.length ? "" : `No new ${noun} in the last year`;
  if (week >= 1.5) return `About ${Math.round(week)} new ${noun} a week`;
  if (week >= 0.6) return `About one new item a week`;
  const month = week * 52 / 12;
  if (month >= 1.5) return `About ${Math.round(month)} new ${noun} a month`;
  const year = preview.perYear ?? Math.round(week * 52);
  return year ? `About ${year} new ${noun} a year` : `No new ${noun} in the last year`;
}
export const INTERVALS = [60, 180, 360, 720, 1440, 10080];
