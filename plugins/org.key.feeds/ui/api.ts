// What org.key.feeds offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules.
import type { ComponentType } from "react";
import type { IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { InboxItem } from "../../../apps/key-office/apps/key/src/renderer/inbox-events";
import type { FeedKind, Subscription } from "./feeds-ui";

export type { FeedKind, FeedWork, Subscription } from "./feeds-ui";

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
  ManageSheet: ComponentType<{ workspaceId: string; onClose: () => void }>;
}
