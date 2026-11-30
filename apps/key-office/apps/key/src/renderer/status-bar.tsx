import { libraryAction } from "./actions-library";
// The window's status bar (contract in shared/status-items.ts). Left: Zotero sync, background
// work and the workspace, plus the latest error notice (main/app-notices.ts). Right: the
// focused view's items, from native views over IPC or from DOM views via useStatusItems.
// A document tab's editor puts its own items in too (useStatusSlot): the document's after the
// workspace and Zotero, the view's (view buttons, zoom) at the right end.
import { openWorkspaceSettings } from "./settings-catalog";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";
import "./status-bar.css";
import { Icon, isIconName, type IconName } from "./icons";
import { ActivityPanel, activityLabel, isActive, olderSources, ProgressRing, referencesProgress, useLibraryStatus } from "./index-activity";
import type { Invoke, LibraryStatus, ZoteroSyncStatus } from "./library-api";
import { ago } from "./zotero-sheet-model";
import { modelsWorkItem } from "./models-ui";
import { useAutoExportStatus } from "./BiblioSheets";
import { useMarkdownExportStatus } from "./markdown-export";
import { inboxStatusItem, openInbox, useFeedCounts } from "./feeds-ui";
import { useFillStatus } from "./fill-status";
import FillSheet from "./FillSheet";
import { VimModeIndicator } from "./vim/VimModeIndicator";
import { overflowingStatusItems, sanitizeStatusItems, STATUS_BAR_HEIGHT, type StatusItem } from "../shared/status-items";

interface Notice {
  id: number;
  level: "error" | "warning" | "info";
  message: string;
  detail?: string;
  at: number;
}
type Frame = { id: string; x: number; y: number; width: number; height: number; image: string };
interface StatusBridge {
  tabAction(action: string, payload: unknown): Promise<unknown>;
  statusItems(): Promise<Record<string, StatusItem[]>>;
  invokeStatusItem(viewId: string, id: string): Promise<void>;
  notices(): Promise<Notice[]>;
  on(event: string, callback: (value: unknown) => void): () => void;
}
const bridge = () => (window as unknown as { key: StatusBridge }).key;

// DOM views' items, by view id, with what a click does and what hangs above them.
const domItems = new Map<string, { items: StatusItem[]; invoke?: (id: string) => void; popover?: (id: string) => ReactNode }>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => {
  version++;
  listeners.forEach((l) => l());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** A shell (DOM) view's items in the status bar while it has focus. An item `popover`
 * returns content for opens that content above the item (closing like any other popover)
 * instead of calling `onInvoke`. Without a `viewId` the view contributes nothing. */
export function useStatusItems(
  viewId: string | undefined,
  items: StatusItem[],
  onInvoke?: (id: string) => void,
  popover?: (id: string) => ReactNode,
) {
  const invoke = useRef(onInvoke);
  invoke.current = onInvoke;
  const pop = useRef(popover);
  pop.current = popover;
  const key = JSON.stringify(items);
  useEffect(() => {
    if (!viewId) return;
    domItems.set(viewId, { items: sanitizeStatusItems(items), invoke: (id) => invoke.current?.(id), popover: (id) => pop.current?.(id) });
    changed();
    return () => {
      domItems.delete(viewId);
      changed();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewId, key]);
}

/** A view's places in the bar for items it renders itself: the office editors' status items
 *  (HostIntegration.statusBar). `start` joins the bar's left side after the workspace and Zotero,
 *  `end` closes its right side. Each item is a cell `[data-status-item][data-priority]` the bar
 *  hides (its `hidden` attribute) when short of room, as its own items. */
export interface StatusSlot {
  start: HTMLElement;
  end: HTMLElement;
}
const slots = new Map<string, StatusSlot>();

/** The view's places for its own items, kept for its life; they show while it has focus (in the
 *  background they are kept out of the page, with what the view rendered into them). */
export function useStatusSlot(viewId: string): StatusSlot {
  const slot = useMemo((): StatusSlot => {
    const place = (side: string) => {
      const el = document.createElement("div");
      el.className = `kx-status-slot kx-status-slot-${side}`;
      return el;
    };
    return { start: place("start"), end: place("end") };
  }, []);
  useLayoutEffect(() => {
    slots.set(viewId, slot);
    changed();
    return () => {
      if (slots.get(viewId) === slot) slots.delete(viewId);
      changed();
    };
  }, [viewId, slot]);
  return slot;
}

const iconName = (name?: string): IconName | undefined => (isIconName(name) ? name : undefined);

interface ItemProps {
  item: StatusItem;
  onClick?: (anchor: HTMLElement) => void;
  className?: string;
  hidden?: boolean;
  /** The item opens a popover: true while it is open. */
  expanded?: boolean;
}

function Item({ item, onClick, className = "", hidden, expanded }: ItemProps) {
  const icon = iconName(item.icon);
  const content = (
    <>
      {item.progress !== undefined || item.busy ? (
        <ProgressRing fraction={item.busy ? undefined : item.progress} size={12} />
      ) : item.tone && item.tone !== "off" ? (
        <span className="kx-status-light" aria-hidden="true" />
      ) : (
        icon && <Icon name={icon} size={12} />
      )}
      {item.label && <span className="kx-status-label">{item.label}</span>}
    </>
  );
  const common = {
    className: `kx-status-item ${className}`,
    "data-status-item": item.id,
    "data-priority": item.priority,
    "data-tone": item.tone,
    title: item.title ?? item.label,
    hidden,
  };
  return onClick && !item.text ? (
    <button
      type="button"
      {...common}
      aria-pressed={expanded === undefined ? (item.active ?? undefined) : undefined}
      aria-expanded={expanded}
      aria-haspopup={expanded === undefined ? undefined : "dialog"}
      onClick={(e) => onClick(e.currentTarget)}
    >
      {content}
    </button>
  ) : (
    <span {...common} data-text={item.text || undefined} data-active={item.active || undefined}>
      {content}
    </span>
  );
}

/** A popover hanging above a bar item, closed by the shared dismiss layer. */
function StatusPopover({ anchor, label, onClose, children }: { anchor: HTMLElement; label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;
  useDismiss(true, { refs: [box, anchorRef], onDismiss: onClose, scroll: false });
  const [left, setLeft] = useState<number>();
  // Native views (a PDF, a web page) draw above the shell: while the popover is open they
  // stand still as pictures, as under the drawer, so it can hang over them.
  const [frames, setFrames] = useState<Frame[]>([]);
  useEffect(() => {
    const id = `status-popover-${crypto.randomUUID()}`;
    let open = true;
    void (bridge().tabAction?.("global-overlay-open", { id }) as Promise<{ frames?: Frame[] }> | undefined)
      ?.then((result) => open && setFrames(result?.frames ?? []))
      .catch(() => {});
    const off = bridge().on("global-overlay-frames", (value) => {
      const result = value as { id: string; frames: Frame[] };
      if (result.id === id) setFrames(result.frames);
    });
    return () => {
      open = false;
      off();
      void bridge().tabAction?.("global-overlay-close", { id })?.catch(() => {});
    };
  }, []);
  useLayoutEffect(() => {
    const width = box.current?.offsetWidth ?? 0;
    const rect = anchor.getBoundingClientRect();
    // Under the item's leading edge, inside the window.
    setLeft(Math.max(8, Math.min(rect.left, innerWidth - width - 8)));
  }, [anchor]);
  return createPortal(
    <>
      {frames.map((frame) => (
        <img
          key={frame.id}
          className="key-native-overlay-frame"
          alt=""
          draggable={false}
          src={frame.image}
          style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}
        />
      ))}
      <div ref={box} className="kx-status-popover" role="dialog" aria-label={label} style={{ left: left ?? -9999, bottom: STATUS_BAR_HEIGHT + 6 }}>
        {children}
      </div>
    </>,
    document.body,
  );
}

/** The Zotero library's sync status: polled gently, again after each sync, and whether a
 * sync is running now (main/zotero-sync.ts says so; only one that lasts shows). */
function useZoteroSync(invoke: Invoke, workspaceId: string | undefined) {
  const [sync, setSync] = useState<ZoteroSyncStatus>();
  const [syncing, setSyncing] = useState(false);
  useEffect(() => {
    if (!workspaceId) return setSync(undefined);
    let stopped = false;
    let shown: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      void invoke<ZoteroSyncStatus>("store_zotero_plugin_status", {}, workspaceId)
        .then((s) => !stopped && setSync(s))
        .catch(() => {});
    load();
    const timer = setInterval(load, 30_000);
    const off = bridge().on("zotero-syncing", (running) => {
      clearTimeout(shown);
      if (running) shown = setTimeout(() => !stopped && setSyncing(true), 600);
      else {
        setSyncing(false);
        load();
      }
    });
    const reload = () => load();
    window.addEventListener("key:zotero-changed", reload);
    return () => {
      stopped = true;
      clearInterval(timer);
      clearTimeout(shown);
      off();
      window.removeEventListener("key:zotero-changed", reload);
    };
  }, [invoke, workspaceId]);
  return { sync, syncing };
}

/** The Zotero item: a quiet light for how sync stands, the details in its tooltip. */
export function zoteroItem(sync: ZoteroSyncStatus | undefined, syncing: boolean, now: number): StatusItem {
  const base = { id: "zotero", icon: "sync" };
  if (!sync?.configured)
    return { ...base, label: "Set up Zotero", tone: "off", title: "Zotero sync is not set up. Click to import from Zotero or keep a workspace in sync with it." };
  const synced = sync.syncedAt ?? null;
  const details = [
    sync.libraryName && `Library: ${sync.libraryName}`,
    `${sync.items.toLocaleString()} ${sync.items === 1 ? "item" : "items"} synced`,
    synced ? `Last synced ${ago(synced, now)} (${new Date(synced).toLocaleString()})` : "Not synced yet",
    sync.checkedAt && sync.checkedAt !== synced ? `Last checked ${ago(sync.checkedAt, now)}` : "",
    [sync.zoteroVersion && `Zotero ${sync.zoteroVersion}`, sync.pluginVersion && `Key Sync ${sync.pluginVersion}`].filter(Boolean).join(" · "),
  ].filter(Boolean);
  const title = (head: string, extra?: string | null) => [head, extra, ...details, "Click to see or change what syncs."].filter(Boolean).join("\n");
  if (syncing) return { ...base, label: "Syncing Zotero…", busy: true, title: title("Syncing with Zotero now") };
  if (sync.paused) return { ...base, label: "Zotero paused", icon: "pause", tone: "off", title: title("Zotero sync is paused") };
  switch (sync.connection) {
    case "not-running":
      return { ...base, label: "Zotero closed", tone: "idle", title: title("Zotero is not running. Key catches up on changes the next time Zotero is open.") };
    case "plugin-missing":
      return { ...base, label: "Zotero needs Key Sync", tone: "warning", title: title("Key Sync, the small plugin that tells Key what changes in Zotero, is missing. Click to install it.", sync.message) };
    case "unpaired":
      return { ...base, label: "Zotero not connected", tone: "warning", title: title("Key Sync in Zotero needs to be paired with Key again: copy the pairing code from Zotero › Settings › Key Sync.", sync.message) };
    case "error":
      return { ...base, label: "Zotero sync failed", tone: "error", title: title("The last sync did not finish. Key tries again on its own; nothing in Zotero was changed.", sync.message) };
    case "off":
      return { ...base, label: "Zotero sync off", tone: "off", title: title("Zotero sync is turned off") };
    default:
      return { ...base, label: synced ? `Zotero · ${ago(synced, now)}` : "Zotero", tone: "ready", title: title(synced ? "In sync with Zotero" : "Waiting for the first sync") };
  }
}

export function StatusBar({
  invoke,
  workspaceId,
  workspaceName,
  zoteroWorkspaceId,
  activeViewId,
  onOpenZotero,
  onOpenWorkspace,
  onOpenLibrary,
}: {
  invoke: Invoke;
  workspaceId?: string;
  workspaceName?: string;
  /** The dedicated Zotero workspace, if any (the window's own workspace shows first when it syncs too). */
  zoteroWorkspaceId?: string;
  activeViewId?: string | null;
  onOpenZotero: () => void;
  onOpenWorkspace: () => void;
  onOpenLibrary: () => void;
}) {
  const status = useLibraryStatus(invoke, workspaceId);
  // The window's own workspace when it syncs with Zotero, else the Zotero workspace.
  const own = useZoteroSync(invoke, workspaceId !== zoteroWorkspaceId ? workspaceId : undefined);
  const dedicated = useZoteroSync(invoke, zoteroWorkspaceId);
  const { sync, syncing } = own.sync?.configured ? own : dedicated;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // Native views' items.
  const [native, setNative] = useState<Record<string, StatusItem[]>>({});
  useEffect(() => {
    void bridge()
      .statusItems?.()
      .then((all) => setNative(all ?? {}))
      .catch(() => {});
    return bridge().on("status-items", (value) => {
      const { viewId, items } = value as { viewId: string; items: StatusItem[] };
      setNative((all) => {
        const next = { ...all };
        if (items.length) next[viewId] = items;
        else delete next[viewId];
        return next;
      });
    });
  }, []);
  useSyncExternalStore(subscribe, () => version);

  // Error notices: the latest stays until dismissed.
  const [notices, setNotices] = useState<Notice[]>([]);
  useEffect(() => {
    void bridge()
      .notices?.()
      .then((list) => setNotices((list ?? []).filter((n) => Date.now() - n.at < 10 * 60_000)))
      .catch(() => {});
    return bridge().on("app-notice", (value) => setNotices((list) => [...list.slice(-19), value as Notice]));
  }, []);
  const notice = notices.at(-1);

  const work = workItem(status);
  const autoExport = useAutoExportStatus(invoke, workspaceId);
  const markdownExport = useMarkdownExportStatus(invoke, workspaceId);
  // Nothing unless new items came in (feeds-ui.tsx).
  const inbox = inboxStatusItem(useFeedCounts(invoke, workspaceId));
  const fill = useFillStatus(invoke, workspaceId);
  const [fillRun, setFillRun] = useState<string>();
  const pauseIndexing = (paused: boolean) => { if (workspaceId) void libraryAction("library.index.control", { workspaceId, action: paused ? "pause" : "resume" }).catch(() => {}); };
  const continueOnBattery = () => void invoke("store_power_continue", {}, workspaceId).catch(() => {});

  const dom = activeViewId ? domItems.get(activeViewId) : undefined;
  const slot = activeViewId ? slots.get(activeViewId) : undefined;
  const viewItems = activeViewId ? (dom?.items ?? native[activeViewId] ?? []) : [];

  // One popover at a time, above the item that opened it; a view's goes with its focus.
  const [popover, setPopover] = useState<{ key: string; anchor: HTMLElement; label: string }>();
  const toggle = (key: string, anchor: HTMLElement, label: string) => setPopover((open) => (open?.key === key ? undefined : { key, anchor, label }));
  useEffect(() => setPopover((open) => (open?.key.startsWith("view:") ? undefined : open)), [activeViewId]);
  const workPanel = status?.activity ? (
    <ActivityPanel activity={status.activity} modelReady={status.model.state === "ready"} onPause={pauseIndexing} onContinue={continueOnBattery} power={status.power} backfill={status.backfill} references={status.references} />
  ) : undefined;
  const popoverContent = popover?.key === "work" ? workPanel : popover?.key.startsWith("view:") ? dom?.popover?.(popover.key.slice(5)) : undefined;
  const invokeView = (item: StatusItem, anchor: HTMLElement) => {
    if (!activeViewId) return;
    if (dom?.popover?.(item.id)) return toggle(`view:${item.id}`, anchor, item.title ?? item.label);
    if (dom) dom.invoke?.(item.id);
    else void bridge().invokeStatusItem(activeViewId, item.id);
  };

  // Short of room, the lowest-priority items go first (the shell's own included); nothing wraps.
  // Fixed items first, so they do not move when work comes and goes.
  const fixed: StatusItem[] = [
    ...(workspaceName ? [{ id: "workspace", label: workspaceName, icon: "folder", title: "Switch workspace", priority: 70 }] : []),
    { ...zoteroItem(sync, syncing, now), priority: 40 },
  ];
  const left: StatusItem[] = [
    ...fixed,
    ...(work ? [work] : []),
    ...(autoExport ? [autoExport] : []),
    ...(markdownExport ? [markdownExport] : []),
    ...(inbox ? [inbox] : []),
    ...(fill.item ? [fill.item] : []),
  ];
  const bar = useRef<HTMLElement>(null);
  const widths = useRef(new Map<string, number>());
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [, setRoom] = useState(0);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setRoom(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // The focused view's own places: in the bar while it has focus, faded in as tabs change.
  const docStart = useRef<HTMLSpanElement>(null);
  const docEnd = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const places: [HTMLElement | null, HTMLElement | undefined][] = [
      [docStart.current, slot?.start],
      [docEnd.current, slot?.end],
    ];
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const [holder, place] of places) {
      if (!holder) continue;
      holder.replaceChildren(...(place ? [place] : []));
      if (place && !still) holder.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: "ease-out" });
    }
  }, [slot]);

  // Short of room, the lowest-priority items go first, the shell's own, the view's and the
  // view's own cells alike (those are hidden here directly: they are the view's to render).
  const fits = [...left, ...viewItems];
  const fit = useRef<() => void>(() => {});
  fit.current = () => {
    const el = bar.current;
    if (!el) return;
    for (const node of el.querySelectorAll<HTMLElement>(".kx-status-side > [data-status-item], .kx-status-doc [data-status-item]"))
      if (!node.hidden) widths.current.set(node.dataset.statusItem!, node.offsetWidth);
    const notice = el.querySelector<HTMLElement>(".kx-status-notice")?.offsetWidth ?? 0;
    const style = getComputedStyle(el);
    const cells = (holder: HTMLElement | null) =>
      [...(holder?.querySelectorAll<HTMLElement>("[data-status-item]") ?? [])].filter((node) => !node.parentElement?.closest("[data-status-item]"));
    const own = [...cells(docStart.current), ...cells(docEnd.current)];
    // What the view's groups take besides their cells (the line before the document's items).
    const frames = [...el.querySelectorAll<HTMLElement>(".kx-status-doc .kr-status-hosted")].reduce((sum, group) => {
      const g = getComputedStyle(group);
      const cellsWidth = [...group.children].reduce((w, child) => w + (child instanceof HTMLElement && !child.hidden ? child.offsetWidth : 0), 0);
      return sum + Math.max(0, group.offsetWidth + (parseFloat(g.marginLeft) || 0) + (parseFloat(g.marginRight) || 0) - cellsWidth);
    }, 0);
    // Less the padding, the gap between the two sides and the notice (which always stays).
    const space = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - parseFloat(style.columnGap || "0") - notice - frames - 8;
    const startCells = cells(docStart.current).map(cellOf);
    const endCells = cells(docEnd.current).map(cellOf);
    const next = overflowingStatusItems(
      [...fixed, ...startCells, ...left.slice(fixed.length), ...viewItems, ...endCells].map((item) => ({ id: item.id, width: widths.current.get(item.id) ?? 0, priority: item.priority })),
      space,
      2,
    );
    for (const node of own) node.hidden = next.has(node.dataset.statusItem!);
    const shell = new Set(fits.map((item) => item.id).filter((id) => next.has(id)));
    if ([...shell].join() !== [...hidden].join()) setHidden(shell);
  };
  useLayoutEffect(() => fit.current());
  // What the view renders into its places changes without the bar (a word count while typing):
  // fitted again once per frame.
  useEffect(() => {
    if (!slot) return;
    let frame = 0;
    const watch = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(() => ((frame = 0), fit.current()));
    });
    for (const place of [slot.start, slot.end]) watch.observe(place, { childList: true, subtree: true, characterData: true });
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [slot]);

  const shellItem = (item: StatusItem) => (
    <Item
      key={item.id}
      item={item}
      hidden={hidden.has(item.id)}
      className={item.id === "work" ? "kx-status-work" : ""}
      expanded={item.id === "work" && workPanel ? popover?.key === "work" : undefined}
      onClick={(anchor) =>
        item.id === "zotero"
          ? onOpenZotero()
          : item.id === "autoexport"
            ? openWorkspaceSettings("citations", workspaceId)
          : item.id === "md-export"
            ? openWorkspaceSettings("markdown", workspaceId)
          : item.id === "inbox"
            ? openInbox(workspaceId)
          : item.id === "fill"
            ? setFillRun(fill.runId)
          : item.id === "workspace"
            ? onOpenWorkspace()
            : workPanel
              ? toggle("work", anchor, "Indexing activity")
              : onOpenLibrary()
      }
    />
  );
  return (
    <footer ref={bar} className="kx-status-bar" role="contentinfo" aria-label="Status" style={{ height: STATUS_BAR_HEIGHT }}>
      <div className="kx-status-side">
        <VimModeIndicator />
        {fixed.map(shellItem)}
        <span ref={docStart} className="kx-status-doc kx-status-doc-start" />
        {left.slice(fixed.length).map(shellItem)}
        {notice && (
          <span className="kx-status-notice" data-level={notice.level} role="status" aria-live="polite">
            <button
              type="button"
              className="kx-status-item"
              title={`${[notice.message, notice.detail].filter(Boolean).join("\n\n")}\n\nClick to copy. Details are in the log (Key › logs › key.log).`}
              onClick={() => void navigator.clipboard?.writeText([notice.message, notice.detail].filter(Boolean).join("\n\n")).catch(() => {})}
            >
              <Icon name={notice.level === "info" ? "info" : "warning"} size={12} />
              <span className="kx-status-label">{notice.message}</span>
              {notices.length > 1 && <span className="kx-status-count">{notices.length}</span>}
            </button>
            <button type="button" className="kx-status-dismiss" aria-label="Dismiss" title="Dismiss" onClick={() => setNotices([])}>
              <Icon name="close" size={10} />
            </button>
          </span>
        )}
      </div>
      <div className="kx-status-side kx-status-context" data-view={activeViewId ?? undefined}>
        {viewItems.map((item) => (
          <Item
            key={item.id}
            item={item}
            hidden={hidden.has(item.id)}
            expanded={dom?.popover?.(item.id) ? popover?.key === `view:${item.id}` : undefined}
            onClick={(anchor) => invokeView(item, anchor)}
          />
        ))}
        <span ref={docEnd} className="kx-status-doc kx-status-doc-end" />
      </div>
      {popover && popoverContent && (
        <StatusPopover key={popover.key} anchor={popover.anchor} label={popover.label} onClose={() => setPopover(undefined)}>
          {popoverContent}
        </StatusPopover>
      )}
      {fillRun && workspaceId && <FillSheet invoke={invoke} workspaceId={workspaceId} targets={[]} runId={fillRun} onClose={() => setFillRun(undefined)} onSaved={() => {}} />}
    </footer>
  );
}

/** A view's own cell, as the bar ranks it. */
const cellOf = (node: HTMLElement) => ({ id: node.dataset.statusItem!, priority: Number(node.dataset.priority) || undefined });

/** Background work in the library: indexing (with its progress), a pause, or OpenAlex lookups. */
function workItem(status: LibraryStatus | undefined): StatusItem | undefined {
  const activity = status?.activity;
  if (!status) return undefined;
  // A model downloading (on first need, or the user asked) is the work going on.
  const download = modelsWorkItem(status.models);
  if (download && !(activity && isActive(activity))) return download;
  if (activity && (isActive(activity) || (activity.paused && olderSources(status.backfill) > 0))) {
    const { label, fraction } = activityLabel(activity, status.power);
    const held = activity.held && !activity.paused && !activity.reading && !activity.embedding;
    return {
      id: "work",
      label,
      ...(activity.paused || held ? { icon: "pause" } : fraction === undefined ? { busy: true } : { progress: fraction }),
      title: held
        ? "Key waits to index the rest to save power; sources you open are still indexed. Click for Continue anyway."
        : activity.paused
        ? "Indexing is paused. Search works on what is already indexed. Resume in Settings › Search & indexing."
        : `Reading ${activity.reading?.title ?? activity.embedding?.title ?? "your sources"} so search can find it. This runs on this Mac.`,
      priority: 90,
    };
  }
  // A PDF's references being found or looked up, once indexing is quiet.
  const references = referencesProgress(status.references);
  if (references)
    return {
      id: "work",
      label: references.label,
      ...(references.fraction === undefined ? { busy: true } : { progress: references.fraction }),
      title: `Finding the reference list${status.references?.title ? ` of ${status.references.title}` : ""} and linking each entry to the work it names`,
      priority: 90,
    };
  if (status.enrichment)
    return {
      id: "work",
      label: `Looking up ${status.enrichment.toLocaleString()}`,
      icon: "globe",
      title: `${status.enrichment.toLocaleString()} sources waiting to have their details filled in from OpenAlex, a free catalogue of scholarly works. Only identifiers and titles are sent.`,
      priority: 90,
    };
  return undefined;
}
