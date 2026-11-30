// What org.key.feeds offers other plugins' UI, through renderer seams (contributions/seams.ts).
// Consumers import these types only (`import type`), never the package's modules.
import type { ComponentType } from "react";
import type { IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { FeedItem, FeedKind, Subscription } from "./feeds-ui";

export type { FeedItem, FeedKind, FeedWork, ItemPage, Subscription } from "./feeds-ui";

/** `org.key.feeds.follow`: "Follow" and "Alert me" where following is natural. */
export interface FeedsFollow {
  follow(invoke: Invoke, workspaceId: string, kind: FeedKind, title: string, config: Record<string, unknown>): Promise<Subscription>;
  FollowButton: ComponentType<{ invoke: Invoke; workspaceId: string; kind: FeedKind; title: string; config: Record<string, unknown> | null; label?: string; following?: string; hint?: string }>;
}

/** `org.key.feeds.inbox`: what the Inbox shows of feeds (filters by feed, why an item came,
 *  checking now and managing what is followed). */
export interface FeedsInbox {
  kindLabel: Record<FeedKind, string>;
  kindIcon: Record<FeedKind, IconName>;
  whyHere(item: FeedItem, subscriptions: Subscription[]): string;
  ManageSheet: ComponentType<{ invoke: Invoke; workspaceId: string; onClose: () => void }>;
}
