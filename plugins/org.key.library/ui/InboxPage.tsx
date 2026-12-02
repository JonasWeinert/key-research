import { useNavigation } from "../../../apps/key-office/apps/key/src/renderer/commands/useNavigation";
// The Inbox (the library's): works the user saved with Add to Inbox, and what the feeds and
// alerts they follow delivered (org.key.feeds, through its seam when it is on), newest first, in the shared source row. Triage from the keyboard: j/k or the arrows
// move, a adds to the library (asking where, as every add does, then Find PDF when that is
// on), e or ⌫ dismisses, s saves for later, u marks unread, o opens the work's page beside
// the Inbox. Rows select as the library's do (list-selection.ts): ⌘-click picks one, ⇧-click a
// range, ⇧↑/⇧↓ extend, ⌘A all, x picks the row the keyboard is on, a context menu acts on
// them; s, e and u act on all of them. Two or more picked open the selection panel beside the
// list (SelectionPanel mode="inbox": their overview, Add to library and every bulk action).
// Filters pick a feed, a kind or what the user saved; items group by day or by where they
// came from, and each says why it is here. "Feeds & alerts…" manages what is followed.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { SegmentedTabs } from "@key-reader/ui/SegmentedTabs";
import { OverflowItem, OverflowToolbar } from "@key/design-system/overflow";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { inboxChanged as feedsChanged, markInboxSeen, onInboxChanged as onFeedsChanged, type InboxItem, type InboxItemPage, type InboxWork } from "./inbox-events";
import { libraryAction } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
// Feeds (org.key.feeds) delivers into the Inbox; what it shows here comes through its seam.
import type { FeedKind, FeedsInbox, Subscription } from "../../org.key.feeds/ui/api";
import type { SourceCandidate } from "./source-move";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { openItemAt, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { followQuickLook, quickLookEntry, toggleQuickLookEntry, type LookEntry } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { type Invoke, type Source } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { addFromSource } from "./add-from-source";
import { onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { SourceListItem, type ListWork } from "./source-list";
import { clickSelection, moveSelection, selectAllRows, selectionIds, type ListSelection } from "../../../apps/key-office/apps/key/src/renderer/list-selection";
import SelectionPanel from "./SelectionPanel";
import { copyWorkBibtex, copyWorkReferences, openWorkPages, type Triage } from "./selection-inbox";
import { selectionActionsFor } from "../../../apps/key-office/apps/key/src/renderer/selection-actions";
import "./inbox.css";
import { EmptyState, Explain, FirstUseTip, Hint } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";

type View = "unread" | "all" | "saved";
type Grouping = "none" | "day" | "from";
type Filter = { subscriptionId?: string; kind?: FeedKind; savedByYou?: boolean };
const PAGE = 100;
/** The list keeps at least this much beside the panel; narrower, the panel floats over it. */
const MIN_LIST = 420;
/** The library's details panel width (the same panel here). */
const panelWidth = () => {
  try {
    return Number(localStorage.getItem("key.library.inspectorWidth")) || 440;
  } catch {
    return 440;
  }
};
const GROUP_LABEL: Record<Grouping, string> = { none: "No grouping", day: "By day", from: "By where it came from" };

function byline(authors?: string[]) {
  const list = (authors ?? []).filter(Boolean);
  if (list.length <= 3) return list.join(", ");
  return `${list.slice(0, 3).join(", ")} et al.`;
}
function when(item: InboxItem) {
  const date = item.published ?? item.work.published;
  if (!date) return "";
  const at = Date.parse(date);
  if (Number.isNaN(at)) return "";
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: Date.now() - at > 300 * 86_400_000 ? "numeric" : undefined });
}
function dayOf(at: number) {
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
/** A work the user saved, and where from (the part of "why here" the Inbox knows itself). */
const savedFrom = (item: InboxItem) =>
  item.origin ? `You saved it from ${item.origin.label || "elsewhere in Key"}${item.origin.at ? ` on ${new Date(item.origin.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}.` : "";
const fromOf = (item: InboxItem) => (item.origin ? "Saved by you" : (item.subscriptions[0] ?? "Elsewhere"));
/** The item's whole record (what it was saved to the Inbox with) and its work as the feed
 *  describes it: both go to the library with it (source-move.ts). */
const inboxCandidate = (item: InboxItem): SourceCandidate => {
  const { record, ...work } = item.work as InboxWork & { record?: SourceCandidate };
  return { ...(record ?? {}), work: work as unknown as Record<string, unknown> };
};
const listWork = (item: InboxItem): ListWork => ({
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
const readGrouping = (): Grouping => {
  try {
    const v = localStorage.getItem("key.inbox.group");
    return v === "day" || v === "from" ? v : "none";
  } catch {
    return "none";
  }
};

export default function InboxPage({ invoke, workspaceId, viewId, active }: { invoke: Invoke; workspaceId: string; viewId?: string; active?: boolean }) {
  const [view, setView] = useState<View>("unread");
  const [filter, setFilter] = useState<Filter>({});
  const [grouping, setGrouping] = useState<Grouping>(readGrouping);
  const [page, setPage] = useState<InboxItemPage>();
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const feeds = useSeam<FeedsInbox>("org.key.feeds.inbox");
  /** Why an item is here: feeds says for what it brought; a work saved by the user says where from. */
  const whyHere = (item: InboxItem, subs: Subscription[]) => (feeds ? feeds.whyHere(item, subs) : savedFrom(item));
  const [sel, setSel] = useState<ListSelection>({ selected: new Set() });
  const picked = sel.selected;
  const setPicked = (selected: Set<string>) => setSel((s) => ({ ...s, selected }));
  // Where the keyboard was, for when that row leaves the list (dismissed).
  const lastIndex = useRef(0);
  const panelActions = useRef<{ add?: () => void }>(undefined);
  const [row, setRow] = useState<{ x: number; y: number; ids: string[] }>();
  const shell = useRef<HTMLDivElement>(null);
  const [shellWidth, setShellWidth] = useState(0);
  useLayoutEffect(() => {
    const el = shell.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setShellWidth(el.clientWidth));
    observer.observe(el);
    setShellWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);
  const [managing, setManaging] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; which: "filter" | "group"; anchor: Element }>();
  const list = useRef<HTMLUListElement>(null);
  const shown = useRef(active);
  shown.current = active;
  // Items acted on stay where they are until the list is read again (the cursor keeps its place).
  const [gone, setGone] = useState<Set<string>>(new Set());

  // Read while shown: they stay in the Unread view until another view or filter is chosen.
  const readHere = useRef(new Set<string>());
  useEffect(() => {
    readHere.current = new Set();
    setSel({ selected: new Set() });
  }, [view, filter]);
  const load = useCallback(async () => {
    const [items, subs] = await Promise.all([
      libraryAction("library.inbox.items", { workspaceId, view, subscriptionId: filter.subscriptionId ?? null, kind: filter.kind ?? null, savedByYou: !!filter.savedByYou, limit: PAGE, keep: [...readHere.current] }),
      feeds ? feeds.subscriptions(workspaceId) : Promise.resolve([] as Subscription[]),
    ]);
    setPage(items);
    setSubscriptions(subs);
    setGone(new Set());
    // What is shown while the Inbox is in front has been seen.
    if (shown.current) markInboxSeen(workspaceId);
  }, [workspaceId, view, filter, feeds]);
  useEffect(() => {
    void load().catch(() => {});
  }, [load]);
  useEffect(() => onFeedsChanged(() => void load().catch(() => {})), [load]);
  // A work added elsewhere (or trashed) changes what is "In library".
  useEffect(() => onLibraryChanged(() => void load().catch(() => {})), [load]);
  useEffect(() => {
    if (active) markInboxSeen(workspaceId);
  }, [active, workspaceId]);

  // Grouped (by day or by where it came from), in the order the groups first appear.
  const { items, heads } = useMemo(() => {
    const live = (page?.items ?? []).filter((i) => !gone.has(i.id));
    if (grouping === "none") return { items: live, heads: new Map<string, string>() };
    const key = grouping === "day" ? (i: InboxItem) => dayOf(i.origin?.at ?? i.foundAt) : fromOf;
    const groups = new Map<string, InboxItem[]>();
    for (const item of live) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
    const heads = new Map<string, string>();
    for (const [label, members] of groups) heads.set(members[0].id, `${label} · ${members.length}`);
    return { items: [...groups.values()].flat(), heads };
  }, [page, gone, grouping]);
  const order = useMemo(() => items.map((i) => i.id), [items]);
  const focusIndex = sel.focus ? order.indexOf(sel.focus) : -1;
  const cursor = focusIndex >= 0 ? focusIndex : Math.min(lastIndex.current, Math.max(0, items.length - 1));
  if (focusIndex >= 0) lastIndex.current = focusIndex;
  const current = items[cursor];
  const setCursor = (index: number) => {
    lastIndex.current = index;
    setSel((s) => ({ ...s, focus: undefined }));
  };
  const patch = (ids: string[], change: Partial<InboxItem>) => setPage((p) => p && { ...p, items: p.items.map((i) => (ids.includes(i.id) ? { ...i, ...change } : i)) });

  const set = useCallback(
    (ids: string[], change: { read?: boolean; saved?: boolean; dismissed?: boolean }) => {
      if (change.read || change.saved) ids.forEach((id) => readHere.current.add(id));
      return libraryAction("library.inbox.set", { workspaceId, ids, ...change }).then(() => feedsChanged());
    },
    [workspaceId],
  );
  // Looking at an item a moment reads it.
  useEffect(() => {
    if (!current || current.read) return;
    const timer = setTimeout(() => {
      patch([current.id], { read: true });
      void set([current.id], { read: true }).catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [current, set]);

  // ↑/↓ move as in the library (⇧ extends, else the picks go); j/k only move the keyboard, so
  // rows picked with x stay picked while triaging.
  const move = (by: number, extend = false, keep = false) =>
    setSel((s) => {
      const next = moveSelection({ ...s, focus: current?.id }, order, by, extend);
      return keep && !extend ? { ...next, selected: s.selected } : next;
    });
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[data-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [cursor, items.length]);

  /** The rows an action applies to: those picked, else the one the keyboard is on. */
  const targets = (item?: InboxItem) => {
    const ids = new Set(selectionIds({ ...sel, focus: item?.id ?? current?.id }));
    return items.filter((i) => ids.has(i.id));
  };
  const dismiss = (chosen: InboxItem[]) => {
    if (!chosen.length) return;
    const ids = chosen.map((i) => i.id);
    setGone((g) => new Set([...g, ...ids]));
    setPicked(new Set());
    void set(ids, { dismissed: true })
      .then(() => toast(ids.length > 1 ? `Dismissed ${ids.length}` : "Dismissed", () => void set(ids, { dismissed: false }).then(load)))
      .catch((e) => toast(String(e)));
  };
  const save = (chosen: InboxItem[]) => {
    if (!chosen.length) return;
    const on = chosen.some((i) => !i.saved);
    const ids = chosen.map((i) => i.id);
    patch(ids, { saved: on, read: true });
    void set(ids, { saved: on, read: true }).then(() => toast(on ? (ids.length > 1 ? `Saved ${ids.length} for later` : "Saved for later") : "No longer saved"));
    if (view === "saved" && !on) setGone((g) => new Set([...g, ...ids]));
  };
  const toggleRead = (chosen: InboxItem[]) => {
    if (!chosen.length) return;
    const read = chosen.some((i) => !i.read);
    const ids = chosen.map((i) => i.id);
    patch(ids, { read });
    void set(ids, { read });
  };
  const added = (item: InboxItem, source: Source) => {
    readHere.current.add(item.id);
    patch([item.id], { added: true, read: true, sourceId: source.id, inLibrary: "added" });
    void libraryAction("library.inbox.added", { workspaceId, id: item.id, sourceId: source.id }).then(() => feedsChanged());
  };
  const add = (item: InboxItem, anchor?: Element | null) => {
    if (item.inLibrary) return toast("Already in your library");
    // Saved from a source's references: its collections are offered first.
    void addFromSource(invoke, { workspaceId, sourceId: item.origin?.sourceId ?? null }, { ...listWork(item), url: item.work.landingUrl ?? null, authors: item.work.authors ?? null, pdfUrl: item.work.pdfUrl ?? null, candidate: inboxCandidate(item), from: { kind: "inbox", label: "the Inbox" } }, anchor)
      .then((source) => source && added(item, source))
      .catch((e) => toast(String(e).replace(/^Error: /, "")));
  };
  const open = (item: InboxItem) => {
    const url = item.work.landingUrl || (item.work.doi ? `https://doi.org/${item.work.doi}` : "");
    if (!url) return toast("This item has no page to open");
    patch([item.id], { read: true });
    void set([item.id], { read: true }).catch(() => {});
    void shellUi.openUrl({ url, placement: "split", fromViewId: viewId });
  };
  // Space or ⌘Y: Quick Look on the row, stepping through the Inbox with ↑↓ (the cursor follows).
  const lookEntryOf = (item: InboxItem): LookEntry => ({
    key: `inbox:${item.id}`,
    title: item.work.title,
    work: { ...item.work, kindLabel: item.inLibrary ? "In your library" : "Inbox item", note: whyHere(item, subscriptions) || undefined },
  });
  const lookOptions = () => ({
    entries: items.map(lookEntryOf),
    onMove: (entry: LookEntry) => {
      const id = entry.key.slice("inbox:".length);
      setSel((s) => ({ ...s, focus: id, anchor: s.selected.size ? s.anchor : id }));
      list.current?.querySelector(`[data-selected="true"]`)?.scrollIntoView({ block: "nearest" });
    },
    onOpen: (entry: LookEntry) => {
      const item = items.find((i) => `inbox:${i.id}` === entry.key);
      if (!item) return;
      // inLibrary is the source's id, or "added" just after adding it (its id is then sourceId).
      const id = item.sourceId ?? (item.inLibrary !== "added" ? item.inLibrary : null);
      if (id) openItemAt({ kind: "source", id }, "tab", item.work.title);
      else open(item);
    },
    actions: (entry: LookEntry) => {
      const item = items.find((i) => `inbox:${i.id}` === entry.key);
      if (!item) return [];
      return [
        { id: "add", label: item.inLibrary ? "In your library" : "Add to library…", icon: "plus" as const, shortcut: "a", disabled: !!item.inLibrary, primary: !item.inLibrary, run: (anchor: HTMLElement | null) => add(item, anchor) },
        { id: "save", label: item.saved ? "Saved" : "Save for later", icon: "bookmark" as const, shortcut: "s", run: () => save([item]) },
      ];
    },
  });
  const look = (item: InboxItem | undefined) => {
    if (!item) return;
    toggleQuickLookEntry(lookEntryOf(item), { ...lookOptions(), from: list.current?.querySelector(`[data-selected="true"]`) ?? undefined, origin: list.current });
  };
  // A click on another row while it is open shows that one.
  useEffect(() => {
    if (current && quickLookEntry()?.key.startsWith("inbox:")) followQuickLook(lookEntryOf(current), lookOptions());
  }, [current?.id, items]);
  /** x: picks the row or takes it out of the picks. */
  const pick = (id: string) =>
    setSel((s) => {
      const selected = new Set(s.selected);
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      return { selected, anchor: id, focus: id };
    });
  // A click selects as in the library; ⌘- and ⇧-clicks on the head pick rows (no text selection).
  const select = (i: number, e: MouseEvent) => {
    if (e.button !== 0) return;
    const head = (e.target as HTMLElement).closest(".kx-work-head");
    const modified = e.metaKey || e.ctrlKey || e.shiftKey;
    if (modified && head) e.preventDefault();
    const id = items[i].id;
    // Inside an opened row (its buttons, its abstract) the row only takes the keyboard.
    if (!head && !modified) return setSel((s) => (s.focus === id ? s : { ...s, focus: id, anchor: s.selected.size ? s.anchor : id }));
    setSel((s) => clickSelection({ ...s, focus: current?.id }, order, id, head ? e : { metaKey: false, shiftKey: false, ctrlKey: false }));
  };
  const triage = (ids: string[], change: Triage) => {
    patch(ids, change);
    if (change.dismissed) setGone((g) => new Set([...g, ...ids]));
    return set(ids, change);
  };
  const addedHere = (changes: { itemId: string; sourceId: string | null }[]) => {
    changes.forEach((c) => readHere.current.add(c.itemId));
    const by = new Map(changes.map((c) => [c.itemId, c.sourceId]));
    setPage((p) => p && { ...p, items: p.items.map((i) => (by.has(i.id) ? (by.get(i.id) ? { ...i, added: true, read: true, sourceId: by.get(i.id), inLibrary: i.inLibrary ?? "added" } : { ...i, added: false, sourceId: null, inLibrary: null }) : i)) });
  };
  const copy = (run: () => Promise<string>) => void run().then(toast).catch((e) => toast(String(e).replace(/^Error: /, "")));
  const markAllRead = () => {
    items.forEach((i) => readHere.current.add(i.id));
    markRead();
  };
  const markRead = () =>
    void libraryAction("library.inbox.markRead", { workspaceId, subscriptionId: filter.subscriptionId ?? null, kind: filter.kind ?? null, savedByYou: !!filter.savedByYou }).then((n) => {
      feedsChanged();
      toast(n ? `Marked ${n} as read` : "Nothing unread here");
    });
  const refresh = () => {
    if (!feeds) return;
    setRefreshing(true);
    void feeds
      .checkNow(workspaceId, filter.subscriptionId ?? null)
      .then((r) => {
        feedsChanged();
        toast(r.errors.length ? `${r.errors[0].title}: ${r.errors[0].error}` : r.added ? `${r.added} new ${r.added === 1 ? "item" : "items"}` : "No new items");
      })
      .catch((e) => toast(String(e)))
      .finally(() => setRefreshing(false));
  };

  const keys = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      return setSel((s) => selectAllRows(s, order));
    }
    if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "y") {
      e.preventDefault();
      return look(current);
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const item = current;
    switch (e.key) {
      case "j":
      case "ArrowDown":
        move(1, e.shiftKey, e.key === "j");
        break;
      case "k":
      case "ArrowUp":
        move(-1, e.shiftKey, e.key === "k");
        break;
      case "x":
        if (item) pick(item.id);
        break;
      case "a":
        if (item) add(item, list.current?.querySelector('[data-selected="true"] .kx-work-head'));
        break;
      case "e":
      case "Backspace":
      case "Delete":
        dismiss(targets(item));
        break;
      case "s":
        save(targets(item));
        break;
      case "u":
        toggleRead(targets(item));
        break;
      case "o":
        if (item) open(item);
        break;
      case " ":
        look(item);
        break;
      case "Escape":
        if (!picked.size) return;
        setPicked(new Set());
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  useNavigation(list, { perform(intent) {
    if (intent.type === "move" && ["up", "down"].includes(intent.direction)) { move(intent.direction === "down" ? intent.count : -intent.count, intent.extend, true); return true; }
    if (intent.type === "edge") { move((intent.end ? order.length - 1 : 0) - order.indexOf(current?.id ?? ""), intent.extend); return true; }
    if (intent.type === "open") { if (current) open(current); return true; }
    if (intent.type === "operator" && intent.operator === "delete") { dismiss(targets(current)); return true; }
    if (intent.type === "search") { window.dispatchEvent(new CustomEvent("key:command", { detail: "search" })); return true; }
    return false;
  } });

  const chosen = filter.subscriptionId ? subscriptions.find((s) => s.id === filter.subscriptionId) : undefined;
  const filterLabel = chosen ? chosen.title : filter.savedByYou ? "Saved by you" : filter.kind ? `${feeds?.kindLabel[filter.kind] ?? filter.kind}s` : "Everything";
  const kinds = [...new Set(subscriptions.map((s) => s.kind))];
  const empty = page && !items.length;
  const nothingAtAll = !subscriptions.length && page && !page.total && view !== "saved" && !filter.savedByYou;
  const pickedItems = items.filter((i) => picked.has(i.id));
  const panel = pickedItems.length > 1;
  const width = panelWidth();
  const overlay = panel && shellWidth > 0 && shellWidth - width < MIN_LIST;
  const menuFor = (i: number, e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const id = items[i].id;
    const ids = picked.has(id) ? [...picked] : [id];
    if (!picked.has(id)) setSel({ selected: new Set(), anchor: id, focus: id });
    setRow({ x: e.clientX, y: e.clientY, ids });
  };
  return (
    <div className="kx-inbox-shell" ref={shell} data-modal-view="inbox" data-overlay={overlay || undefined} style={{ "--kx-inspector-width": `${width}px` } as React.CSSProperties}>
    <section className="kx-inbox">
      <header className="kx-inbox-head">
        <div className="kx-inbox-title">
          <h1>Inbox</h1>
          {page && <span className="kx-inbox-count">{page.unread ? `${page.unread.toLocaleString()} unread` : "All read"}</span>}
        </div>
        <OverflowToolbar label="Inbox actions" className="kx-inbox-tools">
          {feeds && (
            <OverflowItem id="check" priority={3} collapse="icon" label="Check now" icon={<Icon name="retry" size={13} />}>
              <button className="kx-page-action" onClick={refresh} disabled={refreshing || !subscriptions.length} title="Check every feed now">
                <Icon name="retry" size={12} /> <span data-ovf-label>{refreshing ? "Checking…" : "Check now"}</span>
              </button>
            </OverflowItem>
          )}
          <OverflowItem id="read" priority={2} collapse="icon" label="Mark all read" icon={<Icon name="check" size={13} />}>
            <button className="kx-page-action" onClick={markAllRead} disabled={!page?.unread} title="Mark all read">
              <Icon name="check" size={12} /> <span data-ovf-label>Mark all read</span>
            </button>
          </OverflowItem>
          {feeds && (
            <OverflowItem id="feeds" priority={1} collapse="icon" label="Feeds & alerts…" icon={<Icon name="feed" size={13} />}>
              <button className="kx-page-action" onClick={() => setManaging(true)} title="Feeds & alerts">
                <Icon name="feed" size={12} /> <span data-ovf-label>Feeds &amp; alerts…</span>
              </button>
            </OverflowItem>
          )}
        </OverflowToolbar>
      </header>
      <OverflowToolbar label="Inbox view" className="kx-inbox-bar">
        <OverflowItem id="views" priority={0} grow minWidth={100} label="Inbox views">
        <SegmentedTabs
          label="Inbox views"
          size="small"
          value={view}
          onChange={(v) => {
            setView(v as View);
            setCursor(0);
          }}
          tabs={[
            { id: "unread", label: "Unread", badge: page?.unread ? page.unread.toLocaleString() : undefined },
            { id: "all", label: "All" },
            { id: "saved", label: "Saved", badge: page?.saved ? page.saved.toLocaleString() : undefined },
          ]}
        />
        </OverflowItem>
        <OverflowItem id="filter" priority={1} collapse="icon" label={`Show: ${filterLabel}`} icon={<Icon name="filter" size={13} />}>
        <button
          className="kx-inbox-filter"
          aria-haspopup="menu"
          aria-label={`Show: ${filterLabel}`}
          aria-expanded={menu?.which === "filter"}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 4, which: "filter", anchor: e.currentTarget });
          }}
        >
          {chosen && feeds ? <Icon name={feeds.kindIcon[chosen.kind]} size={12} /> : <Icon name="filter" size={12} />}
          <span data-ovf-label>{filterLabel}</span>
          <Icon name="chevronDown" size={10} />
        </button>
        </OverflowItem>
        <OverflowItem id="group" priority={2} collapse="icon" label={`Group: ${GROUP_LABEL[grouping]}`} icon={<Icon name="layers" size={13} />}>
        <button
          className="kx-inbox-filter"
          aria-haspopup="menu"
          aria-label={`Group: ${GROUP_LABEL[grouping]}`}
          aria-expanded={menu?.which === "group"}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 4, which: "group", anchor: e.currentTarget });
          }}
        >
          <Icon name="layers" size={12} />
          <span data-ovf-label>{GROUP_LABEL[grouping]}</span>
          <Icon name="chevronDown" size={10} />
        </button>
        </OverflowItem>
        {/* A reminder of the keys, the first to go: "How the Inbox works" says the same. */}
        <OverflowItem id="keys" priority={9} label="Keys" menu={[]} className="kx-inbox-keys-item">
        <span className="kx-inbox-keys" aria-hidden="true">
          <kbd>j</kbd>
          <kbd>k</kbd> move · <kbd>a</kbd> add · <kbd>s</kbd> save · <kbd>e</kbd> dismiss · <kbd>o</kbd> open · <kbd>x</kbd> select
        </span>
        </OverflowItem>
        <OverflowItem id="explain" priority={0} label="How the Inbox works">
        <Explain help="inbox.triage" />
        </OverflowItem>
      </OverflowToolbar>
      {menu?.which === "filter" && (
        <ContextMenu x={menu.x} y={menu.y} anchor={menu.anchor} label="Show items from" onClose={() => setMenu(undefined)}>
          {(close) => {
            const choose = (next: Filter) => () => {
              close();
              setFilter(next);
              setCursor(0);
            };
            return [
              <button key="all" role="menuitemradio" aria-checked={!filter.subscriptionId && !filter.kind && !filter.savedByYou} onClick={choose({})}>
                <Icon name="inbox" size={13} /> Everything
              </button>,
              <button key="mine" role="menuitemradio" aria-checked={!!filter.savedByYou} onClick={choose({ savedByYou: true })}>
                <Icon name="bookmark" size={13} /> Saved by you
              </button>,
              kinds.length > 1 && <hr key="r1" />,
              ...(kinds.length > 1
                ? kinds.map((k) => (
                    <button key={`k:${k}`} role="menuitemradio" aria-checked={filter.kind === k && !filter.subscriptionId} onClick={choose({ kind: k })}>
                      <Icon name={feeds!.kindIcon[k]} size={13} /> {feeds!.kindLabel[k]}s
                    </button>
                  ))
                : []),
              subscriptions.length > 0 && <hr key="r2" />,
              ...subscriptions.map((s) => (
                <button key={s.id} role="menuitemradio" aria-checked={filter.subscriptionId === s.id} onClick={choose({ subscriptionId: s.id })}>
                  <Icon name={feeds!.kindIcon[s.kind]} size={13} /> <span className="kx-inbox-menu-title">{s.title}</span>
                  {s.unread > 0 && <small>{s.unread}</small>}
                </button>
              )),
            ];
          }}
        </ContextMenu>
      )}
      {menu?.which === "group" && (
        <ContextMenu x={menu.x} y={menu.y} anchor={menu.anchor} label="Group items" onClose={() => setMenu(undefined)}>
          {(close) =>
            (Object.keys(GROUP_LABEL) as Grouping[]).map((g) => (
              <button
                key={g}
                role="menuitemradio"
                aria-checked={grouping === g}
                onClick={() => {
                  close();
                  setGrouping(g);
                  setCursor(0);
                  try {
                    localStorage.setItem("key.inbox.group", g);
                  } catch {
                    /* per-viewer convenience only */
                  }
                }}
              >
                {GROUP_LABEL[g]}
              </button>
            ))
          }
        </ContextMenu>
      )}
      {(view === "saved" || filter.savedByYou) && !empty && <Hint help="inbox.saved-by-you" />}
      {nothingAtAll && (
        <EmptyState className="kx-inbox-empty-state" help="empty.inbox" icon="inbox" action={feeds ? { label: "Follow something…", icon: "plus", onClick: () => setManaging(true) } : undefined} learnMore={feeds ? "feeds.what" : undefined} />
      )}
      {!nothingAtAll && empty && (
        <EmptyState className="kx-inbox-empty-state" help={view === "unread" && !filter.savedByYou ? "empty.inbox-caught-up" : view === "saved" || filter.savedByYou ? "empty.inbox-saved" : "empty.inbox-none"} icon={view === "saved" || filter.savedByYou ? "bookmark" : "check"} />
      )}
      {!!items.length && <FirstUseTip help="tip.inbox-keys" anchor=".kx-inbox-keys" />}
      {!!items.length && (
        <ul ref={list} className="kx-work-list kx-inbox-list" tabIndex={0} aria-label="Inbox items" aria-multiselectable onKeyDown={keys} autoFocus data-grouped={grouping !== "none" || undefined}>
          {items.map((item, i) => {
            const why = whyHere(item, subscriptions);
            const row = (
              <SourceListItem
                key={item.id}
                invoke={invoke}
                workspaceId={workspaceId}
                work={listWork(item)}
                inbox={false}
                selected={i === cursor}
                picked={picked.has(item.id)}
                multiSelect
                onSelect={(e) => select(i, e)}
                onContextMenu={(e) => menuFor(i, e)}
                onAdded={(source) => added(item, source)}
                aside={
                  <span className="kx-inbox-aside" title={why}>
                    {picked.has(item.id) && <Icon name="check" size={11} aria-label="Selected" />}
                    {!item.read && <span className="kx-inbox-dot" aria-label="Unread" title="Unread" />}
                    {item.saved && <Icon name="bookmark" size={11} aria-label="Saved" />}
                    <small>{item.origin ? `Saved from ${item.origin.label || "Key"}` : [when(item), grouping === "from" ? "" : item.subscriptions[0]].filter(Boolean).join(" · ")}</small>
                  </span>
                }
                actions={
                  <>
                    {item.work.landingUrl && (
                      <button className="kx-page-action" onClick={() => open(item)} title="Open its page beside the Inbox (o)">
                        <Icon name="globe" size={12} /> Open page
                      </button>
                    )}
                    <button className="kx-page-action" onClick={() => save([item])} title="Save for later (s)">
                      <Icon name="bookmark" size={12} /> {item.saved ? "Saved" : "Save"}
                    </button>
                    <button className="kx-page-action" onClick={() => dismiss([item])} title="Dismiss (e)">
                      <Icon name="close" size={12} /> Dismiss
                    </button>
                    {why && (
                      <p className="kx-inbox-why">
                        <Icon name="info" size={11} /> <span>Why is this here? {why}</span>
                      </p>
                    )}
                  </>
                }
              />
            );
            const head = heads.get(item.id);
            return head ? [<li key={`h:${item.id}`} className="kx-inbox-group" role="presentation">{head}</li>, row] : row;
          })}
        </ul>
      )}
      {page && page.nextOffset !== null && <p className="kx-inbox-more">Showing the newest {items.length} of {page.total.toLocaleString()}.</p>}
      {managing && feeds && <feeds.ManageSheet workspaceId={workspaceId} onClose={() => (setManaging(false), void load())} />}
      {row && (
        <ContextMenu x={row.x} y={row.y} label="Inbox items" onClose={() => setRow(undefined)}>
          {(close) => {
            const chosen = items.filter((i) => row.ids.includes(i.id));
            const many = chosen.length > 1;
            const run = (action: () => void) => () => {
              close();
              action();
            };
            const ctx = { workspaceId, kind: "inbox" as const, sourceIds: chosen.filter((i) => i.inLibrary && i.sourceId).map((i) => i.sourceId!), itemIds: row.ids };
            const one = chosen[0];
            return [
              <button key="add" role="menuitem" disabled={!many && !!one?.inLibrary} onClick={run(() => (many ? panelActions.current?.add?.() : one && add(one)))}>
                <Icon name="plus" size={13} /> {many ? `Add ${chosen.length} to library…` : one?.inLibrary ? "In your library" : "Add to library…"}
              </button>,
              <button key="save" role="menuitem" onClick={run(() => save(chosen))}>
                <Icon name="bookmark" size={13} /> {chosen.some((i) => !i.saved) ? "Save for later" : "Unsave"}
              </button>,
              <button key="read" role="menuitem" onClick={run(() => toggleRead(chosen))}>
                <Icon name="readHalf" size={13} /> {chosen.some((i) => !i.read) ? "Mark read" : "Mark unread"}
              </button>,
              <hr key="r1" />,
              <button key="open" role="menuitem" disabled={!chosen.some((i) => i.work.landingUrl || i.work.doi)} onClick={run(() => (many ? openWorkPages(chosen, viewId) : one && open(one)))}>
                <Icon name="globe" size={13} /> {many ? "Open all in the browser" : "Open page"}
              </button>,
              <button key="cite" role="menuitem" onClick={run(() => copy(() => copyWorkReferences(workspaceId, row.ids)))}>
                <Icon name="quote" size={13} /> {many ? "Copy references" : "Copy reference"}
              </button>,
              <button key="bib" role="menuitem" onClick={run(() => copy(() => copyWorkBibtex(workspaceId, row.ids)))}>
                <Icon name="copy" size={13} /> Copy BibTeX
              </button>,
              ...selectionActionsFor(ctx).map((a) => (
                <button key={a.id} role="menuitem" onClick={run(() => void a.run(ctx))}>
                  <Icon name={a.icon ?? "sparkle"} size={13} /> {a.label}
                </button>
              )),
              <hr key="r2" />,
              <button key="dismiss" role="menuitem" onClick={run(() => dismiss(chosen))}>
                <Icon name="close" size={13} /> {many ? `Dismiss ${chosen.length}` : "Dismiss"}
              </button>,
            ];
          }}
        </ContextMenu>
      )}
    </section>
    {panel && (
      // Two or more picked: their overview and every bulk action, as in the library.
      <aside className="kx-inbox-side" aria-label="Selected works">
        <SelectionPanel
          mode="inbox"
          invoke={invoke}
          workspaceId={workspaceId}
          ids={pickedItems.map((i) => i.id)}
          loaded={pickedItems}
          onTriage={triage}
          onDismiss={dismiss}
          onAdded={addedHere}
          onOpen={(chosen) => openWorkPages(chosen, viewId)}
          onClear={() => setPicked(new Set())}
          actions={panelActions}
        />
      </aside>
    )}
    </div>
  );
}
