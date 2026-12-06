// The Inbox's model (InboxPage.tsx): an item's kind, date, signal and "fits your library", how
// the list is ordered and headed (Best first, Newest by day, by where it came from), where Add
// to library puts things (asked the first time, then remembered) and the adds counted per follow
// for rule offers. No React state lives here; the page and its parts share these helpers.
import type { IconName } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { itemTypeIcon } from "./type-icons";
import type { InboxItem, InboxWork } from "./inbox-events";
import type { FeedsInbox, Subscription } from "../../org.key.feeds/ui/api";
import type { SourceCandidate } from "./source-move";
import type { ListWork } from "./source-list";

/** How an item fits the library (kernel, crates/key-store inbox.rs): what of the library it
 *  cites, the authors it shares, the topics it matches. Missing on older kernels. */
export type { InboxFit } from "./inbox-events";
export const fitOf = (item: InboxItem) => item.fit ?? null;
export const fits = (item: InboxItem) => (fitOf(item)?.score ?? 0) > 0;

export type View = "unread" | "saved" | "dismissed" | "all";
export const VIEW_LABEL: Record<View, string> = { unread: "New", saved: "Later", dismissed: "Done", all: "All" };
/** Best first (fit, then date), Newest by day, by where it came from, or newest without headings. */
export type Order = "best" | "newest" | "from" | "plain";
export const ORDER_LABEL: Record<Order, string> = { best: "Best first", newest: "Newest", from: "By where it came from", plain: "Newest, no headings" };
export const ORDER_HINT: Record<Order, string> = { best: "Fits your library first", newest: "By day", from: "Grouped by follow", plain: "One list" };

/** The Inbox's extra seam parts (contract 5): the follows worker adds them to `org.key.feeds.inbox`. */
export type FeedsInboxPlus = Omit<FeedsInbox, "FollowHeader" | "FollowField"> & Partial<Pick<FeedsInbox, "FollowHeader" | "FollowField">>;

export function byline(authors?: string[]) {
  const list = (authors ?? []).filter(Boolean);
  if (list.length <= 3) return list.join(", ");
  return `${list.slice(0, 3).join(", ")} et al.`;
}
export const atOf = (item: InboxItem) => {
  const date = item.published ?? item.work.published;
  const at = date ? Date.parse(date) : NaN;
  return Number.isNaN(at) ? (item.origin?.at ?? item.foundAt) : at;
};
/** Short: "3 h", "Yesterday", "Tue", "4 Dec". */
export function when(item: InboxItem) {
  const at = item.origin?.at ?? item.foundAt;
  if (!at) return "";
  const hours = (Date.now() - at) / 3_600_000;
  if (hours < 1) return "Now";
  if (hours < 20) return `${Math.round(hours)} h`;
  if (hours < 44) return "Yesterday";
  if (hours < 6 * 24) return new Date(at).toLocaleDateString(undefined, { weekday: "short" });
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: Date.now() - at > 300 * 86_400_000 ? "numeric" : undefined });
}
export function published(item: InboxItem) {
  const date = item.published ?? item.work.published;
  const at = date ? Date.parse(date) : NaN;
  if (Number.isNaN(at)) return item.work.year ? String(item.work.year) : "";
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
export function dayOf(at: number) {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return day.toLocaleDateString(undefined, { weekday: "long" });
  return day.toLocaleDateString(undefined, { day: "numeric", month: "long", year: days > 300 ? "numeric" : undefined });
}

/** The kind badge: its tone (reference-library.css's kinds), glyph and words. */
export type Kind = { kind: string; icon: IconName; label: string };
export function kindOf(work: InboxWork): Kind {
  const type = (work.type ?? "").toLowerCase();
  if (/preprint|posted|working|report/.test(type) || work.ids?.arxiv) return { kind: "pdf", icon: "preprint", label: /working|report/.test(type) ? "Working paper" : "Preprint" };
  if (/book/.test(type)) return { kind: "audio", icon: type.includes("chapter") ? "bookChapter" : "book", label: type.includes("chapter") ? "Book chapter" : "Book" };
  if (/dataset/.test(type)) return { kind: "image", icon: "dataset", label: "Dataset" };
  if (!work.doi && !work.ids?.openalex && work.landingUrl) return { kind: "web", icon: "globe", label: "Web page" };
  return { kind: "reference", icon: itemTypeIcon(type) ?? "article", label: /review/.test(type) ? "Review" : "Journal article" };
}

export const savedFrom = (item: InboxItem) =>
  item.origin ? `You saved it from ${item.origin.label || "elsewhere in Key"}${item.origin.at ? ` on ${new Date(item.origin.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}.` : "";
export const fromOf = (item: InboxItem) => (item.origin ? "Saved by you" : (item.subscriptions[0] ?? "Elsewhere"));
/** "You kept 2 of the last 40": a follow's last 30 days as the kernel counts them (kept = added
 *  to the library); empty when nothing arrived or the kernel does not say. */
export function keptLine(follow?: Subscription) {
  const r = follow?.recent;
  return r && r.arrived > 0 ? `You kept ${r.kept.toLocaleString()} of the last ${r.arrived.toLocaleString()}.` : "";
}
/** Whether to offer "Check less often": a follow you rarely keep from (under one in ten of at
 *  least ten in 30 days); without the kernel's count, any low-signal batch qualifies. */
export function rarelyKept(follow?: Subscription) {
  const r = follow?.recent;
  return !r || (r.arrived >= 10 && r.kept / r.arrived < 0.1);
}

/** The follow an item came from (its first sender), if it is followed still. */
export const followOf = (item: InboxItem, subs: Subscription[]) => subs.find((s) => item.subscriptionIds.includes(s.id));

/** The first thing that ties it to the library, for a row's signal line. */
export function fitLine(item: InboxItem): { icon: IconName; text: string } | null {
  const fit = fitOf(item);
  if (!fit) return null;
  if (fit.cites.length) return { icon: "cites", text: fit.cites.length > 1 ? `Cites ${fit.cites.length} of your sources` : `Cites ${shortTitle(fit.cites[0].title)}` };
  if (fit.authors.length) return { icon: "person", text: `${fit.authors[0]}${fit.authors.length > 1 ? ` and ${fit.authors.length - 1} more` : ""} in your library` };
  if (fit.topics.length) return { icon: "topic", text: `Matches ${fit.topics.slice(0, 2).join(", ")}` };
  return null;
}
const shortTitle = (title: string) => (title.length > 48 ? `${title.slice(0, 46).trimEnd()}…` : title);

/** The words to mark in an abstract: the topics it matched and what a search alert searches for. */
export function termsOf(item: InboxItem, subs: Subscription[]): string[] {
  const terms = [...(fitOf(item)?.topics ?? [])];
  const follow = followOf(item, subs);
  const query = follow && typeof follow.config.query === "string" ? follow.config.query : "";
  for (const phrase of query.match(/"[^"]+"|[^\s"()]+/g) ?? []) {
    const word = phrase.replace(/"/g, "").trim();
    if (word.length > 3 && !/^(and|or|not)$/i.test(word)) terms.push(word);
  }
  return [...new Set(terms.map((t) => t.toLowerCase()))].filter(Boolean).slice(0, 12);
}
/** The text split at the terms, for <mark>. */
export function markParts(text: string, terms: string[]): { text: string; mark: boolean }[] {
  if (!terms.length) return [{ text, mark: false }];
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length);
  const re = new RegExp(`(${escaped.join("|")})`, "gi");
  return text.split(re).filter(Boolean).map((part, i) => ({ text: part, mark: i % 2 === 1 || terms.includes(part.toLowerCase()) }));
}

/** Ordered and headed: the headings by the row they come before. */
export function arrange(items: InboxItem[], order: Order): { items: InboxItem[]; heads: Map<string, string> } {
  const heads = new Map<string, string>();
  if (order === "best") {
    const anyFit = items.some((i) => fitOf(i));
    const sorted = [...items].sort((a, b) => (fitOf(b)?.score ?? 0) - (fitOf(a)?.score ?? 0) || atOf(b) - atOf(a));
    if (!anyFit) return { items: sorted, heads };
    const fit = sorted.filter(fits);
    const rest = sorted.filter((i) => !fits(i));
    if (fit.length) heads.set(fit[0].id, `Fits your library · ${fit.length}`);
    if (rest.length && fit.length) heads.set(rest[0].id, `Everything else new · ${rest.length}`);
    return { items: [...fit, ...rest], heads };
  }
  if (order === "plain") return { items, heads };
  const key = order === "newest" ? (i: InboxItem) => dayOf(i.origin?.at ?? i.foundAt) : fromOf;
  const groups = new Map<string, InboxItem[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  for (const [label, members] of groups) heads.set(members[0].id, `${label} · ${members.length}`);
  return { items: [...groups.values()].flat(), heads };
}

/** The item's whole record and its work as the feed describes it: both go to the library. */
export const inboxCandidate = (item: InboxItem): SourceCandidate => {
  const { record, ...work } = item.work as InboxWork & { record?: SourceCandidate };
  return { ...(record ?? {}), work: work as unknown as Record<string, unknown> };
};
export const listWork = (item: InboxItem): ListWork => ({
  title: item.work.title,
  byline: byline(item.work.authors),
  year: item.work.year ?? null,
  container: item.work.venue ?? null,
  doi: item.work.doi ?? null,
  openalexId: item.work.ids?.openalex ?? null,
  matchedSourceId: item.inLibrary ? (item.sourceId ?? null) : null,
  text: null,
  abstract: item.work.abstract ?? null,
  url: item.work.landingUrl ?? null,
  authors: item.work.authors ?? null,
});
/** The library source an item is (inLibrary is the source's id, or "added" just after adding). */
export const sourceOf = (item: InboxItem) => item.sourceId ?? (item.inLibrary && item.inLibrary !== "added" ? item.inLibrary : null);

// Per-viewer memory (localStorage): where Add puts things, the order, adds per follow.
const read = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* per-viewer convenience only */
  }
};

/** Where Add to library puts things: chosen the first time, then remembered. */
export type Destination = { collections: string[]; names: string[] };
export const readDestination = (workspaceId: string) => read<Destination | null>(`key.inbox.addTo:${workspaceId}`, null);
export const writeDestination = (workspaceId: string, d: Destination | null) => write(`key.inbox.addTo:${workspaceId}`, d);
export const destinationLabel = (d: Destination) => (d.names.length === 0 ? "Library" : d.names.length === 1 ? d.names[0] : `${d.names.length} collections`);

export function readOrder(): Order {
  const saved = read<string | null>("key.inbox.order", null);
  if (saved === "best" || saved === "newest" || saved === "from" || saved === "plain") return saved;
  // The grouping chosen before (by day, by where it came from, none) carries over.
  try {
    const old = localStorage.getItem("key.inbox.group");
    if (old === "day") return "newest";
    if (old === "from") return "from";
    if (old === "none") return "plain";
  } catch {
    /* fall through */
  }
  return "best";
}
export const writeOrder = (order: Order) => write("key.inbox.order", order);

/** Adds from one follow into one collection, for the rule offer ("send its new items there"). */
type Adds = { by: Record<string, Record<string, number>>; offered: string[] };
const addsKey = (workspaceId: string) => `key.inbox.adds:${workspaceId}`;
export const readAdds = (workspaceId: string) => read<Adds>(addsKey(workspaceId), { by: {}, offered: [] });
export function countAdds(workspaceId: string, subscriptionIds: string[], collection: string, by: number) {
  const adds = readAdds(workspaceId);
  for (const id of subscriptionIds) {
    const row = (adds.by[id] ??= {});
    row[collection] = Math.max(0, (row[collection] ?? 0) + by);
  }
  write(addsKey(workspaceId), adds);
}
export function markOffered(workspaceId: string, subscriptionId: string, offered: boolean) {
  const adds = readAdds(workspaceId);
  adds.offered = offered ? [...new Set([...adds.offered, subscriptionId])] : adds.offered.filter((id) => id !== subscriptionId);
  write(addsKey(workspaceId), adds);
}
/** How many adds make an offer. */
export const OFFER_AFTER = 2;
