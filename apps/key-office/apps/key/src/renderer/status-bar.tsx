import { useOverlayFrames } from "./overlay-frames";
// The window's status bar (contract in shared/status-items.ts). Left: the workspace and what
// plugins contribute (Zotero sync, background work, exports; contributions/status.tsx), plus the
// latest error notice (main/app-notices.ts). Right: the
// focused view's items, from native views over IPC or from DOM views via useStatusItems.
// A document tab's editor puts its own items in too (useStatusSlot): the document's after the
// workspace and Zotero, the view's (view buttons, zoom) at the right end.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";
import { useAnchoredOverlay } from "@key/design-system/anchored";
import "./status-bar.css";
import { Icon, isIconName, type IconName } from "./icons";
import { ProgressRing } from "./progress-ring";
import type { Invoke } from "./library-api";
import { statusItems, statusWhenContext, type ContributedStatus, type StatusContext } from "./contributions/status";
import { useContributionPoint } from "./contributions/registry";
import { accepts } from "./contributions/when";
import { VimModeIndicator } from "./vim/VimModeIndicator";
import { commandRegistry } from "./commands/registry";
import { showMenu } from "./item-ui";
import { useShellLayout } from "./theme/layout-store";
import { customiseBar, quickActions, resolvePin, runPin, setPinned } from "./contributions/quick-actions";
import { arrangeBar, barsFor } from "../shared/bars";
import { overflowingStatusItems, sanitizeStatusItems, STATUS_BAR_HEIGHT, type StatusItem } from "../shared/status-items";
import { ActionMark, Waiting, useActionOn, type ActionKind, type WaitingKind } from "./motion";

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

/** A busy item that names its icon waits in that icon's own way; any other gets the plain spinner. */
const BUSY_KIND: Partial<Record<IconName, WaitingKind>> = {
  sync: "syncing",
  indexing: "indexing",
  references: "references",
  sparkle: "agent",
  databaseSearch: "details",
  import: "importing",
  search: "search",
};

/** How a busy item ends when it ends well (its tone is "ready"). */
const DONE_MARK: Partial<Record<IconName, ActionKind>> = { sync: "synced" };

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
  // The item was busy and came out well: its icon's own ending, once.
  const ended = useActionOn(!item.busy && item.tone === "ready", 1400, item.id);
  const content = (
    <>
      {item.busy && icon && BUSY_KIND[icon] ? (
        <Waiting kind={BUSY_KIND[icon]} size={12} />
      ) : ended && icon && DONE_MARK[icon] ? (
        <ActionMark kind={DONE_MARK[icon]} size={12} />
      ) : item.progress !== undefined || item.busy ? (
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
  // Native views (a PDF, a web page) draw above the shell: while the popover is open they
  // stand still as pictures, as under the drawer, so it can hang over them.
  const frames = useOverlayFrames("status-popover");
  // Above the item, its leading edge on the item's, inside the window.
  useAnchoredOverlay(true, box, anchor, { placement: "top-start", gap: 6 });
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
      <div ref={box} className="kx-status-popover" role="dialog" aria-label={label}>
        {children}
      </div>
    </>,
    document.body,
  );
}

type StatusBarProps = Parameters<typeof StatusBarBody>[0];
/** The bar, drawn again from scratch when a plugin's items come or go (their hooks change). */
export function StatusBar(props: StatusBarProps) {
  const revision = useContributionPoint(statusItems);
  return <StatusBarBody key={revision} {...props} />;
}

function StatusBarBody({
  invoke,
  workspaceId,
  workspaceName,
  workspaces,
  activeViewId,
  onOpenWorkspace,
  onOpenLibrary,
}: {
  invoke: Invoke;
  workspaceId?: string;
  workspaceName?: string;
  workspaces: StatusContext["workspaces"];
  activeViewId?: string | null;
  onOpenWorkspace: () => void;
  onOpenLibrary: () => void;
}) {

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

  // Plugins' items (Zotero, background work, exports, the Inbox, fills): every hook runs, then
  // their when-conditions pick. Of two items with one id, the first in order shows.
  const statusCx: StatusContext = { invoke, workspaceId, workspaces, openLibrary: onOpenLibrary };
  const contributed = statusItems
    .all()
    .map((entry) => ({ entry, shown: entry.native.use(statusCx) }))
    .filter((c): c is { entry: typeof c.entry; shown: ContributedStatus } => !!c.shown && accepts(c.entry.data.when, statusWhenContext(statusCx)))
    .filter((c, i, all) => !c.shown.item || all.findIndex((o) => o.shown.item?.id === c.shown.item!.id) === i);
  // S12: the person's order and hidden items (shared/bars.ts), and their pins after the rest.
  useContributionPoint(quickActions);
  useSyncExternalStore(commandRegistry.subscribe, commandRegistry.snapshot);
  const barChoice = barsFor(useShellLayout(), workspaceId).bottomBar;
  const arranged = arrangeBar(contributed.map((c) => ({ id: `${c.entry.owner}/${c.entry.data.id}`, value: c })), barChoice).filter((a) => !a.hidden);
  const shownContributed = arranged.flatMap((a) => (a.kind === "entry" ? [a.value] : []));
  const leading = shownContributed.filter((c) => c.entry.data.leading);
  const trailing = shownContributed.filter((c) => !c.entry.data.leading);
  const pins = arranged.flatMap((a) => {
    const pin = a.kind === "pin" ? resolvePin(a.target) : undefined;
    return pin ? [pin] : [];
  });
  const pinItems: StatusItem[] = pins.map((pin) => ({ id: `pin:${pin.target}`, label: pin.title, icon: pin.icon, title: pin.title, priority: 20 }));
  const byItem = (id: string) => contributed.find((c) => c.shown.item?.id === id)?.shown;

  const dom = activeViewId ? domItems.get(activeViewId) : undefined;
  const slot = activeViewId ? slots.get(activeViewId) : undefined;
  const viewItems = activeViewId ? (dom?.items ?? native[activeViewId] ?? []) : [];

  // One popover at a time, above the item that opened it; a view's goes with its focus.
  const [popover, setPopover] = useState<{ key: string; anchor: HTMLElement; label: string }>();
  const toggle = (key: string, anchor: HTMLElement, label: string) => setPopover((open) => (open?.key === key ? undefined : { key, anchor, label }));
  useEffect(() => setPopover((open) => (open?.key.startsWith("view:") ? undefined : open)), [activeViewId]);
  const popoverContent = popover?.key.startsWith("item:") ? byItem(popover.key.slice(5))?.popover?.content : popover?.key.startsWith("view:") ? dom?.popover?.(popover.key.slice(5)) : undefined;
  const invokeView = (item: StatusItem, anchor: HTMLElement) => {
    if (!activeViewId) return;
    if (dom?.popover?.(item.id)) return toggle(`view:${item.id}`, anchor, item.title ?? item.label);
    if (dom) dom.invoke?.(item.id);
    else void bridge().invokeStatusItem(activeViewId, item.id);
  };

  // Short of room, the lowest-priority items go first (the shell's own included); nothing wraps.
  // Fixed items first, so they do not move when work comes and goes.
  const fixed: StatusItem[] = [
    ...(workspaceName ? [{ id: "workspace", label: workspaceName, icon: "workspace", title: "Switch workspace", priority: 70 }] : []),
    ...leading.flatMap((c) => (c.shown.item ? [c.shown.item] : [])),
  ];
  const left: StatusItem[] = [
    ...fixed,
    ...trailing.flatMap((c) => (c.shown.item ? [c.shown.item] : [])),
    ...pinItems,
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

  const shellItem = (item: StatusItem) => {
    const pin = item.id.startsWith("pin:") ? pins.find((p) => `pin:${p.target}` === item.id) : undefined;
    if (pin) return <Item key={item.id} item={item} hidden={hidden.has(item.id)} onClick={() => void runPin(pin, (action, params) => invoke(action, params)).catch(() => {})} />;
    const shown = byItem(item.id);
    return (
      <Item
        key={item.id}
        item={item}
        hidden={hidden.has(item.id)}
        className={shown?.className ?? ""}
        expanded={shown?.popover ? popover?.key === `item:${item.id}` : undefined}
        onClick={(anchor) =>
          !shown ? onOpenWorkspace() : shown.popover ? toggle(`item:${item.id}`, anchor, shown.popover.label) : shown.onClick?.(anchor)
        }
      />
    );
  };
  return (
    <footer
      ref={bar}
      className="kx-status-bar"
      role="contentinfo"
      aria-label="Status"
      style={{ height: STATUS_BAR_HEIGHT }}
      onContextMenu={(e) => {
        // A view's own cells keep their menus.
        if (e.defaultPrevented) return;
        e.preventDefault();
        const pinned = (e.target as HTMLElement).closest<HTMLElement>("[data-status-item^='pin:']")?.dataset.statusItem?.slice(4);
        showMenu({
          x: e.clientX,
          y: e.clientY,
          entries: [
            ...(pinned ? [{ label: "Unpin from Bottom Bar", icon: "pin" as const, run: () => void setPinned("bottomBar", pinned, false, workspaceId).catch(() => {}) }] : []),
            { label: "Customise Bottom Bar…", icon: "layout", run: () => customiseBar("bottomBar") },
          ],
        });
      }}
    >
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
      {contributed.map((c) => c.shown.extra && <Fragment key={c.entry.data.id}>{c.shown.extra}</Fragment>)}
    </footer>
  );
}

/** A view's own cell, as the bar ranks it. */
const cellOf = (node: HTMLElement) => ({ id: node.dataset.statusItem!, priority: Number(node.dataset.priority) || undefined });
