// Feeds' typed actions (manifest.json `contributes.actions`), as the renderer calls them: the
// kernel decides each one (refused while feeds is off) and routes it to the workspace host. No
// raw `feeds_*` host call is made from the renderer. Reads of the library feeds needs (its
// collections, the Inbox's counts) are the library's typed actions and seams.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { Collection } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { ActionTransportOptions } from "../../../apps/key-office/apps/key/src/shared/actions";
import type { FeedKind, Subscription } from "./feeds-ui";
import type { JournalFeedsRefresh, JournalFeedsStatus } from "./api";

export interface Retention {
  unreadDays: number;
  readDays: number;
  dismissedDays: number;
}
type Config = Record<string, unknown> | null;
type Followed = { subscription: Subscription; added: number; existed: boolean; error?: string | null };
type Empty = Record<string, never>;

export interface FeedsActionContract {
  "feeds.subscription.list": [Empty, Subscription[]];
  "feeds.subscription.find": [{ kind: FeedKind; config: Config }, Subscription | null];
  "feeds.subscribe": [{ kind: FeedKind; title?: string | null; config: Config; intervalMinutes?: number | null }, Followed];
  "feeds.subscription.update": [{ id: string; title?: string | null; config?: Config; intervalMinutes?: number | null; paused?: boolean | null }, Subscription];
  "feeds.unsubscribe": [{ id: string }, boolean];
  "feeds.refresh": [{ id: string | null }, { added: number; errors: { id: string; title: string; error: string }[]; checked: number }];
  "feeds.suggest": [{ query: string }, unknown];
  "feeds.fromLibrary": [Empty, unknown];
  "feeds.preview": [{ kind: FeedKind; config: Config }, unknown];
  "feeds.arxivCategories": [Empty, { code: string; name: string; url: string }[]];
  "feeds.opml.export": [{ path: string | null; ids?: string[] | null }, { count: number; path?: string; text?: string }];
  "feeds.opml.import": [{ path?: string | null; text?: string | null }, { added: number; existing: number }];
  "feeds.retention.get": [Empty, Retention];
  "feeds.retention.set": [{ set: Retention }, Retention];
  "feeds.journalFeeds.refresh": [Empty, JournalFeedsRefresh];
  "feeds.journalFeeds.status": [Empty, JournalFeedsStatus];
  "feeds.journalFeed.use": [{ id: string; use: "openalex" | "feed" }, { subscription: Subscription | null; found: boolean }];
}

type Params<K extends keyof FeedsActionContract> = { workspaceId: string } & (FeedsActionContract[K][0] extends Empty ? object : FeedsActionContract[K][0]);
export function feedsAction<K extends keyof FeedsActionContract>(name: K, params: Params<K>, options?: ActionTransportOptions): Promise<FeedsActionContract[K][1]> {
  return bridge().action(name, params as Record<string, unknown>, options);
}

/** The workspace's collections (the library's `library.collection.list`), for "also add to". */
export const workspaceCollections = (workspaceId: string) => bridge().action<Collection[]>("library.collection.list", { workspaceId });
