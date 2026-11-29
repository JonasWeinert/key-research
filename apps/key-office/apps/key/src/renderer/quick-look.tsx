// Key's Quick Look: one floating preview over the window, as macOS Quick Look is a panel
// over Finder rather than a sheet. It grows from the row or card it shows and shrinks back
// to it; the list behind keeps the keyboard, so ↑/↓ move the list's selection and the preview
// follows (a view's own order when it gives one: search results, a canvas's cards, the
// Inbox). Space, ⌘Y and Esc close it, a press outside the panel and its list too; ↩ opens
// the item (⌥↩ beside). Its actions: Open, Open beside, the view's own (Add to library …),
// Copy citation, Share, Show in Finder and the item's whole menu. The body is ItemDetail,
// the same details the search picker shows. State and rules: quick-look-model.ts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "@key-reader/ui/dismiss";
import { ItemDetail, WorkDetail, previewPath } from "./item-detail";
import { itemMenuEntries, showMenu, useItemInfo, useSelectedItems } from "./item-ui";
import { copyCitation, describeItem, openItemAt, shellContext, type ItemInfo } from "./item-actions";
import { bridge } from "./library-api";
import { itemFromHref } from "./note-editor";
import { openShare, selectionTarget } from "./share/share";
import { prefetchThumbnail } from "./thumbnails";
import { Icon } from "./icons";
import {
  clearLook,
  elementForKey,
  entryOf,
  followLook,
  itemElementOf,
  listOf,
  lookActionsFor,
  lookState,
  rowsOf,
  setLookCloser,
  stepIndex,
  subscribeLook,
  type LookAction,
  type LookEntry,
  type LookRequest,
} from "./quick-look-model";
import "./quick-look.css";
// Add to library / Inbox for web results and linked files (the source move).
import "./source-move-look";

type Frame = { id: string; image: string; x: number; y: number; width: number; height: number };

/** Native views (a PDF, a web page) draw above the shell: while Quick Look is open they
 *  stand still as pictures, so it can float over them (as Share does). */
function useNativeFrames() {
  const [frames, setFrames] = useState<Frame[]>([]);
  useEffect(() => {
    const id = `look-${crypto.randomUUID()}`;
    let open = true;
    void (bridge()?.tabAction?.("global-overlay-open", { id }) as Promise<{ frames?: Frame[] }> | undefined)?.then((r) => open && setFrames(r?.frames ?? [])).catch(() => {});
    const off = bridge()?.on?.("global-overlay-frames", (value) => {
      const result = value as { id: string; frames: Frame[] };
      if (result.id === id) setFrames(result.frames);
    });
    return () => {
      open = false;
      off?.();
      void bridge()?.tabAction?.("global-overlay-close", { id })?.catch(() => {});
    };
  }, []);
  return frames;
}

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** Grows the panel from `from` (or fades it in), or shrinks it back there. */
function zoom(el: HTMLElement, from: DOMRect | undefined, direction: "in" | "out", done?: () => void) {
  if (typeof el.animate !== "function") return done?.();
  const to = el.getBoundingClientRect();
  const reduce = reducedMotion();
  let frames: Keyframe[];
  if (reduce) frames = [{ opacity: 0 }, { opacity: 1 }];
  else if (from && from.width > 4 && from.height > 4 && to.width && to.height) {
    const start = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`;
    frames = [
      { transform: start, opacity: 0.35, borderRadius: "6px" },
      { transform: "none", opacity: 1 },
    ];
  } else frames = [{ transform: "scale(0.96)", opacity: 0 }, { transform: "none", opacity: 1 }];
  if (direction === "out") frames.reverse();
  const animation = el.animate(frames, { duration: reduce ? 120 : direction === "in" ? 260 : 190, easing: EASE, fill: "both" });
  animation.onfinish = () => done?.();
  animation.oncancel = () => done?.();
}

const entryFromElement = (el: Element): LookEntry | undefined => {
  const item = itemFromHref(el.getAttribute("data-item"));
  return item ? entryOf(item, el.getAttribute("data-item-title") ?? undefined) : undefined;
};
const focusableRow = (el: HTMLElement | null) => el?.closest<HTMLElement>("[tabindex]:not([tabindex='-1']), button, a[href], tr[tabindex]") ?? null;
const typingIn = (el: Element | null) => !!el?.closest?.("input, textarea, select, [contenteditable='true']");

export default function QuickLook() {
  const request = useSyncExternalStore(subscribeLook, lookState);
  // Keyed by opening, so each opening grows from its own row.
  return request ? <Panel key={request.session} request={request} /> : null;
}

function Panel({ request }: { request: LookRequest }) {
  const { invoke, workspaceId } = shellContext();
  const panel = useRef<HTMLDivElement>(null);
  const frames = useNativeFrames();
  const entry = request.entry;
  const info = useItemInfo(invoke, workspaceId, entry.item);
  const closing = useRef(false);
  // The list it opened from (arrows, presses that keep it open) and what had the focus.
  const list = useRef<Element | null>(listOf(request.origin ?? (document.activeElement as Element | null)));
  const returnFocus = useRef<Element | null>(document.activeElement);

  // ── where in its list ──
  const sequence = useMemo<LookEntry[] | undefined>(() => {
    if (request.entries) return request.entries;
    const rows = list.current?.isConnected ? rowsOf(list.current) : [];
    return rows.length > 1 ? rows.map(entryFromElement).filter((e): e is LookEntry => !!e) : undefined;
  }, [request.entries, entry.key]);
  const index = sequence ? sequence.findIndex((e) => e.key === entry.key) : -1;

  // ── open and close ──
  useLayoutEffect(() => {
    document.documentElement.classList.add("kx-look-open");
    if (panel.current) zoom(panel.current, request.from, "in");
    return () => document.documentElement.classList.remove("kx-look-open");
  }, []);
  const restoreFocus = () => {
    const active = document.activeElement;
    if (active && active !== document.body && !panel.current?.contains(active)) return;
    const row = focusableRow(elementForKey(entry.key, list.current));
    const back = returnFocus.current;
    const moved = row && list.current?.contains(row) && back && list.current.contains(back);
    const target = (moved ? row : back) as HTMLElement | null;
    if (target?.isConnected) target.focus({ preventScroll: true });
  };
  const close = (animate = true) => {
    if (closing.current) return;
    closing.current = true;
    const el = panel.current;
    const finish = () => {
      clearLook();
      restoreFocus();
    };
    if (!el || !animate) return finish();
    const back = elementForKey(entry.key, list.current);
    zoom(el, back?.getBoundingClientRect(), "out", finish);
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    setLookCloser(() => closeRef.current());
    return () => setLookCloser(undefined);
  }, []);
  // Presses outside the panel and its list, Escape (topmost overlay first), other views.
  useDismiss(true, {
    refs: [panel],
    inside: (target) => !!list.current?.contains(target),
    kind: "passive",
    scroll: false,
    onDismiss: (reason) => close(reason !== "switch" && reason !== "blur"),
  });

  const open = (placement: "tab" | "split") => {
    close(false);
    if (request.onOpen) request.onOpen(entry, placement);
    else if (entry.item) openItemAt(entry.item, placement, info?.title ?? entry.title);
  };

  // ── moving through the list ──
  const moveTo = (next: LookEntry, at: number) => {
    request.onMove?.(next, at);
    const row = request.entries ? null : elementForKey(next.key, list.current);
    if (row) {
      row.scrollIntoView({ block: "nearest" });
      const focusable = focusableRow(row);
      if (focusable && list.current?.contains(focusable)) focusable.focus({ preventScroll: true });
    }
    followLook(next);
  };
  const step = (delta: number) => {
    if (!sequence?.length) return;
    const at = stepIndex(sequence.length, index, delta);
    if (at >= 0 && at !== index) moveTo(sequence[at], at);
  };
  const stepRef = useRef(step);
  stepRef.current = step;
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || closing.current) return;
      const active = document.activeElement;
      // A menu or popover over the preview (its More menu, Share) has the keys.
      if (active?.closest?.(".kx-item-menu, .kx-share, [role='menu']")) return;
      const current = lookState();
      if (!current) return;
      const mod = e.metaKey || e.ctrlKey;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      const field = typingIn(active) ? (active as HTMLInputElement) : null;
      if (e.key === " " && !mod && !e.altKey && !(field && "value" in field && field.value)) return stop(), closeRef.current();
      if (e.metaKey && !e.shiftKey && e.key.toLowerCase() === "y") return stop(), closeRef.current();
      if (e.key === "Enter" && !mod && !e.shiftKey && !e.isComposing) return stop(), openRef.current(e.altKey ? "split" : "tab");
      const vertical = e.key === "ArrowDown" || e.key === "ArrowUp";
      const horizontal = e.key === "ArrowRight" || e.key === "ArrowLeft";
      if (!(vertical || horizontal) || mod || e.altKey || e.shiftKey) return;
      const delta = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
      // The view's own order (search results, cards): Quick Look moves and tells it.
      if (current.entries) return stop(), stepRef.current(delta);
      if (field) return;
      // A list that moves by itself: let it, and follow its selection or focus; step here
      // only if it didn't move (a list without keyboard selection).
      if (vertical && list.current?.contains(active)) {
        const before = current.entry.key;
        requestAnimationFrame(() => requestAnimationFrame(() => lookState()?.entry.key === before && stepRef.current(delta)));
        return;
      }
      stop();
      stepRef.current(delta);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  // Follow the list: its selection (the library, highlights, canvas) or the row the focus
  // moved to (the sidebar, linked folders), when the view gave no order of its own.
  const selection = useSelectedItems();
  const seen = useRef(selection);
  useEffect(() => {
    if (seen.current === selection) return;
    seen.current = selection;
    if (request.entries || selection.length !== 1 || closing.current) return;
    followLook(entryOf(selection[0]));
  }, [selection]);
  useEffect(() => {
    const focus = (e: FocusEvent) => {
      const target = e.target as Element | null;
      if (lookState()?.entries || closing.current || !target || panel.current?.contains(target)) return;
      const el = itemElementOf(target);
      const next = el && (!list.current || list.current.contains(el)) ? entryFromElement(el) : undefined;
      if (next) followLook(next);
    };
    document.addEventListener("focusin", focus);
    return () => document.removeEventListener("focusin", focus);
  }, []);

  // The neighbours are read and drawn ahead, so stepping shows them at once.
  useEffect(() => {
    if (!sequence || index < 0 || !invoke || !workspaceId) return;
    const timer = setTimeout(() => {
      for (const at of [index + 1, index - 1]) {
        const item = sequence[at]?.item;
        if (item) void describeItem(invoke, workspaceId, item).then((found) => prefetchThumbnail(previewPath(found), 720));
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [entry.key, sequence]);

  const title = info?.title ?? entry.title ?? entry.work?.title ?? "Untitled";
  const actions = <LookActions entry={entry} info={info} request={request} onOpen={open} />;
  return createPortal(
    <>
      {frames.map((frame) => (
        <img key={frame.id} className="key-native-overlay-frame" alt="" draggable={false} src={frame.image} style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }} />
      ))}
      <div ref={panel} className="kx-look" role="dialog" aria-modal="false" aria-label={`Quick Look: ${title}`} data-entry={entry.key} style={{ transformOrigin: "0 0" }}>
        <div className="kx-look-bar">
          <button type="button" className="kx-look-close" aria-label="Close Quick Look" title="Close (Space)" onMouseDown={(e) => e.preventDefault()} onClick={() => close()}>
            <Icon name="close" size={12} />
          </button>
          {sequence && index >= 0 && sequence.length > 1 && (
            <span className="kx-look-place" aria-live="polite">
              <span className="kx-look-steps">
                <button type="button" aria-label="Previous" title="Previous (↑)" disabled={index <= 0} onMouseDown={(e) => e.preventDefault()} onClick={() => step(-1)}>
                  <Icon name="chevronUp" size={12} />
                </button>
                <button type="button" aria-label="Next" title="Next (↓)" disabled={index >= sequence.length - 1} onMouseDown={(e) => e.preventDefault()} onClick={() => step(1)}>
                  <Icon name="chevronDown" size={12} />
                </button>
              </span>
              {index + 1} of {sequence.length}
            </span>
          )}
        </div>
        <div className="kx-look-scroll">
          <div key={entry.key} className="kx-look-content">
            {entry.work ? <WorkDetail work={entry.work} size="look" actions={actions} /> : entry.item && <ItemDetail item={entry.item} info={info} size="look" actions={actions} />}
          </div>
        </div>
        <footer className="kx-look-keys" aria-hidden>
          {sequence && sequence.length > 1 && (
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd> browse
            </span>
          )}
          <span>
            <kbd>↩</kbd> open
          </span>
          {entry.item && (
            <span>
              <kbd>⌥↩</kbd> beside
            </span>
          )}
          <span>
            <kbd>Space</kbd> close
          </span>
        </footer>
      </div>
    </>,
    document.body,
  );
}

function LookActions({ entry, info, request, onOpen }: { entry: LookEntry; info?: ItemInfo; request: LookRequest; onOpen: (placement: "tab" | "split") => void }) {
  const { invoke, workspaceId } = shellContext();
  const item = entry.item;
  const title = info?.title ?? entry.title ?? "Untitled";
  const citable = !!info?.source && (item?.kind === "source");
  const path = info?.file && !info.file.missing ? info.file.path : info?.source?.filePath;
  const own: LookAction[] = [...(request.actions?.(entry) ?? []), ...lookActionsFor(entry, info)];
  const keep = (e: React.MouseEvent) => e.preventDefault();
  const run = (action: LookAction) => (e: React.MouseEvent<HTMLButtonElement>) => void action.run(e.currentTarget);
  return (
    <>
      <button type="button" className="kx-look-action kx-primary" onMouseDown={keep} onClick={() => onOpen("tab")} disabled={!item && !request.onOpen}>
        Open <kbd>↩</kbd>
      </button>
      {item && (
        <button type="button" className="kx-look-action" onMouseDown={keep} onClick={() => onOpen("split")} title="Open beside (⌥↩)">
          <Icon name="split" size={13} /> Open beside
        </button>
      )}
      {own.map((action) => (
        <button key={action.id} type="button" className={`kx-look-action${action.primary ? " kx-accent" : ""}`} disabled={action.disabled} onMouseDown={keep} onClick={run(action)} title={action.shortcut ? `${action.label} (${action.shortcut})` : undefined}>
          {action.icon && <Icon name={action.icon} size={13} />} {action.label}
        </button>
      ))}
      {citable && invoke && workspaceId && (
        <button type="button" className="kx-look-action" onMouseDown={keep} onClick={() => void copyCitation(invoke, workspaceId, [item!])} title="Copy reference (⌘⇧C)">
          <Icon name="quote" size={13} /> Copy citation
        </button>
      )}
      {item && (
        <button
          type="button"
          className="kx-look-action kx-look-icon"
          aria-label="Share"
          title="Share"
          onMouseDown={keep}
          onClick={(e) => openShare({ target: { ...selectionTarget([{ ...item, title }], workspaceId), ...(path ? { path } : {}) }, anchor: e.currentTarget })}
        >
          <Icon name="share" size={13} />
        </button>
      )}
      {path && (
        <button type="button" className="kx-look-action kx-look-icon" aria-label="Show in Finder" title="Show in Finder" onMouseDown={keep} onClick={() => void bridge().revealPath(path)}>
          <Icon name="folder" size={13} />
        </button>
      )}
      {item && (
        <button
          type="button"
          className="kx-look-action kx-look-icon"
          aria-label="More actions"
          title="More"
          onMouseDown={keep}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const entries = itemMenuEntries([{ item, title }]).filter((m) => m === "-" || m.label !== "Quick Look");
            showMenu({ x: rect.left, y: rect.bottom + 4, entries });
          }}
        >
          <Icon name="more" size={13} />
        </button>
      )}
    </>
  );
}
