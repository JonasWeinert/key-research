import { useNavigation } from "../../../apps/key-office/apps/key/src/renderer/commands/useNavigation";
// The Inbox (the library's): works the user saved with Add to Inbox, and what the feeds and
// alerts they follow delivered (org.key.feeds, through its seam when it is on). A list beside a
// reading pane (inbox-pane.tsx; below about 960px a row opens in place): Best first puts what
// fits the library first (the kernel's fit signal), Newest groups by day. One primary action,
// Add to library, asks where the first time and then remembers (the chevron changes it); Later
// and Done move an item to those views (New, Later, Done). Every action says so with Undo, and
// ⌘Z undoes it too. Keys: j/k or the arrows move, a adds (⌥A asks where), s later, e or ⌫ done,
// u unread, o opens its page beside the Inbox, x picks, Space Quick Look, ⌘A all, ⇧↑/⇧↓ extend,
// r Review, / search. Rows select as the library's do (list-selection.ts); two or more picked
// show the selection panel (SelectionPanel mode="inbox": their overview and every bulk action).
// Brief (inbox-brief.tsx) groups what is new by follow; Review (inbox-review.tsx) is one card
// at a time. The follow shown comes from the sidebar (inbox-follow.ts); a follow's own header
// (its settings) is feeds' `FollowHeader`. After repeated adds from one follow to one collection
// the pane offers to send its new items there (feeds' `autoCollection`).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { SegmentedTabs } from "@key-reader/ui/SegmentedTabs";
import { OverflowItem, OverflowToolbar } from "@key/design-system/overflow";
import { ContextMenu } from "../../../apps/key-office/apps/key/src/renderer/DatabaseView";
import { inboxChanged as feedsChanged, markInboxSeen, onInboxChanged as onFeedsChanged, type InboxItem, type InboxItemPage } from "./inbox-events";
import { libraryAction, type InboxAdded } from "../../../apps/key-office/apps/key/src/renderer/actions-library";
import { useSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
// Feeds (org.key.feeds) delivers into the Inbox; what it shows here comes through its seam.
import type { FeedKind, Subscription } from "../../org.key.feeds/ui/api";
import { Icon } from "../../../apps/key-office/apps/key/src/renderer/icons";
import { openItemAt, toast } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { followQuickLook, quickLookEntry, toggleQuickLookEntry, type LookEntry } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { bridge, type Collection, type Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { chooseCollections } from "./add-from-source";
import { libraryChanged, onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { pdfFinder } from "../../../apps/key-office/apps/key/src/renderer/pdf-finder";
import { clickSelection, moveSelection, selectAllRows, selectionIds, type ListSelection } from "../../../apps/key-office/apps/key/src/renderer/list-selection";
import SelectionPanel from "./SelectionPanel";
import { copyWorkBibtex, copyWorkReferences, openWorkPages, type Triage } from "./selection-inbox";
import { selectionActionsFor } from "../../../apps/key-office/apps/key/src/renderer/selection-actions";
import { EmptyState, Explain, FirstUseTip, Hint } from "../../../apps/key-office/apps/key/src/renderer/explain";
import { shellUi } from "../../../apps/key-office/apps/key/src/renderer/actions-shell";
import { openWorkspaceSettings } from "../../../apps/key-office/apps/key/src/renderer/settings-catalog";
import { setInboxFollow, useInboxFollow } from "./inbox-follow";
import {
  arrange,
  countAdds,
  destinationLabel,
  fitOf,
  fits,
  followOf,
  inboxCandidate,
  listWork,
  markOffered,
  OFFER_AFTER,
  ORDER_HINT,
  ORDER_LABEL,
  readAdds,
  readDestination,
  readOrder,
  savedFrom,
  sourceOf,
  VIEW_LABEL,
  writeDestination,
  writeOrder,
  type Destination,
  type FeedsInboxPlus,
  type Order,
  type View,
} from "./inbox-model";
import { InboxRow, ItemPane, type PaneActions } from "./inbox-pane";
import { BriefView } from "./inbox-brief";
import { ReviewView, type Decision, type ReviewState } from "./inbox-review";
import "./inbox.css";
import "./inbox-page.css";

type Mode = "list" | "brief" | "review";
type Filter = { kind?: FeedKind; savedByYou?: boolean };
type UndoEntry = { key: number; label: string; run: () => void };
type Menu =
  | { which: "filter" | "order" | "more"; anchor: Element }
  | { which: "dest"; anchor: Element; items: InboxItem[] }
  | { which: "row"; x?: number; y?: number; anchor?: Element; ids: string[] };
const PAGE = 100;
/** Narrower than this, rows open in place instead of beside a reading pane. */
const SPLIT_AT = 960;
const WEEK = 7 * 24 * 60;
/** The library's details panel width (the selection panel beside a narrow list). */
const panelWidth = () => {
  try {
    return Number(localStorage.getItem("key.library.inspectorWidth")) || 440;
  } catch {
    return 440;
  }
};
const errorText = (e: unknown) => String(e).replace(/^Error: /, "");
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
let undoKeys = 0;

export default function InboxPage({ invoke, workspaceId, viewId, active }: { invoke: Invoke; workspaceId: string; viewId?: string; active?: boolean }) {
  const [view, setView] = useState<View>("unread");
  const [mode, setMode] = useState<Mode>("list");
  const [review, setReview] = useState<ReviewState | null>(null);
  const [order, setOrder] = useState<Order>(readOrder);
  const [filter, setFilter] = useState<Filter>({});
  const follow = useInboxFollow();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<InboxItemPage>();
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [destination, setDestinationState] = useState<Destination | null>(() => readDestination(workspaceId));
  const setDestination = (d: Destination | null) => {
    setDestinationState(d);
    writeDestination(workspaceId, d);
  };
  const feeds = useSeam<FeedsInboxPlus>("org.key.feeds.inbox");
  /** Why an item is here: feeds says for what it brought; a work saved by the user says where from. */
  const whyHere = (item: InboxItem) => (feeds ? feeds.whyHere(item, subscriptions) : savedFrom(item));
  const [sel, setSel] = useState<ListSelection>({ selected: new Set() });
  const picked = sel.selected;
  const setPicked = (selected: Set<string>) => setSel((s) => ({ ...s, selected }));
  // Where the keyboard was, for when that row leaves the list (done, later).
  const lastIndex = useRef(0);
  const panelActions = useRef<{ add?: () => void }>(undefined);
  const [menu, setMenu] = useState<Menu>();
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
  const [following, setFollowing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [, setOfferTick] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const shown = useRef(active);
  shown.current = active;
  // Items acted on leave the list at once; the list read again brings back what is still here.
  const [gone, setGone] = useState<Set<string>>(new Set());
  const goneAdd = (ids: string[]) => setGone((g) => new Set([...g, ...ids]));
  const goneRemove = (ids: string[]) => setGone((g) => new Set([...g].filter((id) => !ids.includes(id))));

  // Read while shown: they stay in the New view until another view or follow is chosen.
  const readHere = useRef(new Set<string>());
  useEffect(() => {
    readHere.current = new Set();
    setSel({ selected: new Set() });
    lastIndex.current = 0;
  }, [view, filter, follow]);
  // A follow chosen in the sidebar shows its items in the list.
  useEffect(() => {
    if (follow && mode === "review") endReview();
  }, [follow]);
  const subscriptionId = follow && follow !== "fits" ? follow : null;
  const load = useCallback(async () => {
    // `sort` and the "fits" follow are the kernel's fit signal (contract 1).
    const [items, subs] = await Promise.all([
      libraryAction("library.inbox.items", { workspaceId, view, subscriptionId: follow ?? null, kind: filter.kind ?? null, savedByYou: !!filter.savedByYou, limit: PAGE, keep: [...readHere.current], sort: order === "best" ? "best" : "newest" }),
      feeds ? feeds.subscriptions(workspaceId) : Promise.resolve([] as Subscription[]),
    ]);
    setPage(items);
    setSubscriptions(subs);
    setGone(new Set());
    // What is shown while the Inbox is in front has been seen.
    if (shown.current) markInboxSeen(workspaceId);
  }, [workspaceId, view, filter, follow, feeds, order]);
  useEffect(() => {
    void load().catch(() => {});
  }, [load]);
  useEffect(() => onFeedsChanged(() => void load().catch(() => {})), [load]);
  // A work added elsewhere (or trashed) changes what is "In library".
  useEffect(() => onLibraryChanged(() => void load().catch(() => {})), [load]);
  useEffect(() => {
    if (active) markInboxSeen(workspaceId);
  }, [active, workspaceId]);
  // The collections Add can go to; a remembered one that is gone is forgotten.
  const readCollections = useCallback(
    () =>
      void invoke<Collection[]>("store_collections", {}, workspaceId)
        .then((all) => {
          setCollections(all);
          setDestinationState((d) => {
            if (!d || d.collections.every((id) => all.some((c) => c.id === id))) return d;
            const kept = d.collections.filter((id) => all.some((c) => c.id === id));
            const next = { collections: kept, names: kept.map((id) => all.find((c) => c.id === id)!.name) };
            writeDestination(workspaceId, next);
            return next;
          });
        })
        .catch(() => {}),
    [invoke, workspaceId],
  );
  useEffect(() => {
    readCollections();
    return onLibraryChanged(readCollections);
  }, [readCollections]);
  useEffect(() => setDestinationState(readDestination(workspaceId)), [workspaceId]);
  // A follow that is no longer followed: back to everything.
  useEffect(() => {
    if (subscriptionId && page && feeds && subscriptions.length && !subscriptions.some((s) => s.id === subscriptionId)) setInboxFollow(null);
  }, [subscriptionId, subscriptions, page, feeds]);

  // Searched, then ordered and headed (Best first, by day, by where it came from).
  const { items, heads } = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const live = (page?.items ?? []).filter(
      (i) =>
        !gone.has(i.id) &&
        (follow !== "fits" || !fitOf(i) || fits(i)) &&
        (!words.length || words.every((w) => `${i.work.title} ${(i.work.authors ?? []).join(" ")} ${i.work.venue ?? ""} ${i.subscriptions.join(" ")}`.toLowerCase().includes(w))),
    );
    return arrange(live, order);
  }, [page, gone, order, query, follow]);
  const order_ = useMemo(() => items.map((i) => i.id), [items]);
  const focusIndex = sel.focus ? order_.indexOf(sel.focus) : -1;
  const cursor = focusIndex >= 0 ? focusIndex : Math.min(lastIndex.current, Math.max(0, items.length - 1));
  if (focusIndex >= 0) lastIndex.current = focusIndex;
  const current: InboxItem | undefined = items[cursor];
  const setCursor = (index: number) => {
    lastIndex.current = index;
    setSel((s) => ({ ...s, focus: undefined }));
  };
  const patch = (ids: string[], change: Partial<InboxItem>) => setPage((p) => p && { ...p, items: p.items.map((i) => (ids.includes(i.id) ? { ...i, ...change } : i)) });

  const set = useCallback(
    (ids: string[], change: { read?: boolean; saved?: boolean; dismissed?: boolean }) => {
      if (change.read || change.saved || change.dismissed === false) ids.forEach((id) => readHere.current.add(id));
      return libraryAction("library.inbox.set", { workspaceId, ids, ...change }).then(() => feedsChanged());
    },
    [workspaceId],
  );
  // Looking at an item a moment reads it.
  useEffect(() => {
    if (!current || current.read || mode !== "list") return;
    const timer = setTimeout(() => {
      patch([current.id], { read: true });
      void set([current.id], { read: true }).catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [current, set, mode]);

  // Undo: every action says what it did with Undo, and ⌘Z takes back the last one.
  const undoStack = useRef<UndoEntry[]>([]);
  const remember = (label: string, run: () => void): UndoEntry => {
    const entry = { key: ++undoKeys, label, run };
    undoStack.current.push(entry);
    toast(label, () => takeBack(entry));
    return entry;
  };
  const takeBack = (entry: UndoEntry, say = false) => {
    const at = undoStack.current.indexOf(entry);
    if (at < 0) return;
    undoStack.current.splice(at, 1);
    entry.run();
    setReview((r) => r && { ...r, log: r.log.filter((l) => l.key !== entry.key) });
    if (say) toast(`Undone: ${entry.label}`);
  };
  const undoLast = () => {
    const entry = undoStack.current[undoStack.current.length - 1];
    if (!entry) return toast("Nothing to undo");
    takeBack(entry, true);
  };

  // ↑/↓ move as in the library (⇧ extends, else the picks go); j/k only move the keyboard, so
  // rows picked with x stay picked while triaging.
  const move = (by: number, extend = false, keep = false) =>
    setSel((s) => {
      const next = moveSelection({ ...s, focus: current?.id }, order_, by, extend);
      return keep && !extend ? { ...next, selected: s.selected } : next;
    });
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[data-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [cursor, items.length]);

  /** The rows an action applies to: those picked, else the one the keyboard is on. */
  const targets = (item?: InboxItem) => {
    if (item && !picked.has(item.id)) return [item];
    const ids = new Set(selectionIds({ ...sel, focus: item?.id ?? current?.id }));
    return items.filter((i) => ids.has(i.id));
  };

  /** Done: out of New (and Later) into Done. */
  const done = (chosen: InboxItem[]): UndoEntry | undefined => {
    chosen = chosen.filter((i) => !i.dismissed);
    if (!chosen.length) return;
    const ids = chosen.map((i) => i.id);
    patch(ids, { dismissed: true, read: true });
    goneAdd(ids);
    setPicked(new Set());
    void set(ids, { dismissed: true }).catch((e) => toast(errorText(e)));
    return remember(ids.length > 1 ? `${ids.length} done` : "Done", () => {
      patch(ids, { dismissed: false });
      goneRemove(ids);
      void set(ids, { dismissed: false }).then(load);
    });
  };
  /** Not done after all: back to New. */
  const undone = (chosen: InboxItem[]) => {
    const ids = chosen.filter((i) => i.dismissed).map((i) => i.id);
    if (!ids.length) return;
    patch(ids, { dismissed: false });
    if (view === "dismissed") goneAdd(ids);
    void set(ids, { dismissed: false }).catch((e) => toast(errorText(e)));
    return remember(ids.length > 1 ? `${ids.length} back in New` : "Back in New", () => void set(ids, { dismissed: true }).then(load));
  };
  /** Later: kept for later (out of New); on items already kept, back to New. */
  const later = (chosen: InboxItem[]): UndoEntry | undefined => {
    if (!chosen.length) return;
    const on = chosen.some((i) => !i.saved);
    const before = chosen.map((i) => ({ id: i.id, saved: i.saved, read: i.read }));
    const ids = chosen.map((i) => i.id);
    patch(ids, { saved: on, read: true });
    if ((view === "unread" && on) || (view === "saved" && !on)) goneAdd(ids);
    setPicked(new Set());
    void set(ids, { saved: on, read: true }).catch((e) => toast(errorText(e)));
    return remember(on ? (ids.length > 1 ? `${ids.length} kept for later` : "Kept for later") : ids.length > 1 ? `${ids.length} back in New` : "Back in New", () => {
      goneRemove(ids);
      void Promise.all(before.map((b) => set([b.id], { saved: b.saved, read: b.read }))).then(load);
    });
  };
  const toggleRead = (chosen: InboxItem[]) => {
    if (!chosen.length) return;
    const read = chosen.some((i) => !i.read);
    const ids = chosen.map((i) => i.id);
    patch(ids, { read });
    void set(ids, { read });
  };
  /** Items that became sources (from here or the selection panel): they are decided, so Done. */
  const addedHere = (changes: { itemId: string; sourceId: string | null }[]) => {
    changes.forEach((c) => readHere.current.add(c.itemId));
    const by = new Map(changes.map((c) => [c.itemId, c.sourceId]));
    setPage((p) => p && { ...p, items: p.items.map((i) => (by.has(i.id) ? (by.get(i.id) ? { ...i, added: true, read: true, dismissed: true, sourceId: by.get(i.id), inLibrary: i.inLibrary ?? "added" } : { ...i, added: false, dismissed: false, sourceId: null, inLibrary: null }) : i)) });
    const added = changes.filter((c) => c.sourceId).map((c) => c.itemId);
    const taken = changes.filter((c) => !c.sourceId).map((c) => c.itemId);
    if (added.length) void set(added, { dismissed: true, read: true }).catch(() => {});
    if (taken.length) void set(taken, { dismissed: false }).catch(() => {});
  };
  /** Add to library: where it was last added (asked the first time; `ask` asks again). */
  const add = async (chosen: InboxItem[], anchor?: Element | null, where?: Destination | "ask"): Promise<UndoEntry | undefined> => {
    const todo = chosen.filter((i) => !i.inLibrary);
    if (!todo.length) {
      toast(chosen.length > 1 ? "These are in your library already" : "Already in your library");
      return;
    }
    let dest = where && where !== "ask" ? where : destination;
    if (!dest || where === "ask") {
      const one = todo.length === 1 ? todo[0] : null;
      const asked = await chooseCollections(
        invoke,
        { workspaceId, sourceId: one?.origin?.sourceId ?? null },
        one
          ? { ...listWork(one), url: one.work.landingUrl ?? null, authors: one.work.authors ?? null, pdfUrl: one.work.pdfUrl ?? null, candidate: inboxCandidate(one), from: { kind: "inbox", label: "the Inbox" } }
          : { title: plural(todo.length, "work"), byline: "From the Inbox" },
        anchor,
      ).catch((e) => (toast(errorText(e)), null));
      if (!asked) return;
      dest = asked;
    }
    setDestination(dest);
    const ids = todo.map((i) => i.id);
    let answer: InboxAdded;
    try {
      answer = await libraryAction("library.inbox.add", { workspaceId, ids, collections: dest.collections });
    } catch (e) {
      toast(errorText(e));
      return;
    }
    const added = answer.added;
    addedHere([...added, ...answer.skipped.filter((s) => s.sourceId).map((s) => ({ itemId: s.itemId, sourceId: s.sourceId! }))]);
    goneAdd(view === "unread" || view === "saved" ? ids : []);
    setPicked(new Set());
    const single = dest.collections.length === 1 ? dest.collections[0] : null;
    if (single) for (const a of added) countAdds(workspaceId, todo.find((i) => i.id === a.itemId)?.subscriptionIds ?? [], single, 1);
    libraryChanged();
    feedsChanged();
    for (const a of added) void pdfFinder()?.findPdfAfterAdd(invoke, workspaceId, a.sourceId);
    const skipped = answer.skipped.filter((s) => s.reason !== "gone").length;
    if (!added.length) {
      toast(skipped ? "Already in your library" : "Nothing was added");
      return;
    }
    const label = `${added.length > 1 ? `Added ${added.length}` : "Added"} to ${destinationLabel(dest)}${skipped ? ` · ${skipped} already in the library` : ""}${todo.some((i) => i.work.pdfUrl) ? " · finding PDF" : ""}`;
    return remember(label, () => {
      if (single) for (const a of added) countAdds(workspaceId, todo.find((i) => i.id === a.itemId)?.subscriptionIds ?? [], single, -1);
      void libraryAction("library.inbox.addUndo", { workspaceId, added })
        .then(() => {
          addedHere(added.map((a) => ({ itemId: a.itemId, sourceId: null })));
          libraryChanged();
          feedsChanged();
          return load();
        })
        .catch((e) => toast(errorText(e)));
    });
  };
  const open = (item: InboxItem) => {
    const url = item.work.landingUrl || (item.work.doi ? `https://doi.org/${item.work.doi}` : "");
    if (!url) return toast("This item has no page to open");
    patch([item.id], { read: true });
    void set([item.id], { read: true }).catch(() => {});
    void shellUi.openUrl({ url, placement: "split", fromViewId: viewId });
  };
  const openSource = (item: InboxItem) => {
    const id = sourceOf(item);
    if (id) openItemAt({ kind: "source", id }, "tab", item.work.title);
    else open(item);
  };
  // Space or ⌘Y: Quick Look on the row, stepping through the Inbox with ↑↓ (the cursor follows).
  const lookEntryOf = (item: InboxItem): LookEntry => ({
    key: `inbox:${item.id}`,
    title: item.work.title,
    work: { ...item.work, kindLabel: item.inLibrary ? "In your library" : "Inbox item", note: whyHere(item) || undefined },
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
      if (item) openSource(item);
    },
    actions: (entry: LookEntry) => {
      const item = items.find((i) => `inbox:${i.id}` === entry.key);
      if (!item) return [];
      return [
        { id: "add", label: item.inLibrary ? "In your library" : destination ? `Add to ${destinationLabel(destination)}` : "Add to library…", icon: "addToLibrary" as const, shortcut: "a", disabled: !!item.inLibrary, primary: !item.inLibrary, run: (anchor: HTMLElement | null) => void add([item], anchor) },
        { id: "save", label: item.saved ? "Back to New" : "Later", icon: "snooze" as const, shortcut: "s", run: () => void later([item]) },
        { id: "done", label: "Done", icon: "check" as const, shortcut: "e", run: () => void done([item]) },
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
  // A click selects as in the library: ⌘-click picks one, ⇧-click a range.
  const select = (item: InboxItem, e: MouseEvent) => {
    if (e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey) e.preventDefault();
    setSel((s) => clickSelection({ ...s, focus: current?.id }, order_, item.id, e));
  };
  const triage = (ids: string[], change: Triage) => {
    patch(ids, change);
    if (change.dismissed) goneAdd(ids);
    return set(ids, change);
  };
  const copy = (run: () => Promise<string>) => void run().then(toast).catch((e) => toast(errorText(e)));
  const markAllRead = () => {
    items.forEach((i) => readHere.current.add(i.id));
    void libraryAction("library.inbox.markRead", { workspaceId, subscriptionId: follow ?? null, kind: filter.kind ?? null, savedByYou: !!filter.savedByYou }).then((n) => {
      feedsChanged();
      toast(n ? `Marked ${n} as read` : "Nothing unread here");
    });
  };
  const refresh = () => {
    if (!feeds) return;
    setRefreshing(true);
    void feeds
      .checkNow(workspaceId, subscriptionId)
      .then((r) => {
        feedsChanged();
        toast(r.errors.length ? `${r.errors[0].title}: ${r.errors[0].error}` : r.added ? `${r.added} new ${r.added === 1 ? "item" : "items"}` : "No new items");
      })
      .catch((e) => toast(String(e)))
      .finally(() => setRefreshing(false));
  };
  const followSomething = () => (feeds?.FollowField ? setFollowing(true) : setManaging(true));
  /** A follow's setting, through feeds' typed action (refused while feeds is off). */
  const updateFollow = (id: string, change: { config?: Record<string, unknown>; intervalMinutes?: number }) =>
    bridge()
      .action<Subscription>("feeds.subscription.update", { workspaceId, id, ...change })
      .then(() => {
        feedsChanged();
        return load();
      });
  const lessOften = (s: Subscription) => {
    const before = s.intervalMinutes;
    void updateFollow(s.id, { intervalMinutes: WEEK })
      .then(() => remember(`${s.title}: checked weekly from now on`, () => void updateFollow(s.id, { intervalMinutes: before }).catch((e) => toast(errorText(e)))))
      .catch((e) => toast(errorText(e)));
  };

  // Review: one at a time, over what is new in the list (or a Brief section).
  const startReview = (scope?: InboxItem[], label?: string) => {
    const pool = (scope ?? items).filter((i) => !i.dismissed && !i.inLibrary && (view !== "unread" || !i.saved));
    if (!pool.length) return toast("Nothing new to review");
    const name = label ?? `${subscriptionId ? (subscriptions.find((s) => s.id === subscriptionId)?.title ?? "this follow") : follow === "fits" ? "Fits your library" : VIEW_LABEL[view]} · ${ORDER_LABEL[order]}`;
    setReview({ ids: pool.map((i) => i.id), log: [], skipped: [], back: mode === "brief" ? "brief" : "list", label: name });
    setMode("review");
    setPicked(new Set());
    setMenu(undefined);
    requestAnimationFrame(() => shell.current?.focus());
  };
  function endReview() {
    setMode((m) => (m === "review" ? (review?.back ?? "list") : m));
    setReview(null);
    requestAnimationFrame(() => list.current?.focus());
  }
  const queue = useMemo(() => {
    if (!review) return [];
    const decided = new Set(review.log.map((l) => l.id));
    const byId = new Map((page?.items ?? []).map((i) => [i.id, i]));
    return review.ids.filter((id) => !decided.has(id) && !review.skipped.includes(id)).map((id) => byId.get(id)).filter((i): i is InboxItem => !!i && !i.dismissed && !i.inLibrary);
  }, [review, page]);
  const decide = async (what: Decision, item: InboxItem, where?: Destination | "ask", anchor?: Element | null) => {
    const entry = what === "added" ? await add([item], anchor, where) : what === "later" ? later([item]) : done([item]);
    if (!entry) return;
    setReview((r) => r && { ...r, log: [...r.log, { id: item.id, title: item.work.title, what, key: entry.key, undo: () => takeBack(entry) }] });
  };

  // The rule offer: after repeated adds from one follow to one collection, send its new items there.
  const offerFor = (item: InboxItem) => {
    const f = followOf(item, subscriptions);
    const col = destination?.collections.length === 1 ? destination.collections[0] : null;
    if (!f || !col || !feeds || f.config.autoCollection) return null;
    const adds = readAdds(workspaceId);
    const n = adds.by[f.id]?.[col] ?? 0;
    if (n < OFFER_AFTER || adds.offered.includes(f.id)) return null;
    const name = destination!.names[0];
    const accept = () => {
      markOffered(workspaceId, f.id, true);
      const before = f.config;
      void updateFollow(f.id, { config: { ...f.config, autoCollection: col } })
        .then(() => remember(`New items from ${f.title} also go to ${name}`, () => void updateFollow(f.id, { config: before }).catch((e) => toast(errorText(e)))))
        .catch((e) => toast(errorText(e)));
    };
    return (
      <div className="kx-ibx-offer">
        <Icon name="wand" size={14} />
        <span>
          You’ve added {n} from <b>{f.title}</b> to {name}. Add its new items there straight away?
        </span>
        <button className="kx-ibx-btn" data-size="small" onClick={accept}>
          Do that
        </button>
        <button
          className="kx-ibx-btn"
          data-size="small"
          data-quiet
          onClick={() => {
            markOffered(workspaceId, f.id, true);
            setOfferTick((t) => t + 1);
          }}
        >
          Not now
        </button>
      </div>
    );
  };

  const paneActions: PaneActions = {
    add: (item, anchor) => void add(targets(item), anchor),
    choose: (item, anchor) => setMenu({ which: "dest", anchor, items: targets(item) }),
    later: (item) => void later(targets(item)),
    done: (item) => void done(targets(item)),
    undone: (item) => void undone([item]),
    open,
    look,
    menu: (item, anchor) => setMenu({ which: "row", anchor, ids: [item.id] }),
    showFollow: (id) => setInboxFollow(id),
  };

  const keys = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable], [role='menu'], [role='dialog']")) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      return undoLast();
    }
    if (mode === "review") {
      const item = queue[0];
      if (e.metaKey || e.ctrlKey) return;
      if (e.key === "Escape") endReview();
      else if (!item) return;
      else if (e.code === "KeyA" && e.altKey) setMenu({ which: "dest", anchor: target.closest(".kx-ibx-review")?.querySelector(".kx-ibx-split") ?? target, items: [item] });
      else if (e.key === "a") void decide("added", item, undefined, target.closest(".kx-ibx-review")?.querySelector(".kx-ibx-split"));
      else if (e.key === "s") void decide("later", item);
      else if (e.key === "e" || e.key === "Backspace") void decide("done", item);
      else if (e.key === "o") open(item);
      else if (e.key === "ArrowDown" || e.key === "j") setReview((r) => r && { ...r, skipped: [...r.skipped, item.id] });
      else return;
      return e.preventDefault();
    }
    if (target.closest("button") && (e.key === " " || e.key === "Enter")) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      return setSel((s) => selectAllRows(s, order_));
    }
    if (e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "y") {
      e.preventDefault();
      return look(current);
    }
    if (e.metaKey || e.ctrlKey) return;
    const item = current;
    const anchor = () => list.current?.querySelector('[data-selected="true"] .kx-ibx-row-head') ?? shell.current?.querySelector(".kx-ibx-pane .kx-ibx-split");
    if (e.altKey && e.code === "KeyA") {
      if (item) setMenu({ which: "dest", anchor: shell.current?.querySelector(".kx-ibx-pane .kx-ibx-split") ?? anchor() ?? target, items: targets(item) });
      return e.preventDefault();
    }
    if (e.altKey) return;
    switch (e.key) {
      case "j":
      case "ArrowDown":
        if (mode !== "list") return;
        move(1, e.shiftKey, e.key === "j");
        break;
      case "k":
      case "ArrowUp":
        if (mode !== "list") return;
        move(-1, e.shiftKey, e.key === "k");
        break;
      case "x":
        if (item) pick(item.id);
        break;
      case "a":
        if (item) void add(targets(item), anchor());
        break;
      case "e":
      case "Backspace":
      case "Delete":
        done(targets(item));
        break;
      case "s":
        later(targets(item));
        break;
      case "u":
        toggleRead(targets(item));
        break;
      case "o":
        if (item) open(item);
        break;
      case "r":
        startReview(picked.size > 1 ? items.filter((i) => picked.has(i.id)) : undefined);
        break;
      case "/":
        search.current?.focus();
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

  useNavigation(list, {
    perform(intent) {
      if (intent.type === "move" && ["up", "down"].includes(intent.direction)) {
        move(intent.direction === "down" ? intent.count : -intent.count, intent.extend, true);
        return true;
      }
      if (intent.type === "edge") {
        move((intent.end ? order_.length - 1 : 0) - order_.indexOf(current?.id ?? ""), intent.extend);
        return true;
      }
      if (intent.type === "open") {
        if (current) open(current);
        return true;
      }
      if (intent.type === "operator" && intent.operator === "delete") {
        done(targets(current));
        return true;
      }
      if (intent.type === "search") {
        window.dispatchEvent(new CustomEvent("key:command", { detail: "search" }));
        return true;
      }
      return false;
    },
  });

  const chosenFollow = subscriptionId ? subscriptions.find((s) => s.id === subscriptionId) : undefined;
  const filterLabel = filter.savedByYou ? "Saved by you" : filter.kind ? `${feeds?.kindLabel[filter.kind] ?? filter.kind}s` : view === "all" ? "Everything, any state" : "Everything";
  const kinds = [...new Set(subscriptions.map((s) => s.kind))];
  const empty = page && !items.length;
  const nothingAtAll = !subscriptions.length && page && !page.total && view !== "saved" && !filter.savedByYou && !follow;
  const pickedItems = items.filter((i) => picked.has(i.id));
  const many = pickedItems.length > 1;
  const narrow = shellWidth > 0 && shellWidth < SPLIT_AT;
  const width = panelWidth();
  const FollowHeader = subscriptionId ? feeds?.FollowHeader : undefined;
  const FollowField = feeds?.FollowField;
  const title = follow === "fits" ? "Fits your library" : (chosenFollow?.title ?? "Inbox");
  const reviewable = items.filter((i) => !i.dismissed && !i.inLibrary && (view !== "unread" || !i.saved)).length;

  const pane = (item: InboxItem, inline: boolean) => (
    <ItemPane item={item} subs={subscriptions} feeds={feeds} invoke={invoke} workspaceId={workspaceId} destination={destination} actions={paneActions} why={whyHere(item)} offer={offerFor(item)} inline={inline} />
  );
  const selectionPanel = many && (
    <SelectionPanel
      mode="inbox"
      invoke={invoke}
      workspaceId={workspaceId}
      ids={pickedItems.map((i) => i.id)}
      loaded={pickedItems}
      onTriage={triage}
      onDismiss={(chosen) => void done(chosen)}
      onAdded={addedHere}
      onOpen={(chosen) => openWorkPages(chosen, viewId)}
      onClear={() => setPicked(new Set())}
      actions={panelActions}
    />
  );

  const controls = (
    <>
              <label className="kx-ibx-search">
                <Icon name="search" size={13} />
                <input
                  ref={search}
                  type="search"
                  placeholder="Search the Inbox"
                  aria-label="Search the Inbox"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setCursor(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setQuery("");
                    if (e.key === "Escape" || e.key === "Enter") list.current?.focus();
                  }}
                />
              </label>
              <SegmentedTabs
                label="Inbox layout"
                size="small"
                value={mode === "brief" ? "brief" : "list"}
                onChange={(m) => {
                  setMode(m as Mode);
                  if (m === "brief" && view !== "unread") setView("unread");
                }}
                tabs={[
                  { id: "list", label: "List", icon: <Icon name="list" size={12} filled={mode !== "brief"} />, title: "The list beside a reading pane" },
                  { id: "brief", label: "Brief", icon: <Icon name="note" size={12} filled={mode === "brief"} />, title: "What is new, grouped by what you follow" },
                ]}
              />
              <button className="kx-ibx-btn" onClick={() => startReview()} disabled={!reviewable} title="Review one at a time (r)">
                <Icon name="play" size={12} /> Review{reviewable ? ` ${reviewable}` : ""}
              </button>
    </>
  );

  const listBody = (
    <>
      {(view === "saved" || filter.savedByYou) && !empty && <Hint help="inbox.saved-by-you" />}
      {nothingAtAll && FollowField && (
        <div className="kx-ibx-dayone">
          <h3>Follow what matters to your work</h3>
          <p>Journals, people, searches and citations of your own collections. New items arrive here, and Key tells you which of them fit your library.</p>
          <FollowField workspaceId={workspaceId} inline onFollowed={(s) => (void load(), setInboxFollow(s.id))} onClose={() => void load()} />
        </div>
      )}
      {nothingAtAll && !FollowField && (
        <EmptyState className="kx-inbox-empty-state" help="empty.inbox" icon="inbox" action={feeds ? { label: "Follow something…", icon: "plus", onClick: followSomething } : undefined} learnMore={feeds ? "feeds.what" : undefined} />
      )}
      {!nothingAtAll && empty && !query && (
        <EmptyState className="kx-inbox-empty-state" help={view === "unread" && !filter.savedByYou ? "empty.inbox-caught-up" : view === "saved" || filter.savedByYou ? "empty.inbox-saved" : "empty.inbox-none"} icon={view === "saved" || filter.savedByYou ? "snooze" : "check"} />
      )}
      {!nothingAtAll && empty && query && (
        <div className="kx-ibx-caught">
          <h3>Nothing matches</h3>
          <p>Try other words.</p>
        </div>
      )}
      {!!items.length && (
        <ul ref={list} className="kx-inbox-list kx-ibx-list" tabIndex={0} role="listbox" aria-label="Inbox items" aria-multiselectable autoFocus>
          {items.map((item, i) => {
            const head = heads.get(item.id);
            const row = (
              <InboxRow
                key={item.id}
                item={item}
                subs={subscriptions}
                feeds={feeds}
                selected={i === cursor}
                picked={picked.has(item.id)}
                showFrom={!subscriptionId && order !== "from"}
                onMouseDown={(e) => select(item, e)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const ids = picked.has(item.id) ? [...picked] : [item.id];
                  if (!picked.has(item.id)) setSel({ selected: new Set(), anchor: item.id, focus: item.id });
                  setMenu({ which: "row", x: e.clientX, y: e.clientY, ids });
                }}
                onDoubleClick={() => openSource(item)}
              >
                {narrow && i === cursor && !many ? pane(item, true) : null}
              </InboxRow>
            );
            return head ? [
              <li key={`h:${item.id}`} className="kx-ibx-group" role="presentation">
                {head}
              </li>,
              row,
            ] : row;
          })}
        </ul>
      )}
      {page && page.nextOffset !== null && !query && <p className="kx-inbox-more">Showing the first {items.length} of {page.total.toLocaleString()}.</p>}
    </>
  );

  return (
    <div
      className="kx-inbox-shell kx-ibx"
      ref={shell}
      data-modal-view="inbox"
      data-narrow={narrow || undefined}
      data-overlay={(narrow && many) || undefined}
      onKeyDown={keys}
      tabIndex={-1}
      style={{ "--kx-inspector-width": `${width}px` } as React.CSSProperties}
    >
      <section className="kx-inbox kx-ibx-main">
        {FollowHeader && subscriptionId && (
          <FollowHeader
            workspaceId={workspaceId}
            subscriptionId={subscriptionId}
            actions={mode === "review" ? undefined : controls}
            onChanged={(change) => (change?.removed ? setInboxFollow(null) : void load().catch(() => {}))}
          />
        )}
        {mode === "review" && review ? (
          <ReviewView
            review={review}
            queue={queue}
            subs={subscriptions}
            feeds={feeds}
            destination={destination}
            why={whyHere}
            onAdd={(item, anchor) => void decide("added", item, undefined, anchor)}
            onChoose={(item, anchor) => setMenu({ which: "dest", anchor, items: [item] })}
            onLater={(item) => void decide("later", item)}
            onDone={(item) => void decide("done", item)}
            onSkip={(item) => setReview((r) => r && { ...r, skipped: [...r.skipped, item.id] })}
            onUndo={undoLast}
            onUndoAt={(index) => review.log[index]?.undo?.()}
            onOpen={open}
            onEnd={endReview}
          />
        ) : (
          <>
            <header className="kx-inbox-head kx-ibx-head">
              {!FollowHeader && (
                <div className="kx-inbox-title">
                  <h1>{title}</h1>
                  {page && <span className="kx-inbox-count">{follow === "fits" ? "Cites, shares authors with or matches your sources" : page.unread ? `${page.unread.toLocaleString()} unread` : "All read"}</span>}
                </div>
              )}
              <span className="kx-ibx-spring" />
              {!FollowHeader && controls}
              <OverflowToolbar label="Inbox actions" className="kx-inbox-tools">
                {feeds && (
                  <OverflowItem id="check" priority={3} collapse="icon" label="Check now" icon={<Icon name="retry" size={13} />}>
                    <button className="kx-page-action" onClick={refresh} disabled={refreshing || !subscriptions.length} title={subscriptionId ? "Check this follow now" : "Check everything you follow now"}>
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
                  <OverflowItem id="follow" priority={1} collapse="icon" label="Follow something…" icon={<Icon name="plus" size={13} />}>
                    <button className="kx-page-action" onClick={followSomething} title="Follow a journal, a person, a topic, a search or a feed">
                      <Icon name="plus" size={12} /> <span data-ovf-label>Follow something…</span>
                    </button>
                  </OverflowItem>
                )}
                {feeds && (
                  <OverflowItem id="feeds" priority={4} collapse="icon" label="Feeds & alerts…" icon={<Icon name="feed" size={13} />}>
                    <button className="kx-page-action" aria-label="Feeds & alerts…" onClick={() => setManaging(true)} title="Everything you follow, OPML and how long items are kept">
                      <Icon name="feed" size={12} /> <span data-ovf-label>Feeds &amp; alerts…</span>
                    </button>
                  </OverflowItem>
                )}
                <OverflowItem id="settings" priority={5} collapse="icon" label="Inbox settings…" icon={<Icon name="gear" size={13} />}>
                  <button className="kx-page-action" onClick={() => openWorkspaceSettings("feeds", workspaceId)} title="How long Inbox items are kept, and this workspace’s Feeds & alerts settings">
                    <Icon name="gear" size={12} /> <span data-ovf-label>Inbox settings…</span>
                  </button>
                </OverflowItem>
                <OverflowItem id="explain" priority={0} label="How the Inbox works">
                  <Explain help="inbox.triage" />
                </OverflowItem>
              </OverflowToolbar>
            </header>
            <div className="kx-ibx-bar">
              {mode === "list" && (
                <SegmentedTabs
                  label="Inbox views"
                  size="small"
                  value={view === "all" ? undefined : view}
                  onChange={(v) => {
                    setView(v as View);
                    setCursor(0);
                  }}
                  tabs={[
                    { id: "unread", label: "New", badge: page?.unread ? page.unread.toLocaleString() : undefined },
                    { id: "saved", label: "Later", badge: page?.saved ? page.saved.toLocaleString() : undefined },
                    { id: "dismissed", label: "Done" },
                  ]}
                />
              )}
              {mode === "brief" && <span className="kx-ibx-bar-note">What is new, by follow</span>}
              <button className="kx-ibx-dd" aria-haspopup="menu" aria-expanded={menu?.which === "filter"} aria-label={`Show: ${filterLabel}`} onClick={(e) => setMenu({ which: "filter", anchor: e.currentTarget })}>
                <Icon name="filter" size={12} /> <b>{filterLabel}</b> <Icon name="chevronDown" size={10} />
              </button>
              {picked.size > 0 && (
                <>
                  <span className="kx-ibx-dd" data-static>
                    <b>{picked.size} selected</b>
                  </span>
                  <button className="kx-ibx-dd" onClick={() => setPicked(new Set())}>
                    Clear
                  </button>
                </>
              )}
              <span className="kx-ibx-spring" />
              {mode === "list" && (
                <button className="kx-ibx-dd" aria-haspopup="menu" aria-expanded={menu?.which === "order"} aria-label={`Order: ${ORDER_LABEL[order]}`} onClick={(e) => setMenu({ which: "order", anchor: e.currentTarget })}>
                  <Icon name="sort" size={12} /> <b>{ORDER_LABEL[order]}</b> <Icon name="chevronDown" size={10} />
                </button>
              )}
            </div>
            {mode === "brief" ? (
              <BriefView
                items={items.filter((i) => !i.dismissed && !i.saved && !i.inLibrary)}
                subs={subscriptions}
                feeds={feeds}
                cursor={current?.id}
                onOpen={(item) => {
                  setMode("list");
                  setSel({ selected: new Set(), anchor: item.id, focus: item.id });
                }}
                onAdd={(item, anchor) => void add([item], anchor)}
                onLater={(chosen) => void later(chosen)}
                onDone={(chosen) => void done(chosen)}
                onReview={(chosen, label) => startReview(chosen, label)}
                onLessOften={feeds ? lessOften : undefined}
              />
            ) : narrow ? (
              <div className="kx-ibx-scroll">{listBody}</div>
            ) : (
              <div className="kx-ibx-layout">
                <div className="kx-ibx-scroll kx-ibx-listcol">{listBody}</div>
                <div className="kx-ibx-panecol">
                  {many ? (
                    <aside className="kx-inbox-side" aria-label="Selected works">
                      {selectionPanel}
                    </aside>
                  ) : current ? (
                    pane(current, false)
                  ) : (
                    <div className="kx-ibx-caught">
                      <div className="kx-ibx-caught-mark">
                        <Icon name="check" size={18} />
                      </div>
                      <h3>{view === "unread" ? "You’re all caught up" : view === "saved" ? "Nothing for later" : view === "dismissed" ? "Nothing done yet" : "Nothing here"}</h3>
                      <p>{view === "unread" ? "New items from what you follow arrive here." : "Press s on an item to keep it for later."}</p>
                    </div>
                  )}
                </div>
              </div>
            )}
            {!!items.length && mode === "list" && !narrow && <FirstUseTip help="tip.inbox-keys" anchor=".kx-ibx-keyline" />}
          </>
        )}
      </section>
      {narrow && many && (
        // Two or more picked in a narrow pane: their overview and every bulk action, floating.
        <aside className="kx-inbox-side" aria-label="Selected works">
          {selectionPanel}
        </aside>
      )}
      {managing && feeds && <feeds.ManageSheet workspaceId={workspaceId} onClose={() => (setManaging(false), void load())} />}
      {following && FollowField && (
        <FollowField
          workspaceId={workspaceId}
          onFollowed={(s) => {
            void load();
            setInboxFollow(s.id);
          }}
          onClose={() => (setFollowing(false), void load())}
        />
      )}
      {menu?.which === "filter" && (
        <ContextMenu anchor={menu.anchor} label="Show items from" onClose={() => setMenu(undefined)}>
          {(close) => {
            const choose = (next: Filter, nextFollow: string | null = null, nextView?: View) => () => {
              close();
              setFilter(next);
              setInboxFollow(nextFollow);
              if (nextView) setView(nextView);
              else if (view === "all") setView("unread");
              setCursor(0);
            };
            return [
              <button key="all" role="menuitemradio" aria-checked={!follow && !filter.kind && !filter.savedByYou && view !== "all"} onClick={choose({})}>
                <Icon name="inbox" size={13} /> Everything
              </button>,
              <button key="fits" role="menuitemradio" aria-checked={follow === "fits"} onClick={choose({}, "fits")}>
                <Icon name="star" size={13} /> Fits your library
              </button>,
              <button key="mine" role="menuitemradio" aria-checked={!!filter.savedByYou} onClick={choose({ savedByYou: true })}>
                <Icon name="bookmark" size={13} /> Saved by you
              </button>,
              kinds.length > 1 && <hr key="r1" />,
              ...(kinds.length > 1
                ? kinds.map((k) => (
                    <button key={`k:${k}`} role="menuitemradio" aria-checked={filter.kind === k && !follow} onClick={choose({ kind: k })}>
                      <Icon name={feeds!.kindIcon[k]} size={13} /> {feeds!.kindLabel[k]}s
                    </button>
                  ))
                : []),
              subscriptions.length > 0 && <hr key="r2" />,
              ...subscriptions.map((s) => (
                <button key={s.id} role="menuitemradio" aria-checked={follow === s.id} onClick={choose({}, s.id)}>
                  <Icon name={feeds!.kindIcon[s.kind]} size={13} /> <span className="kx-inbox-menu-title">{s.title}</span>
                  {s.unread > 0 && <small>{s.unread}</small>}
                </button>
              )),
              <hr key="r3" />,
              <button key="any" role="menuitemradio" aria-checked={view === "all"} onClick={choose(filter, follow, "all")} title="New, read, later and done together">
                <Icon name="layers" size={13} /> Any state: new, later and done
              </button>,
            ];
          }}
        </ContextMenu>
      )}
      {menu?.which === "order" && (
        <ContextMenu anchor={menu.anchor} label="Order items" onClose={() => setMenu(undefined)}>
          {(close) =>
            (Object.keys(ORDER_LABEL) as Order[]).map((o) => (
              <button
                key={o}
                role="menuitemradio"
                aria-checked={order === o}
                onClick={() => {
                  close();
                  setOrder(o);
                  writeOrder(o);
                  setCursor(0);
                }}
              >
                {ORDER_LABEL[o]} <small>{ORDER_HINT[o]}</small>
              </button>
            ))
          }
        </ContextMenu>
      )}
      {menu?.which === "dest" && (
        <ContextMenu anchor={menu.anchor} label="Add to" onClose={() => setMenu(undefined)}>
          {(close) => {
            const chosen = menu.items;
            const to = (d: Destination | "ask") => () => {
              close();
              if (mode === "review" && chosen.length === 1) void decide("added", chosen[0], d, menu.anchor);
              else void add(chosen, menu.anchor, d);
            };
            const depth = (c: Collection) => {
              let n = 0;
              for (let p = c.parentId; p && n < 6; p = collections.find((x) => x.id === p)?.parentId ?? null) n++;
              return n;
            };
            const one = destination?.collections.length === 1 ? destination.collections[0] : null;
            return [
              <div key="h" className="kx-menu-heading" role="presentation">
                {chosen.length > 1 ? `Add ${chosen.length} to` : "Add to"}
              </div>,
              ...collections.map((c) => (
                <button key={c.id} role="menuitemradio" aria-checked={one === c.id} onClick={to({ collections: [c.id], names: [c.name] })} style={{ paddingLeft: 10 + depth(c) * 12 }}>
                  <Icon name="collection" size={13} /> <span className="kx-inbox-menu-title">{c.name}</span>
                </button>
              )),
              collections.length > 0 && <hr key="r1" />,
              <button key="lib" role="menuitemradio" aria-checked={!!destination && destination.collections.length === 0} onClick={to({ collections: [], names: [] })}>
                <Icon name="books" size={13} /> Library only, no collection
              </button>,
              <button key="ask" role="menuitem" onClick={to("ask")}>
                <Icon name="layers" size={13} /> Several collections…
              </button>,
            ];
          }}
        </ContextMenu>
      )}
      {menu?.which === "row" && (
        <ContextMenu x={menu.x} y={menu.y} anchor={menu.anchor} label="Inbox items" onClose={() => setMenu(undefined)}>
          {(close) => {
            const chosen = (page?.items ?? []).filter((i) => menu.ids.includes(i.id));
            const several = chosen.length > 1;
            const one = chosen[0];
            const run = (action: () => void) => () => {
              close();
              action();
            };
            const ctx = { workspaceId, kind: "inbox" as const, sourceIds: chosen.filter((i) => i.inLibrary && i.sourceId).map((i) => i.sourceId!), itemIds: menu.ids };
            const anchor = menu.anchor ?? null;
            return [
              <button key="add" role="menuitem" disabled={chosen.every((i) => !!i.inLibrary)} onClick={run(() => void add(chosen, anchor))}>
                <Icon name="addToLibrary" size={13} /> {!several && one?.inLibrary ? "In your library" : `${several ? `Add ${chosen.length} to` : "Add to"} ${destination ? destinationLabel(destination) : "library…"}`}
              </button>,
              <button key="where" role="menuitem" disabled={chosen.every((i) => !!i.inLibrary)} onClick={run(() => void add(chosen, anchor, "ask"))}>
                <Icon name="collection" size={13} /> Add elsewhere…
              </button>,
              several && (
                <button key="bulk" role="menuitem" onClick={run(() => panelActions.current?.add?.())}>
                  <Icon name="layers" size={13} /> Add with the selection panel…
                </button>
              ),
              <button key="later" role="menuitem" onClick={run(() => void later(chosen))}>
                <Icon name="snooze" size={13} /> {chosen.some((i) => !i.saved) ? "Later" : "Back to New"}
              </button>,
              <button key="read" role="menuitem" onClick={run(() => toggleRead(chosen))}>
                <Icon name="readHalf" size={13} /> {chosen.some((i) => !i.read) ? "Mark read" : "Mark unread"}
              </button>,
              <button key="pick" role="menuitem" onClick={run(() => (several ? setPicked(new Set()) : one && pick(one.id)))}>
                <Icon name="check" size={13} /> {several ? "Clear the selection" : picked.has(one?.id ?? "") ? "Deselect" : "Select"}
              </button>,
              <button key="review" role="menuitem" onClick={run(() => startReview(several ? chosen : undefined))}>
                <Icon name="play" size={13} /> {several ? `Review these ${chosen.length}` : "Review new items"}
              </button>,
              <hr key="r1" />,
              <button key="open" role="menuitem" disabled={!chosen.some((i) => i.work.landingUrl || i.work.doi)} onClick={run(() => (several ? openWorkPages(chosen, viewId) : one && open(one)))}>
                <Icon name="globe" size={13} /> {several ? "Open all in the browser" : "Open page"}
              </button>,
              !several && one && sourceOf(one) && (
                <button key="source" role="menuitem" onClick={run(() => openSource(one))}>
                  <Icon name="books" size={13} /> Open in your library
                </button>
              ),
              <button key="cite" role="menuitem" onClick={run(() => copy(() => copyWorkReferences(workspaceId, menu.ids)))}>
                <Icon name={several ? "references" : "reference"} size={13} /> {several ? "Copy references" : "Copy reference"}
              </button>,
              <button key="bib" role="menuitem" onClick={run(() => copy(() => copyWorkBibtex(workspaceId, menu.ids)))}>
                <Icon name="copy" size={13} /> Copy BibTeX
              </button>,
              ...selectionActionsFor(ctx).map((a) => (
                <button key={a.id} role="menuitem" onClick={run(() => void a.run(ctx))}>
                  <Icon name={a.icon ?? "sparkle"} size={13} /> {a.label}
                </button>
              )),
              <hr key="r2" />,
              chosen.every((i) => i.dismissed) ? (
                <button key="undone" role="menuitem" onClick={run(() => void undone(chosen))}>
                  <Icon name="undo" size={13} /> Back to New
                </button>
              ) : (
                <button key="done" role="menuitem" onClick={run(() => void done(chosen))}>
                  <Icon name="check" size={13} /> {several ? `Done with ${chosen.length}` : "Done"}
                </button>
              ),
            ];
          }}
        </ContextMenu>
      )}
    </div>
  );
}
