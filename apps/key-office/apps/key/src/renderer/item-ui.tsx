import { libraryAction } from "./actions-library";
// The same affordances for an item wherever it appears: a preview on hover, a menu on
// right-click, Quick Look on Space or ⌘Y (quick-look.tsx), and toasts that can undo. Any
// element marked with `itemAttrs()` (or a key:// link in a note) takes part; App mounts
// `ItemLayer` once.
import { AnnotationText } from "./annotation-text";
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { coverBackground, readAppearance } from "./page-appearance";
import { useDismiss } from "@key-reader/ui/dismiss";
import { Icon, type IconName } from "./icons";
import {
  copyCitation,
  copyInTextCitation,
  copyItemLink,
  describeItem,
  onToast, onToastEnd,
  openItemAt,
  shellContext,
  toast,
  type ItemInfo,
  type Toast,
} from "./item-actions";
import { libraryChanged } from "./library-nav";
import { openFileRename } from "./export-events";
import { shareItems } from "./share/share";
import { itemLinks } from "./item-links";
import { bridge, type Invoke } from "./library-api";
import NoteEditor, { itemFromHref, itemHref, setEmbedRenderer, setMapCenterSearch, type DraggedItem, type EmbedView, type ItemLink } from "./note-editor";
import { EntityPopover, entityChoices, isEntityKind, type EntityRef } from "./entity-ui";
import type { MapKind, MapNode } from "./library-api";
import { noteSources } from "./note-sources";
import { currentTheme, highlightColor } from "./canvas/canvas-colors";
import { selectionActionsFor } from "./selection-actions";
import { useThumbnail } from "./thumbnails";
import { elementForKey, entryOf, itemElementOf, listOf, lookOpen, lookState, lookTarget, openLook, subscribeLook, toggleLook, type LookEntry, type LookRequest } from "./quick-look-model";
export { closeLook as closeQuickLook, followLook as followQuickLook, lookOpen as quickLookOpen, registerLookActions, entryOf as lookEntry, type LookEntry, type LookAction } from "./quick-look-model";import "./item-ui.css";

/** Marks an element as showing `item`: hover previews it, right-click offers its actions. */
export function itemAttrs(item: ItemLink & { title?: string }) {
  return { "data-item": itemHref(item), "data-item-title": item.title || undefined };
}

/** The item an element shows, from `itemAttrs` or a key:// link. */
function itemAt(target: EventTarget | null): { el: HTMLElement; item: ItemLink; title?: string } | undefined {
  const el = (target as Element | null)?.closest?.<HTMLElement>("[data-item], a[href^='key://']");
  if (!el) return undefined;
  const item = itemFromHref(el.getAttribute("data-item") ?? el.getAttribute("href"));
  return item ? { el, item, title: el.getAttribute("data-item-title") ?? el.textContent?.trim() ?? undefined } : undefined;
}

// ── Selection shared with the inspector and commands ─────────────────────────

export interface Selected extends DraggedItem {}
type SelectionListener = (items: Selected[]) => void;
const selectionListeners = new Set<SelectionListener>();
let selection: Selected[] = [];
/** Views report what is selected in them; the inspector and ⌘K act on it. */
export function selectItems(items: Selected[]) {
  const same = items.length === selection.length && items.every((item, i) => itemHref(item) === itemHref(selection[i]));
  if (same) return;
  selection = items;
  selectionListeners.forEach((listener) => listener(items));
}
export const selectedItems = () => selection;
export function useSelectedItems() {
  const [items, setItems] = useState(selection);
  useEffect(() => {
    selectionListeners.add(setItems);
    return () => {
      selectionListeners.delete(setItems);
    };
  }, []);
  return items;
}

// ── The preview body (hover card, quick look, inspector) ─────────────────────

export function useItemInfo(invoke: Invoke | undefined, workspaceId: string | undefined, item: ItemLink | undefined) {
  const [info, setInfo] = useState<ItemInfo>();
  const href = item && itemHref(item);
  useEffect(() => {
    setInfo(undefined);
    if (!invoke || !workspaceId || !item) return;
    let current = true;
    const load = () => void describeItem(invoke, workspaceId, item).then((found) => current && setInfo(found));
    load();
    const reload = () => setTimeout(load, 50);
    window.addEventListener("key:note-saved", reload);
    const stop = bridge().on("annotations-changed", reload);
    return () => {
      current = false;
      window.removeEventListener("key:note-saved", reload);
      stop();
    };
  }, [invoke, workspaceId, href]);
  return info;
}

function Thumbnail({ path, size }: { path?: string; size: number }) {
  const src = useThumbnail(path, size);
  return src ? <img className="kx-item-thumb" src={src} alt="" draggable={false} /> : null;
}

/** A canvas in miniature: its objects as boxes. */
export function CanvasMinimap({ nodes }: { nodes: NonNullable<ItemInfo["canvas"]>["nodes"] }) {
  if (!nodes.length) return <p className="kx-item-empty">An empty canvas</p>;
  const minX = Math.min(...nodes.map((n) => n.x)),
    minY = Math.min(...nodes.map((n) => n.y));
  const maxX = Math.max(...nodes.map((n) => n.x + n.w)),
    maxY = Math.max(...nodes.map((n) => n.y + n.h));
  const pad = 20;
  return (
    <svg className="kx-item-minimap" viewBox={`${minX - pad} ${minY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}`} preserveAspectRatio="xMidYMid meet">
      {nodes.map((n, i) => (
        <rect key={i} x={n.x} y={n.y} width={n.w} height={n.h} rx={8} data-type={n.type} />
      ))}
    </svg>
  );
}

export function HighlightQuote({ text, color, comment }: { text?: string; color?: string; comment?: string }) {
  return (
    <figure className="kx-item-quote" style={{ "--kx-quote-color": highlightColor(color, currentTheme()) } as CSSProperties}>
      <AnnotationText text={text} comment={comment} color="var(--kx-quote-color)" />
    </figure>
  );
}

/** What an item shows of itself: a note's text, a source's preview and abstract, a highlight's words. */
export function ItemBody({ info, invoke, workspaceId, size = "card" }: { info: ItemInfo; invoke: Invoke; workspaceId: string; size?: "card" | "large" }) {
  const sources = noteSourcesFor(invoke, workspaceId);
  if (!info.exists) return <p className="kx-item-empty">It may have been deleted.</p>;
  if (info.highlight) return <HighlightQuote text={info.highlight.text} color={info.highlight.color} comment={info.highlight.comment} />;
  if (info.body !== undefined)
    return info.body.trim() ? (
      <div className="kx-item-note">
        <NoteEditor
          value={info.body}
          onChange={() => {}}
          readOnly
          compact={size === "card"}
          searchSources={sources.searchSources}
          resolveSource={sources.resolveSource}
          citationFinder={sources.citationFinder}
          onOpenSource={sources.onOpenSource}
          media={sources.media}
          searchItems={sources.searchItems}
          searchItemsMore={sources.searchItemsMore}
          citeLabel={sources.citeLabel}
          formatCitations={sources.formatCitations}
          renderCitations={sources.renderCitations}
          checkCitations={sources.checkCitations}
          restoreSource={sources.restoreSource}
          formatBibliography={sources.formatBibliography}
          onOpenItem={sources.onOpenItem}
        />
      </div>
    ) : (
      <p className="kx-item-empty">Empty</p>
    );
  if (info.canvas) return <CanvasMinimap nodes={info.canvas.nodes} />;
  if (info.file)
    return (
      <div className="kx-item-source">
        {info.file.missing ? <p className="kx-item-empty">The file is not in its folder, or the folder is offline.</p> : <Thumbnail path={info.file.path} size={size === "large" ? 720 : 360} />}
      </div>
    );
  if ((info.item.kind === "person" || info.item.kind === "venue" || info.item.kind === "topic") && info.summary) return <p className="kx-item-summary">{info.summary}</p>;
  if (info.source)
    return (
      <div className="kx-item-source">
        {info.source.filePath && <Thumbnail path={info.source.filePath} size={size === "large" ? 720 : 360} />}
        {info.summary && <p className="kx-item-summary">{info.summary}</p>}
        {!info.summary && info.source.url && <p className="kx-item-summary">{info.source.url}</p>}
      </div>
    );
  return null;
}
const sourcesCache = new Map<string, ReturnType<typeof noteSources>>();
function noteSourcesFor(invoke: Invoke, workspaceId: string) {
  if (!sourcesCache.has(workspaceId)) sourcesCache.set(workspaceId, noteSources(invoke, workspaceId));
  return sourcesCache.get(workspaceId)!;
}

export function ItemHeader({ info, children }: { info: ItemInfo; children?: ReactNode }) {
  // A page's own icon and cover colour, when it has them.
  const look = readAppearance(info.note?.appearance ?? info.source?.appearance);
  const cover = look.cover?.kind === "image" ? undefined : coverBackground(look.cover);
  return (
    <header className="kx-item-head">
      {cover && <span className="kx-item-cover" style={{ background: cover }} aria-hidden />}
      <span className="kx-item-kind" data-kind={info.item.kind}>
        {look.icon ? <span className="kx-item-emoji">{look.icon}</span> : <Icon name={info.icon} size={13} />}
        {info.kindLabel}
      </span>
      <strong className="kx-item-title">{info.title}</strong>
      {info.subtitle && <span className="kx-item-subtitle">{info.subtitle}</span>}
      {children}
    </header>
  );
}

function UsedIn({ invoke, workspaceId, item }: { invoke: Invoke; workspaceId: string; item: ItemLink }) {
  const [count, setCount] = useState<number>();
  useEffect(() => {
    let current = true;
    void itemLinks(invoke, workspaceId, { kind: item.kind, id: item.id })
      .then((links) => current && setCount(new Set(links.backlinks.map((l) => `${l.from.kind}:${l.from.id}`)).size))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [invoke, workspaceId, item.kind, item.id]);
  if (!count) return null;
  return <span>Used in {count === 1 ? "1 place" : `${count} places`}</span>;
}

// ── Embeds in notes ──────────────────────────────────────────────────────────

const RelationMap = lazy(() => import("./RelationMap"));

/** A relation map in a note, live, with the options it was saved with; its line in the
 * note's Markdown summarises it for other readers. */
function MapEmbed({ item, label, view }: { item: ItemLink; label: string; view: EmbedView }) {
  const { invoke, workspaceId } = shellContext();
  if (!invoke || !workspaceId) return null;
  const name = label.replace(/^Relation map of /, "").replace(/: .*$/, "");
  return (
    <div className="kx-embed kx-embed-map" data-kind={item.kind}>
      <div className="kx-embed-head">
        <Icon name="relations" size={13} />
        <span className="kx-embed-title">Relation map</span>
        <span className="kx-embed-sub">{name}</span>
        {isEntityKind(item.kind) && (
          <button
            type="button"
            className="kx-embed-open"
            title="Open overview (⌥-click: beside)"
            aria-label="Open overview"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => openItemAt(item, e.altKey ? "split" : "tab", name)}
          >
            <Icon name="external" size={13} />
          </button>
        )}
      </div>
      <Suspense fallback={<div className="kx-map" style={{ height: 380 }} />}>
        <RelationMap
          invoke={invoke}
          workspaceId={workspaceId}
          center={{ kind: item.kind as MapKind, id: item.id, name }}
          variant="embed"
          options={{ kinds: view.kinds as MapKind[] | undefined, cap: view.cap, minCount: view.minCount }}
          onOptions={view.editable ? (options) => view.update(options) : undefined}
          onSummary={view.editable ? (summary) => view.update({ label: summary }) : undefined}
        />
      </Suspense>
    </div>
  );
}

/** An item embedded in a note: its header and, one level deep, its live content. */
function EmbedBody({ item, depth, label }: { item: ItemLink; depth: number; label: string }) {
  const { invoke, workspaceId } = shellContext();
  const info = useItemInfo(invoke, workspaceId, item);
  if (!invoke || !workspaceId) return null;
  return (
    <div className="kx-embed" data-kind={item.kind}>
      <div className="kx-embed-head">
        <Icon name={info?.icon ?? "doc"} size={13} />
        <span className="kx-embed-title">{info?.title ?? label}</span>
        {info?.subtitle && <span className="kx-embed-sub">{info.subtitle}</span>}
        <button
          type="button"
          className="kx-embed-open"
          title="Open (⌥-click: beside)"
          aria-label="Open embedded item"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => openItemAt(item, e.altKey ? "split" : "here", info?.title)}
        >
          <Icon name="external" size={13} />
        </button>
      </div>
      {info && depth < 2 && (
        <div className="kx-embed-body">
          <ItemBody info={info} invoke={invoke} workspaceId={workspaceId} />
        </div>
      )}
    </div>
  );
}
setEmbedRenderer((item, depth, label, view) => (view?.view === "map" ? <MapEmbed item={item} label={label} view={view} /> : <EmbedBody item={item} depth={depth} label={label} />));
// The Relation map block's picker: what this window's workspace can centre a map on.
setMapCenterSearch(async (query) => {
  const { invoke, workspaceId } = shellContext();
  if (!invoke || !workspaceId || !query.trim()) return [];
  const found = await libraryAction("library.relations.centers", { workspaceId, text: query }).catch((): MapNode[] => []);
  const label: Record<string, string> = { person: "Person", venue: "Journal", topic: "Topic", tag: "Tag" };
  return found.map((n) => ({ id: n.id, title: n.name, itemKind: n.kind as ItemLink["kind"], detail: `${label[n.kind] ?? ""} · ${n.count} ${n.count === 1 ? "source" : "sources"}` }));
});

// ── Hover card ───────────────────────────────────────────────────────────────

/** Resting this long on an item previews it (Space previews at once). */
const HOVER_DELAY = 1100;

function placeNear(rect: DOMRect, box: HTMLElement | null): CSSProperties {
  if (!box) return { visibility: "hidden" };
  const w = box.offsetWidth,
    h = box.offsetHeight;
  const below = rect.bottom + 8 + h < window.innerHeight - 8;
  const top = below ? rect.bottom + 8 : Math.max(8, rect.top - 8 - h);
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - w - 8));
  return { top, left };
}

function HoverCard({ target, onEnter, onLeave, onDismiss }: { target: { rect: DOMRect; item: ItemLink }; onEnter: () => void; onLeave: () => void; onDismiss: () => void }) {
  const { invoke, workspaceId } = shellContext();
  const info = useItemInfo(invoke, workspaceId, target.item);
  const box = useRef<HTMLDivElement>(null);
  // Passive: a press elsewhere goes through; scrolling inside the card keeps it.
  useDismiss(true, { refs: [box], kind: "passive", onDismiss });
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => setStyle(placeNear(target.rect, box.current)), [target.rect, info]);
  if (!invoke || !workspaceId) return null;
  return (
    <div ref={box} className="kx-hover-card" style={style} role="tooltip" onPointerEnter={onEnter} onPointerLeave={onLeave}>
      {info ? (
        <>
          <ItemHeader info={info} />
          <div className="kx-hover-body">
            <ItemBody info={info} invoke={invoke} workspaceId={workspaceId} />
          </div>
          <footer className="kx-item-foot">
            <UsedIn invoke={invoke} workspaceId={workspaceId} item={target.item} />
            <span className="kx-item-keys">Space for Quick Look · ⌥-click opens beside</span>
          </footer>
        </>
      ) : (
        <div className="kx-skeleton-line" />
      )}
    </div>
  );
}

// ── Context menu ─────────────────────────────────────────────────────────────

export interface MenuEntry {
  label: string;
  icon?: IconName;
  shortcut?: string;
  run: () => void;
  disabled?: boolean;
}
type MenuRequest = { x: number; y: number; entries: (MenuEntry | "-")[] };
const menuListeners = new Set<(request: MenuRequest | undefined) => void>();
/** Shows a menu of actions at a point (views add their own entries to an item's). */
export function showMenu(request: MenuRequest) {
  menuListeners.forEach((listener) => listener(request));
}

/** The actions every item has; `extra` comes first (a view's own, like Remove from canvas). */
export function itemMenuEntries(items: { item: ItemLink; title: string }[], extra: (MenuEntry | "-")[] = [], from?: Element | null): (MenuEntry | "-")[] {
  const { invoke, workspaceId } = shellContext();
  const first = items[0];
  const sourceLike = items.some(({ item }) => item.kind === "source");
  const asDragged = items.map(({ item, title }) => ({ ...item, title }));
  const entity = items.length === 1 && isEntityKind(first.item.kind) ? ({ kind: first.item.kind, id: first.item.id, name: first.title } as EntityRef) : undefined;
  return [
    ...extra,
    ...(extra.length ? ["-" as const] : []),
    ...(entity ? entityChoices(entity, from) : [{ label: "Open", icon: "arrowRight" as const, shortcut: "↩", run: () => openItemAt(first.item, "tab", first.title) }]),
    { label: "Open beside", icon: "split", shortcut: "⌥↩", run: () => openItemAt(first.item, "split", first.title) },
    { label: "Quick Look", icon: "search", shortcut: "Space", run: () => quickLook({ ...first.item, title: first.title }, { from: from ?? undefined }) },
    "-",
    { label: items.length > 1 ? `Copy ${items.length} links` : "Copy link", icon: "link", shortcut: "⌘L", run: () => void copyItemLink(items) },
    ...(sourceLike
      ? [
          { label: "Copy reference", icon: "quote" as const, shortcut: "⌘⇧C", run: () => invoke && workspaceId && void copyCitation(invoke, workspaceId, items.map((i) => i.item)) },
          { label: "Copy in-text citation", icon: "quote" as const, shortcut: "⌘⇧A", run: () => invoke && workspaceId && void copyInTextCitation(invoke, workspaceId, items.map((i) => i.item)) },
          ...sourceFileEntries(items, workspaceId),
        ]
      : []),
    // Every way to send, export or copy it, in one place (renderer/share).
    { label: "Share…", icon: "share", shortcut: "⌥⌘S", run: () => void shareItems(items, workspaceId) },
    ...registeredEntries(items, workspaceId),
    "-",
    { label: "Send to canvas or note…", icon: "canvas", shortcut: "⌘⇧S", run: () => sendTo(asDragged) },
    { label: "Show in inspector", icon: "panelRight", shortcut: "⌘⇧I", run: () => showInInspector(asDragged) },
    ...trashEntries(items),
  ];
}

/** Actions other features register for selected sources (selection-actions.ts). */
function registeredEntries(items: { item: ItemLink; title: string }[], workspaceId?: string): (MenuEntry | "-")[] {
  if (!workspaceId || items.some(({ item }) => item.kind !== "source" || item.anchor)) return [];
  const ctx = { workspaceId, sourceIds: items.map(({ item }) => item.id) };
  const found = selectionActionsFor(ctx);
  return found.length ? ["-", ...found.map((a): MenuEntry => ({ label: a.label, icon: a.icon, run: () => void a.run(ctx) }))] : [];
}

/** Rename files, for whole sources (Export highlights is Share's). */
function sourceFileEntries(items: { item: ItemLink; title: string }[], workspaceId?: string): MenuEntry[] {
  const ids = items.filter(({ item }) => item.kind === "source" && !item.anchor).map(({ item }) => item.id);
  if (!ids.length) return [];
  return [
    { label: ids.length > 1 ? "Rename files…" : "Rename file…", icon: "doc", run: () => openFileRename({ workspaceId, ids }) },
  ];
}

/** "Move to Trash" for whole sources (they can be restored) and notes (after asking). */
function trashEntries(items: { item: ItemLink; title: string }[]): (MenuEntry | "-")[] {
  const { invoke, workspaceId } = shellContext();
  if (!invoke || !workspaceId || items.some(({ item }) => item.anchor || (item.kind !== "source" && item.kind !== "note"))) return [];
  const sources = items.filter(({ item }) => item.kind === "source").map(({ item }) => item.id);
  const notes = items.filter(({ item }) => item.kind === "note").map(({ item }) => item.id);
  return [
    "-",
    {
      label: notes.length ? (items.length > 1 ? `Delete ${items.length} items…` : "Delete note…") : "Move to Trash",
      icon: "trash",
      run: async () => {
        if (notes.length && !window.confirm(notes.length === 1 ? "Delete this note? This cannot be undone." : `Delete ${notes.length} notes? This cannot be undone.`)) return;
        if (sources.length) await libraryAction("library.source.trash", { workspaceId, ids: sources, trashed: true });
        for (const id of notes) await libraryAction("library.note.delete", { workspaceId, id });
        window.dispatchEvent(new Event("key:notes-changed"));
        libraryChanged();
        if (sources.length)
          toast(sources.length === 1 ? "Moved to Trash" : `Moved ${sources.length} sources to Trash`, () =>
            void libraryAction("library.source.trash", { workspaceId, ids: sources, trashed: false }).then(() => libraryChanged()),
          );
      },
    },
  ];
}

function ContextMenu({ request, onClose }: { request: MenuRequest; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  const [index, setIndex] = useState(-1);
  const entries = request.entries;
  const actionable = entries.map((e, i) => (e !== "-" && !e.disabled ? i : -1)).filter((i) => i >= 0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setStyle({
      left: Math.min(request.x, window.innerWidth - el.offsetWidth - 8),
      top: Math.min(request.y, window.innerHeight - el.offsetHeight - 8),
    });
    el.focus();
  }, [request]);
  // Outside presses (here or in another view), scrolling away and Escape: ui/dismiss.
  useDismiss(true, { refs: [box], onDismiss: onClose });
  // Moving to another tab or pane, or resizing the window, closes it too.
  useEffect(() => {
    window.addEventListener("resize", onClose);
    const offTabs = bridge().on("tabs-changed", onClose);
    return () => {
      window.removeEventListener("resize", onClose);
      offTabs();
    };
  }, [onClose]);
  const run = (entry: MenuEntry) => {
    onClose();
    entry.run();
  };
  return (
    <div
      ref={box}
      className="kx-item-menu"
      role="menu"
      tabIndex={-1}
      style={style}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const at = actionable.indexOf(index);
          const next = e.key === "ArrowDown" ? actionable[(at + 1) % actionable.length] : actionable[(at - 1 + actionable.length) % actionable.length];
          setIndex(next ?? -1);
        } else if (e.key === "Enter" && index >= 0) run(entries[index] as MenuEntry);
        else if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey) {
          // Type-ahead: a letter moves to the next item that starts with it.
          const at = actionable.indexOf(index);
          const order = [...actionable.slice(at + 1), ...actionable.slice(0, at + 1)];
          const next = order.find((i) => (entries[i] as MenuEntry).label.toLowerCase().startsWith(e.key.toLowerCase()));
          if (next !== undefined) setIndex(next);
        }
      }}
    >
      {entries.map((entry, i) =>
        entry === "-" ? (
          <hr key={i} />
        ) : (
          <button key={i} role="menuitem" disabled={entry.disabled} data-active={i === index || undefined} onPointerEnter={() => setIndex(i)} onClick={() => run(entry)}>
            {entry.icon ? <Icon name={entry.icon} size={14} /> : <span />}
            <span>{entry.label}</span>
            {entry.shortcut && <kbd>{entry.shortcut}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}

// ── Quick Look ───────────────────────────────────────────────────────────────

type LookOptions = Omit<LookRequest, "entry" | "from" | "session"> & { from?: Element | DOMRect };
function lookRequest(item: (ItemLink & { title?: string }) | LookEntry, options: LookOptions = {}): LookRequest {
  const entry = "key" in item ? item : entryOf(item);
  const { from, ...rest } = options;
  // Grows from the element it was asked for on, or where the item shows near the focus.
  const el = from instanceof Element ? from : from ? undefined : elementForKey(entry.key, listOf(document.activeElement));
  return { entry, ...rest, origin: rest.origin ?? (el as Element | undefined) ?? null, from: from instanceof DOMRect ? from : el?.getBoundingClientRect() };
}
/** Opens Quick Look on an item, growing from `from` (the row or card). A view that keeps its
 *  own order passes `entries` and `onMove` so arrows step through it. */
export function quickLook(item: ItemLink & { title?: string }, options?: LookOptions) {
  openLook(lookRequest(item, options));
}
/** Space and ⌘Y: opens it on the item, or closes it when it is open. */
export function toggleQuickLook(item: ItemLink & { title?: string }, options?: LookOptions) {
  toggleLook(lookRequest(item, options));
}
/** The same for an entry a view describes itself (an Inbox work). */
export function toggleQuickLookEntry(entry: LookEntry, options?: LookOptions) {
  toggleLook(lookRequest(entry, options));
}
/** What Quick Look shows now, if it is open. */
export const quickLookEntry = () => lookState()?.entry;
const QuickLookPanel = lazy(() => import("./quick-look"));

// ── Inspector and send-to requests (handled by App) ──────────────────────────

const inspectListeners = new Set<(items: DraggedItem[]) => void>();
export function showInInspector(items: DraggedItem[]) {
  selectItems(items);
  inspectListeners.forEach((listener) => listener(items));
}
export function onShowInInspector(listener: (items: DraggedItem[]) => void) {
  inspectListeners.add(listener);
  return () => {
    inspectListeners.delete(listener);
  };
}
const sendListeners = new Set<(items: DraggedItem[]) => void>();
/** Opens the Send to… picker for items. */
export function sendTo(items: DraggedItem[]) {
  if (items.length) sendListeners.forEach((listener) => listener(items));
}
export function onSendTo(listener: (items: DraggedItem[]) => void) {
  sendListeners.add(listener);
  return () => {
    sendListeners.delete(listener);
  };
}

// ── Toasts ───────────────────────────────────────────────────────────────────

function Toasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(
    () =>
      onToast((next) => {
        // A staying notice replaces its earlier self and leaves only when it is ended.
        setToasts((list) => [...list.filter((t) => !next.stay || t.stay !== next.stay).slice(-2), next]);
        if (!next.stay) setTimeout(() => setToasts((list) => list.filter((t) => t.id !== next.id)), next.action ? 12000 : next.undo ? 6000 : 2600);
      }),
    [],
  );
  useEffect(() => onToastEnd((name) => setToasts((list) => list.filter((t) => t.stay !== name))), []);
  if (!toasts.length) return null;
  return (
    <div className="kx-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="kx-toast">
          <p className="kx-toast-text">{t.message}</p>
          {(t.undo || t.action) && (
            <div className="kx-toast-actions">
              {t.action && (
                <button
                  onClick={() => {
                    t.action!.run();
                    if (!t.stay) setToasts((list) => list.filter((x) => x.id !== t.id));
                  }}
                >
                  {t.action.label}
                </button>
              )}
              {t.undo && (
                <button
                  onClick={() => {
                    t.undo!();
                    setToasts((list) => list.filter((x) => x.id !== t.id));
                  }}
                >
                  Undo
                </button>
              )}
            </div>
          )}
          {/* Hidden here only: a notice that waits for something comes back if it is said again. */}
          <button className="kx-toast-close" aria-label="Dismiss" title="Dismiss" onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))}>
            <Icon name="close" size={9} />
          </button>
        </div>
      ))}
    </div>
  );
}

// ── The layer ────────────────────────────────────────────────────────────────

const typing = (el: Element | null) => !!el?.closest?.("input, textarea, select, [contenteditable='true']");
/** A focused control takes Space itself (a button presses, a menu item runs). */
const control = (el: Element | null) => !!el?.closest?.("button, a[href], summary, [role='button'], [role='menuitem'], [role='option'], [role='tab'], [role='radio'], [role='checkbox']");

/** Hover previews, item menus, Quick Look and toasts for the whole window. */
export function ItemLayer() {
  const [hover, setHover] = useState<{ rect: DOMRect; item: ItemLink }>();
  const [menu, setMenu] = useState<MenuRequest>();
  const look = useSyncExternalStore(subscribeLook, lookOpen);
  const [choice, setChoice] = useState<{ entity: EntityRef; anchor: Element }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const leave = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pointed = useRef<{ el: HTMLElement; item: ItemLink; title?: string } | undefined>(undefined);
  // Space previews the row the keyboard is on after arrow keys, the one under the pointer after it moved.
  const lastInput = useRef<"keys" | "pointer">("keys");
  useEffect(() => {
    const listener = (request: MenuRequest | undefined) => setMenu(request);
    menuListeners.add(listener);
    return () => {
      menuListeners.delete(listener);
    };
  }, []);
  useEffect(() => {
    if (look) setHover(undefined);
  }, [look]);
  useEffect(() => {
    const hide = () => {
      clearTimeout(timer.current);
      setHover(undefined);
    };
    const over = (e: PointerEvent) => {
      const found = itemAt(e.target);
      if ((e.target as Element).closest?.(".kx-hover-card")) return clearTimeout(leave.current);
      pointed.current = found;
      if (found) lastInput.current = "pointer";
      clearTimeout(timer.current);
      if (!found || e.buttons || found.el.closest("[data-no-preview]")) {
        clearTimeout(leave.current);
        leave.current = setTimeout(() => setHover(undefined), 180);
        return;
      }
      clearTimeout(leave.current);
      timer.current = setTimeout(() => {
        if (found.el.isConnected) setHover({ rect: found.el.getBoundingClientRect(), item: found.item });
      }, HOVER_DELAY);
    };
    const context = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const found = itemAt(e.target);
      if (!found || typing(found.el) && found.el.tagName !== "A") return;
      e.preventDefault();
      hide();
      // A row in a multiple selection acts for the selection.
      const chosen = selection.some((s) => itemHref(s) === itemHref(found.item)) && selection.length > 1 ? selection.map((s) => ({ item: s as ItemLink, title: s.title })) : [{ item: found.item, title: found.title ?? "Untitled" }];
      setMenu({ x: e.clientX, y: e.clientY, entries: itemMenuEntries(chosen, [], found.el) });
    };
    const key = (e: KeyboardEvent) => {
      if (e.key.startsWith("Arrow") || e.key === "Tab" || e.key === "j" || e.key === "k") lastInput.current = "keys";
      const space = e.key === " " && !e.metaKey && !e.ctrlKey && !e.altKey;
      const commandY = e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "y";
      if (!(space || commandY) || e.repeat || e.defaultPrevented) return;
      const active = document.activeElement;
      if (typing(active)) return;
      // The row the focus is on (a library row, a sidebar item, a search result); a plain
      // button or tab keeps Space for itself.
      const focusedEl = active && active !== document.body ? itemElementOf(active) : null;
      if (space && !focusedEl && control(active)) return;
      const focused = focusedEl ? itemAt(focusedEl) : undefined;
      const hovered = pointed.current?.el.isConnected ? pointed.current : undefined;
      const chosen = selection[0] ? { item: selection[0] as ItemLink, title: selection[0].title, el: undefined } : undefined;
      const target = lookTarget<{ item: ItemLink; title?: string; el?: HTMLElement }>({ focused, pointed: hovered, selected: chosen, lastInput: lastInput.current });
      if (!target) return;
      e.preventDefault();
      setHover(undefined);
      toggleQuickLook({ ...target.item, title: target.title }, target.el ? { from: target.el } : undefined);
    };
    const click = (e: MouseEvent) => {
      if (e.button !== 0) return;
      // A link to a person, journal, topic or tag offers the choice, as their chips do.
      if (!(e.altKey || e.metaKey || e.shiftKey)) {
        const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href^='key://']");
        const item = link && itemFromHref(link.getAttribute("href"));
        if (!link || !item || !isEntityKind(item.kind)) return;
        e.preventDefault();
        e.stopPropagation();
        hide();
        setChoice({ entity: { kind: item.kind, id: item.id, name: link.textContent?.trim() || item.id }, anchor: link });
        return;
      }
      // ⌥-click on any item link opens it beside; ⌘-click in a new tab.
      const found = itemAt(e.target);
      if (!found || found.el.tagName !== "A") return;
      e.preventDefault();
      e.stopPropagation();
      openItemAt(found.item, e.altKey ? "split" : "tab", found.title);
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("dragstart", hide, true);
    // Scrolling cancels a pending preview; a shown card follows ui/dismiss (scrolling away).
    const wait = () => clearTimeout(timer.current);
    document.addEventListener("wheel", wait, { passive: true, capture: true });
    document.addEventListener("contextmenu", context);
    document.addEventListener("click", click, true);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", hide);
    return () => {
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("dragstart", hide, true);
      document.removeEventListener("wheel", wait, { capture: true });
      document.removeEventListener("contextmenu", context);
      document.removeEventListener("click", click, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", hide);
    };
  }, []);
  return (
    <>
      {hover && !menu && !look && (
        <HoverCard
          target={hover}
          onEnter={() => clearTimeout(leave.current)}
          onLeave={() => {
            leave.current = setTimeout(() => setHover(undefined), 180);
          }}
          onDismiss={() => {
            clearTimeout(timer.current);
            setHover(undefined);
          }}
        />
      )}
      {menu && <ContextMenu request={menu} onClose={() => setMenu(undefined)} />}
      {look && (
        <Suspense fallback={null}>
          <QuickLookPanel />
        </Suspense>
      )}
      {choice && <EntityPopover entity={choice.entity} anchor={choice.anchor} onClose={() => setChoice(undefined)} />}
      <Toasts />
    </>
  );
}
