// What org.key.feeds offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules.
import type { ComponentType } from "react";
import type { IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { InboxItem } from "../../org.key.library/ui/inbox-events";
import type { FeedKind, Subscription } from "./feeds-ui";
import type { FollowHeaderProps } from "./follow-header";
import type { FollowFieldProps } from "./follow-field";

export type { FeedKind, FeedWork, Subscription } from "./feeds-ui";
export type { FollowHeaderProps } from "./follow-header";
export type { FollowFieldProps } from "./follow-field";

/** `org.key.feeds.follow`: "Follow" and "Alert me" where following is natural. */
export interface FeedsFollow {
  follow(workspaceId: string, kind: FeedKind, title: string, config: Record<string, unknown>): Promise<Subscription>;
  FollowButton: ComponentType<{ workspaceId: string; kind: FeedKind; title: string; config: Record<string, unknown> | null; label?: string; following?: string; hint?: string }>;
}

/** `org.key.feeds.inbox`: what the Inbox shows of feeds (filters by feed, why an item came,
 *  checking now and managing what is followed). */
export interface FeedsInbox {
  kindLabel: Record<FeedKind, string>;
  kindIcon: Record<FeedKind, IconName>;
  whyHere(item: InboxItem, subscriptions: Subscription[]): string;
  /** What is followed, for the Inbox's filters. */
  subscriptions(workspaceId: string): Promise<Subscription[]>;
  /** Checks one subscription, or every one, now: what came in and what failed. */
  checkNow(workspaceId: string, id: string | null): Promise<{ added: number; errors: { title: string; error: string }[] }>;
  /** The Feeds & alerts sheet; kept until nothing uses it (FollowHeader and FollowField replace it). */
  ManageSheet: ComponentType<{ workspaceId: string; onClose: () => void }>;
  /** A follow's header: how often it checks, where its items go, pause, its 30-day record,
   *  a failure with Try again, and ⋯ Rename / Check now / OPML / Unfollow. */
  FollowHeader: ComponentType<FollowHeaderProps>;
  /** The one field for following anything (a sheet; `inline` for the day-one empty state). */
  FollowField: ComponentType<FollowFieldProps>;
}

/** `feeds.journalFeeds.refresh`: whether the journal feeds list changed, its version (the
 *  list's date), how many publisher rules and per-journal feeds it has, and when it was fetched. */
export interface JournalFeedsRefresh {
  updated: boolean;
  version: string | null;
  rules: number;
  journals: number;
  fetchedAt: number | null;
}

/** `feeds.journalFeeds.status`: the list kept, when it was last asked for, the last error, and
 *  how many journal follows check their own feed. */
export interface JournalFeedsStatus {
  version: string | null;
  rules: number;
  journals: number;
  fetchedAt: number | null;
  checkedAt: number | null;
  error: string | null;
  url: string | null;
  following: number;
}

/** Where a journal follow checks: the journal's own feed or OpenAlex (Subscription's feed fields). */
export type JournalFeedState = Pick<Subscription, "feedUrl" | "feedSource" | "feedSourceName" | "feedCheckedAt" | "feedMode">;

/** What `feeds.preview` answers besides the latest items and rates (the kernel's suggest.rs). */
export interface FeedPreviewExtras {
  /** The last 12 weeks' counts, oldest first; the last is the week ending today. */
  weeks: number[];
  /** The share (0..1) of the latest items that fit the library; null with none or an empty library. */
  fitShare: number | null;
}

/** Optional subscription config that tunes a follow; missing keeps today's behaviour.
 *  Honoured by `feeds.preview` and by every check. */
export interface FollowTuning {
  /** A person: only as first or last author. */
  position?: "first" | "last" | "any";
  /** A journal: research articles only (OpenAlex type:article). */
  articlesOnly?: boolean;
  /** Words (an OpenAlex search): in titles, titles and abstracts, or the full text. */
  fields?: "title" | "abstract" | "fulltext";
  /** Any kind: only what fits the library is delivered (the preview scales its weeks by fitShare). */
  onlyFits?: boolean;
}
