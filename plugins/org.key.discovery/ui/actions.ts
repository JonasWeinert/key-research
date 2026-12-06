// The discovery map's calls, all typed actions the kernel decides: the network (this plugin's
// `library.source.network`), the library's sources, properties and tags it colours by, reviews
// and reading lists to add to, and the feeds a watched map follows. Each is refused while the
// plugin that owns it is off; the map says so instead of failing quietly.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { Direction, Network, SourceDetails } from "./model";

const call = <T>(name: string, params: Record<string, unknown>) => bridge().action<T>(name, params);

export interface NetworkQuery {
  seeds: string[];
  depth: 1 | 2;
  direction: Direction;
  limit: number;
}

export const loadNetwork = (workspaceId: string, q: NetworkQuery) => call<Network>("library.source.network", { workspaceId, seeds: q.seeds, depth: q.depth, direction: q.direction, limit: q.limit });

type Listed = { id: string; title?: string; tags?: string[]; properties?: Record<string, unknown> };

/** The library's tags and properties for the works it has, by source id. */
export async function loadDetails(workspaceId: string, ids: string[]): Promise<Map<string, SourceDetails>> {
  const out = new Map<string, SourceDetails>();
  if (!ids.length) return out;
  for (let at = 0; at < ids.length; at += 200) {
    const chunk = ids.slice(at, at + 200);
    const page = await call<{ items: Listed[] }>("library.source.list", { workspaceId, ids: chunk, scope: "all", limit: chunk.length, offset: 0 });
    for (const s of page?.items ?? []) out.set(s.id, { tags: s.tags ?? [], properties: s.properties ?? {} });
  }
  return out;
}

export interface PropertyDefinition {
  name: string;
  type?: string;
  options?: string[];
}
export const loadProperties = (workspaceId: string) => call<PropertyDefinition[]>("library.property.list", { workspaceId }).then((p) => p ?? []);

/** Sources whose title has these words (the empty map's way to pick where to start). */
export const findSources = (workspaceId: string, text: string) => call<{ items: Listed[] }>("library.source.list", { workspaceId, text, scope: "all", limit: 8, offset: 0 }).then((p) => p?.items ?? []);

export interface ReviewSummary {
  id: string;
  title: string;
}
export const listReviews = (workspaceId: string) => call<ReviewSummary[]>("review.list", { workspaceId }).then((r) => r ?? []);
export const addSourcesToReview = (workspaceId: string, reviewId: string, sourceIds: string[]) => call("review.records.addFromLibrary", { workspaceId, reviewId, sourceIds, label: "Discovery map" });
export const addRecordsToReview = (workspaceId: string, reviewId: string, records: Record<string, unknown>[]) =>
  call("review.records.add", { workspaceId, reviewId, records, label: "Discovery map", kind: "citations" });

export interface ReadingListSummary {
  id: string;
  name: string;
  count: number;
}
export const listReadingLists = (workspaceId: string) => call<{ lists: ReadingListSummary[] }>("reading.list.list", { workspaceId }).then((r) => r?.lists ?? []);

export interface Subscription {
  id: string;
  kind: string;
  title: string;
  config: Record<string, unknown>;
  lastError?: string | null;
  checkedAt?: number | null;
}
export type WatchKind = "citing" | "related";
export const findSubscription = (workspaceId: string, kind: WatchKind, openalexIds: string[]) => call<Subscription | null>("feeds.subscription.find", { workspaceId, kind, config: { openalexIds } });
export const subscribe = (workspaceId: string, kind: WatchKind, title: string, config: Record<string, unknown>) =>
  call<{ subscription: Subscription; added: number; existed: boolean; error?: string | null }>("feeds.subscribe", { workspaceId, kind, title, config });
export const updateSubscription = (workspaceId: string, id: string, config: Record<string, unknown>) => call<Subscription>("feeds.subscription.update", { workspaceId, id, config });
export const unsubscribe = (workspaceId: string, id: string) => call("feeds.unsubscribe", { workspaceId, id });
