// Pane-aware overflow: headers, toolbars, tab rows and chip rows that fit the pane they are in,
// not the window. Nothing is ever dropped: whatever does not fit stays one click away, in a
// "More" menu, a "N more" tab pop-up or a "+N" / "Filters" pop-up. Everything is measured on the
// row's own box (a ResizeObserver), so a 20% split behaves like a narrow window.
//
//   <OverflowToolbar label="Library actions">
//     <OverflowItem id="add" priority={0} collapse="icon" label="Add">…</OverflowItem>
//     <OverflowItem id="zotero" priority={3} label="Import from Zotero">…</OverflowItem>
//   </OverflowToolbar>
//
// Priority 0 never leaves the row; higher numbers leave first. `collapse="icon"` items first
// drop their label (anything marked `data-ovf-label` or `.kui-ovf-label`), then leave.
//
//   <OverflowTabs label="Views" value={v} onChange={setV} tabs={[{ id, label, badge }]} />
//   <ChipRow label="Kinds" chips={[{ id, label, count, pressed, onToggle }]} />
//
// Ported from the design explorer's prototypes (docs/design/explorer/explorer.js).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { anchorTo, type Placement } from "./anchored";

/* ───────────── Pane tiers ───────────── */

/** The shared container breakpoints of a content pane (px of the pane's inline size). */
export const PANE_TIERS = { narrow: 520, wide: 760 } as const;
export type PaneTier = "narrow" | "medium" | "wide";
export const paneTier = (width: number): PaneTier => (width < PANE_TIERS.narrow ? "narrow" : width < PANE_TIERS.wide ? "medium" : "wide");

/** The tier of the element's own width, kept current as it resizes. */
export function usePaneTier(ref: RefObject<Element | null>): PaneTier {
  const [tier, setTier] = useState<PaneTier>("wide");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setTier(paneTier(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return tier;
}

/** Writes `data-pane-tier` on every element matching `selector` (the shell's content panes), so
 *  stylesheets can say `[data-pane-tier="narrow"] .x { … }` and stay off the viewport. */
export function trackPaneTiers(selector: string, root: Document = document) {
  if (typeof ResizeObserver === "undefined") return () => {};
  const ro = new ResizeObserver((entries) => {
    for (const e of entries) {
      const el = e.target as HTMLElement;
      const tier = paneTier(e.contentRect.width);
      if (el.dataset.paneTier !== tier) el.dataset.paneTier = tier;
    }
  });
  const seen = new WeakSet<Element>();
  const scan = () => {
    for (const el of root.querySelectorAll(selector)) {
      if (seen.has(el)) continue;
      seen.add(el);
      ro.observe(el);
    }
  };
  scan();
  const mo = new MutationObserver(scan);
  mo.observe(root.body ?? root.documentElement, { childList: true, subtree: true });
  return () => {
    mo.disconnect();
    ro.disconnect();
  };
}

/* ───────────── The menu every overflow opens ───────────── */

export interface OverflowEntry {
  id: string;
  label: ReactNode;
  icon?: ReactNode;
  /** A count or value shown after the label. */
  detail?: ReactNode;
  /** A check mark: a pressed chip, the current tab. */
  checked?: boolean;
  disabled?: boolean;
  /** A section heading drawn before this entry. */
  section?: string;
  onSelect: () => void;
}

export function OverflowMenu({
  anchor,
  entries,
  label,
  onClose,
  placement = "bottom-end",
  checkable,
}: {
  anchor: Element;
  entries: OverflowEntry[];
  label: string;
  onClose: (refocus: boolean) => void;
  placement?: Placement;
  /** Leave room for check marks (a list of choices rather than of commands). */
  checkable?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const stop = anchorTo(anchor, el, { placement });
    el.querySelector<HTMLElement>("[role^=menuitem]:not(:disabled)")?.focus({ preventScroll: true });
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (el.contains(t) || anchor.contains(t)) return;
      close.current(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close.current(true);
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", () => close.current(false), { once: true });
    return () => {
      stop();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [anchor, placement]);
  const move = (e: ReactKeyboardEvent) => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    if (e.key === "ArrowDown") next = items[(at + 1) % items.length];
    else if (e.key === "ArrowUp") next = items[(at - 1 + items.length) % items.length];
    else if (e.key === "Home") next = items[0];
    else if (e.key === "End") next = items.at(-1);
    else if (e.key === "Tab") return close.current(false);
    if (!next) return;
    e.preventDefault();
    next.focus();
  };
  let lastSection: string | undefined;
  return createPortal(
    <div ref={box} className="kx-menu-popover kx-context-menu kui-overflow-menu" role="menu" aria-label={label} data-checkable={checkable || undefined} onKeyDown={move}>
      {entries.map((e) => {
        const heading = e.section && e.section !== lastSection ? e.section : null;
        lastSection = e.section;
        return (
          <FragmentRow key={e.id} heading={heading}>
            <button
              type="button"
              role={checkable ? "menuitemcheckbox" : "menuitem"}
              aria-checked={checkable ? !!e.checked : undefined}
              disabled={e.disabled}
              onClick={() => {
                close.current(false);
                e.onSelect();
              }}
            >
              {checkable && <span className="kui-overflow-check" aria-hidden="true">{e.checked && <Part d={CHECK} size={12} />}</span>}
              {e.icon && <span className="kui-overflow-icon" aria-hidden="true">{e.icon}</span>}
              <span className="kui-overflow-text">{e.label}</span>
              {e.detail !== undefined && e.detail !== null && e.detail !== "" && <span className="kx-menu-shortcut kui-overflow-detail">{e.detail}</span>}
            </button>
          </FragmentRow>
        );
      })}
    </div>,
    document.body,
  );
}

function FragmentRow({ heading, children }: { heading: string | null; children: ReactNode }) {
  return (
    <>
      {heading && <div className="kx-menu-heading" role="presentation">{heading}</div>}
      {children}
    </>
  );
}

/** A trigger and its menu: open state, focus back to the trigger on Escape. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);
  return { open, setOpen, trigger, close };
}

/* ───────────── Fitting ───────────── */

const rightOf = (el: Element) => el.getBoundingClientRect().right;
/** Inside the row on both sides: a row that packs its items at the end overflows to the left. */
const within = (el: Element, row: Element) => {
  const r = el.getBoundingClientRect();
  const b = row.getBoundingClientRect();
  return r.left >= b.left - 0.5 && r.right <= b.right + 0.5;
};
/** Laid out (not display: none). Asked only of a child outside the row: `getComputedStyle` is a
 *  style recalculation, and fits run after every render. */
const shown = (el: HTMLElement) => el.offsetParent !== null || getComputedStyle(el).position === "fixed";

/** Calls `fit` now, whenever the row or any child changes size, and after every render. */
function useFit(row: RefObject<HTMLElement | null>, fit: () => void) {
  const latest = useRef(fit);
  latest.current = fit;
  const busy = useRef(false);
  // A fit that changes what it measures (a "3 more" label that becomes the current tab's
  // name) could flip back and forth render after render; a few fits a frame is the most a
  // row ever needs, so more than that waits for the next frame instead of looping.
  const runs = useRef({ count: 0, frame: 0 });
  const run = useCallback(() => {
    if (busy.current || !row.current) return;
    const budget = runs.current;
    if (!budget.frame) budget.frame = requestAnimationFrame(() => (runs.current = { count: 0, frame: 0 }));
    if (++budget.count > 6) {
      // Over budget: settle on the next frame rather than leave a half-fitted row.
      if (budget.count === 7) requestAnimationFrame(() => requestAnimationFrame(() => run()));
      return;
    }
    busy.current = true;
    try {
      latest.current();
    } finally {
      busy.current = false;
    }
  }, [row]);
  useLayoutEffect(run);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    });
    ro.observe(el);
    const watch = () => {
      for (const c of el.querySelectorAll(":scope > [data-ovf-item], :scope > [role=tablist] > [role=tab], :scope > [data-chip]")) ro.observe(c);
    };
    watch();
    const mo = new MutationObserver(() => {
      watch();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    });
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    // Web fonts arriving change every label's width.
    void document.fonts?.ready.then(() => requestAnimationFrame(run));
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
    };
  }, [row, run]);
}

/* ───────────── OverflowToolbar ───────────── */

interface ItemInfo {
  label: string;
  icon?: ReactNode;
  menu?: OverflowEntry[];
}
const ToolbarContext = createContext<Map<string, ItemInfo> | null>(null);

export function OverflowItem({
  id,
  priority = 1,
  collapse,
  label,
  icon,
  menu,
  grow,
  minWidth,
  className,
  style,
  children,
}: {
  id: string;
  /** 0 never leaves the row; higher numbers leave first. */
  priority?: number;
  /** "icon": drop the label before leaving the row. */
  collapse?: "icon";
  /** The item's name in the More menu. */
  label: string;
  icon?: ReactNode;
  /** What the More menu shows for it (a view switch lists its choices); by default one entry
   *  that presses the item. `[]` only for a hint that is said elsewhere too (a keys reminder). */
  menu?: OverflowEntry[];
  /** Takes the room that is left (a search field); the row overflows before it gets narrower than `minWidth`. */
  grow?: boolean;
  minWidth?: number;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const items = useContext(ToolbarContext);
  items?.set(id, { label, icon, menu });
  return (
    <div
      className={`kui-ovf-item${className ? ` ${className}` : ""}`}
      data-ovf-item={id}
      data-priority={priority}
      data-collapse={collapse}
      data-grow={grow || undefined}
      data-ovf-silent={menu && !menu.length ? "" : undefined}
      style={grow ? { minWidth: minWidth ?? 120, ...style } : style}
    >
      {children}
    </div>
  );
}

/** Presses an item that sits in the More menu: its first control, clicked where the item is
 *  parked (at the row's end, under the More button), so a popover it opens hangs there. */
function press(el: HTMLElement) {
  const control = el.querySelector<HTMLElement>("button:not(:disabled), summary, [role=button], input, select, a[href]");
  if (!control) return;
  el.setAttribute("data-ovf-pressed", "");
  if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) {
    el.removeAttribute("data-ovf-hidden");
    control.focus();
    return;
  }
  control.click();
  setTimeout(() => el.removeAttribute("data-ovf-pressed"), 0);
}

export function OverflowToolbar({
  label,
  className,
  style,
  moreLabel = "More",
  moreIcon,
  children,
}: {
  label: string;
  className?: string;
  style?: CSSProperties;
  moreLabel?: string;
  moreIcon?: ReactNode;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const items = useRef(new Map<string, ItemInfo>()).current;
  const menu = useMenu();
  const [entries, setEntries] = useState<OverflowEntry[]>([]);
  const fit = () => {
    const tb = row.current!;
    const all = [...tb.querySelectorAll<HTMLElement>(":scope > [data-ovf-item]")];
    for (const it of all) it.removeAttribute("data-ovf-hidden"), it.removeAttribute("data-ovf-icon");
    tb.removeAttribute("data-overflowing");
    const grown = () =>
      all.every((it) => !it.dataset.grow || it.hasAttribute("data-ovf-hidden") || it.getBoundingClientRect().width >= parseFloat(it.style.minWidth || "0") - 1);
    const fits = () =>
      tb.scrollWidth <= tb.clientWidth + 1 && [...tb.children].every((c) => !(c instanceof HTMLElement) || c.hasAttribute("data-ovf-hidden") || within(c, tb) || !shown(c)) && grown();
    if (fits()) return;
    tb.setAttribute("data-overflowing", "");
    const pri = (it: HTMLElement) => Number(it.dataset.priority ?? 1);
    const order = all.filter((i) => pri(i) > 0).sort((a, b) => pri(b) - pri(a) || all.indexOf(b) - all.indexOf(a));
    let done = false;
    for (const it of order) if (it.dataset.collapse === "icon") {
      it.setAttribute("data-ovf-icon", "");
      if (fits()) { done = true; break; }
    }
    if (!done) for (const it of order) {
      it.setAttribute("data-ovf-hidden", "");
      if (fits()) { done = true; break; }
    }
    if (!done) for (const it of all) if (pri(it) === 0 && it.dataset.collapse === "icon") it.setAttribute("data-ovf-icon", "");
    // A hint with nothing to offer in the menu (menu={[]}) leaves without a More button.
    if (!tb.querySelector(":scope > [data-ovf-hidden]:not([data-ovf-silent])")) tb.removeAttribute("data-overflowing");
  };
  useFit(row, fit);
  const openMenu = () => {
    const tb = row.current;
    if (!tb) return;
    const hidden = [...tb.querySelectorAll<HTMLElement>(":scope > [data-ovf-hidden]")];
    setEntries(
      hidden.flatMap((el): OverflowEntry[] => {
        const id = el.dataset.ovfItem!;
        const info = items.get(id);
        if (!info) return [];
        if (info.menu) return info.menu.map((m) => ({ ...m, section: m.section ?? info.label }));
        return [{ id, label: info.label, icon: info.icon, onSelect: () => press(el) }];
      }),
    );
    menu.setOpen(true);
  };
  return (
    <ToolbarContext.Provider value={items}>
      <div ref={row} className={`kui-ovf${className ? ` ${className}` : ""}`} role="toolbar" aria-label={label} style={style}>
        {children}
        <button
          ref={menu.trigger}
          type="button"
          className="kui-ovf-more kx-control"
          aria-label={moreLabel}
          title={moreLabel}
          aria-haspopup="menu"
          aria-expanded={menu.open}
          onClick={() => (menu.open ? menu.close(false) : openMenu())}
        >
          {moreIcon ?? <MoreGlyph />}
        </button>
        {menu.open && menu.trigger.current && <OverflowMenu anchor={menu.trigger.current} entries={entries} label={moreLabel} onClose={menu.close} checkable={entries.some((e) => e.checked !== undefined)} />}
      </div>
    </ToolbarContext.Provider>
  );
}

// The bar's own control parts. This package stands alone (no app or plugin imports), so the three
// marks are drawn here with the same geometry and stroke as Key's icon set (check, more,
// chevronDown in assets/icons/key-icons.json); everything else arrives as `icon` from the caller.
const CHECK = "M3 8.5L6.5 12L13 4.5";
const MORE = "M3.65 8A0.4 0.4 0 1 1 2.85 8A0.4 0.4 0 1 1 3.65 8ZM8.4 8A0.4 0.4 0 1 1 7.6 8A0.4 0.4 0 1 1 8.4 8ZM13.15 8A0.4 0.4 0 1 1 12.35 8A0.4 0.4 0 1 1 13.15 8Z";
const CHEVRON_DOWN = "M3.5 6L8 10.5L12.5 6";
function Part({ d, size, className }: { d: string; size: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5 * Math.min(1.22, Math.max(0.8, Math.sqrt(16 / size)))} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      <path d={d} />
    </svg>
  );
}
const MoreGlyph = () => <Part d={MORE} size={14} />;
const Chevron = () => <Part d={CHEVRON_DOWN} size={9} className="kui-ovf-chevron" />;

/* ───────────── OverflowTabs ───────────── */

export interface OverflowTab<T extends string = string> {
  id: T;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  disabled?: boolean;
  title?: string;
}

/** A segmented tab row (the shell's look: `key-segmented`) whose tabs that do not fit go into a
 *  trailing "N more" pop-up; when not even the current tab fits beside it, the whole row becomes
 *  one pop-up button that names the current tab. Arrow keys, Home and End move between tabs. */
export function OverflowTabs<T extends string = string>({
  label,
  tabs,
  value,
  onChange,
  size = "regular",
  minTabWidth,
  className,
  style,
  panelId,
  onTabContextMenu,
  onTabDoubleClick,
  trailing,
}: {
  label: string;
  tabs: OverflowTab<T>[];
  value: T | undefined;
  onChange: (id: T) => void;
  size?: "regular" | "small";
  /** Each tab's minimum width (px). */
  minTabWidth?: number;
  className?: string;
  style?: CSSProperties;
  panelId?: (id: T) => string;
  onTabContextMenu?: (id: T, event: React.MouseEvent) => void;
  onTabDoubleClick?: (id: T) => void;
  /** After the tabs, never collapsed (an "Add view" button). */
  trailing?: ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  const menu = useMenu();
  const [hiddenIds, setHiddenIds] = useState<string>("");
  const [collapsedAll, setCollapsedAll] = useState(false);
  const settled = useRef(false);
  const fit = () => {
    const w = wrap.current!;
    const t = track.current;
    if (!t) return;
    const btns = [...t.querySelectorAll<HTMLElement>(":scope > [role=tab]")];
    const more = w.querySelector<HTMLElement>(":scope > .kui-otabs-more");
    for (const b of btns) b.removeAttribute("data-ovf-hidden");
    w.removeAttribute("data-overflowing");
    w.removeAttribute("data-collapsed");
    const edge = () => rightOf(w) + 0.5;
    const fits = () =>
      t.scrollWidth <= t.clientWidth + 1 && within(t, w) && rightOf(t) <= edge() && (!w.hasAttribute("data-overflowing") || !more || within(more, w));
    let hidden: string[] = [];
    let all = false;
    if (!fits()) {
      w.setAttribute("data-overflowing", "");
      const cur = btns.find((b) => b.getAttribute("aria-selected") === "true");
      let ok = fits();
      for (let i = btns.length - 1; i >= 0 && !ok; i--) {
        if (btns[i] === cur) continue;
        btns[i].setAttribute("data-ovf-hidden", "");
        hidden.push(btns[i].dataset.tab!);
        ok = fits();
      }
      if (!ok) {
        all = true;
        w.setAttribute("data-collapsed", "");
        hidden = btns.map((b) => b.dataset.tab!);
      }
    }
    const key = hidden.join("\u0000");
    setHiddenIds((h) => (h === key ? h : key));
    setCollapsedAll(all);
    const active = t.querySelector<HTMLElement>("[role=tab][aria-selected=true]:not([data-ovf-hidden])");
    const next = active && !all ? { left: active.offsetLeft, width: active.offsetWidth } : null;
    setPill((p) => (p?.left === next?.left && p?.width === next?.width ? p : next));
  };
  useFit(wrap, fit);
  useEffect(() => {
    const f = requestAnimationFrame(() => (settled.current = true));
    return () => cancelAnimationFrame(f);
  }, []);
  const hidden = new Set(hiddenIds ? hiddenIds.split("\u0000") : []);
  const current = tabs.find((t) => t.id === value);
  const onKeyDown = (event: ReactKeyboardEvent) => {
    const enabled = tabs.filter((t) => !t.disabled);
    const at = enabled.findIndex((t) => t.id === value);
    let next: OverflowTab<T> | undefined;
    if (event.key === "ArrowRight") next = enabled[(at + 1) % enabled.length];
    else if (event.key === "ArrowLeft") next = enabled[(at - 1 + enabled.length) % enabled.length];
    else if (event.key === "Home") next = enabled[0];
    else if (event.key === "End") next = enabled.at(-1);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(next.id);
    const id = next.id;
    requestAnimationFrame(() => {
      const el = [...(track.current?.querySelectorAll<HTMLElement>("[role=tab]") ?? [])].find((b) => b.dataset.tab === id);
      if (el && !el.hasAttribute("data-ovf-hidden") && !collapsedAll) el.focus();
      else menu.trigger.current?.focus();
    });
  };
  const named = typeof current?.label === "string" ? current.label : current?.title ?? "";
  return (
    <div ref={wrap} className={`kui-otabs${className ? ` ${className}` : ""}`} data-size={size} style={style}>
      <div className="key-segmented kui-otabs-seg" data-size={size} style={minTabWidth ? ({ "--key-segmented-min": `${minTabWidth}px` } as CSSProperties) : undefined}>
        <div ref={track} className="key-segmented-track" role="tablist" aria-label={label} aria-orientation="horizontal" onKeyDown={onKeyDown}>
          {pill && <span className="key-segmented-pill" aria-hidden="true" data-animate={settled.current || undefined} style={{ transform: `translateX(${pill.left}px)`, width: pill.width }} />}
          {tabs.map((tab) => {
            const selected = tab.id === value;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                data-tab={tab.id}
                aria-selected={selected}
                aria-controls={panelId?.(tab.id)}
                tabIndex={selected || (value === undefined && tab === tabs[0]) ? 0 : -1}
                disabled={tab.disabled}
                title={tab.title}
                onClick={() => onChange(tab.id)}
                onDoubleClick={onTabDoubleClick ? () => onTabDoubleClick(tab.id) : undefined}
                onContextMenu={onTabContextMenu ? (e) => onTabContextMenu(tab.id, e) : undefined}
              >
                {tab.icon}
                <span className="key-segmented-label">{tab.label}</span>
                {tab.badge !== undefined && tab.badge !== null && tab.badge !== "" && <small className="key-segmented-badge">{tab.badge}</small>}
              </button>
            );
          })}
        </div>
      </div>
      <button
        ref={menu.trigger}
        type="button"
        className="kui-otabs-more kx-control"
        data-current={collapsedAll || undefined}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={collapsedAll ? `${label}: ${named}` : `${hidden.size} more ${label.toLowerCase()}`}
        onClick={() => menu.setOpen((o) => !o)}
        onKeyDown={collapsedAll ? onKeyDown : undefined}
      >
        {/* Both labels are drawn and the row's own state picks one, so a fit never measures a
            label from the render before it. */}
        <span className="kui-otabs-more-text kui-otabs-count">{Math.max(1, hidden.size)} more</span>
        <span className="kui-otabs-more-text kui-otabs-current">{current?.label ?? label}</span>
        <Chevron />
      </button>
      {trailing}
      {menu.open && menu.trigger.current && (
        <OverflowMenu
          anchor={menu.trigger.current}
          label={label}
          checkable
          placement="bottom-start"
          onClose={menu.close}
          entries={tabs
            .filter((t) => collapsedAll || hidden.has(t.id))
            .map((t) => ({ id: t.id, label: t.label, icon: t.icon, detail: t.badge, checked: t.id === value, disabled: t.disabled, onSelect: () => onChange(t.id) }))}
        />
      )}
    </div>
  );
}

/* ───────────── ChipRow ───────────── */

export interface Chip {
  id: string;
  label: string;
  icon?: ReactNode;
  /** A count after the label. */
  count?: ReactNode;
  pressed?: boolean;
  disabled?: boolean;
  title?: string;
  /** Pressed on the row (with the click's modifier keys) or chosen from its pop-up. */
  onToggle: (modifiers?: { metaKey: boolean; shiftKey: boolean }) => void;
}

/** A row of toggle chips on one line, never wrapping: chips that do not fit collapse into "+N";
 *  a row narrower than `buttonBelow` (or one whose first chip does not fit) becomes a single
 *  "Filters" pop-up button that counts what is on. `extra` sits after the chips (a tag picker). */
export function ChipRow({
  label,
  chips,
  className,
  buttonLabel = "Filters",
  buttonBelow = 300,
  buttonIcon,
  extra,
  keepFocus,
}: {
  label: string;
  chips: Chip[];
  /** Pressing a chip leaves the focus where it is (a search field above). */
  keepFocus?: boolean;
  className?: string;
  buttonLabel?: string;
  buttonBelow?: number;
  buttonIcon?: ReactNode;
  extra?: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const menu = useMenu();
  const [state, setState] = useState<{ hidden: number; asButton: boolean }>({ hidden: 0, asButton: false });
  const id = useId();
  const fit = () => {
    const r = row.current!;
    const els = [...r.querySelectorAll<HTMLElement>(":scope > [data-chip]")];
    const more = r.querySelector<HTMLElement>(":scope > .kui-chip-more");
    for (const c of els) c.removeAttribute("data-ovf-hidden");
    r.removeAttribute("data-as-button");
    if (more) more.hidden = true;
    const ends = () => [...r.children].every((c) => !(c instanceof HTMLElement) || c.hidden || c.hasAttribute("data-ovf-hidden") || within(c, r) || !shown(c));
    let hidden = 0;
    let asButton = r.getBoundingClientRect().width < buttonBelow;
    if (!asButton && !ends() && more) {
      more.hidden = false;
      for (let i = els.length - 1; i >= 0; i--) {
        els[i].setAttribute("data-ovf-hidden", "");
        hidden++;
        if (ends()) break;
      }
      if (hidden >= els.length || !ends()) asButton = true;
    }
    if (asButton) {
      r.setAttribute("data-as-button", "");
      if (more) more.hidden = true;
      for (const c of els) c.removeAttribute("data-ovf-hidden");
    }
    setState((s) => (s.hidden === hidden && s.asButton === asButton ? s : { hidden, asButton }));
  };
  useFit(row, fit);
  const on = chips.filter((c) => c.pressed).length;
  const entries = (all: boolean): OverflowEntry[] =>
    (all ? chips : chips.slice(chips.length - state.hidden)).map((c) => ({ id: c.id, label: c.label, icon: c.icon, detail: c.count, checked: !!c.pressed, disabled: c.disabled, onSelect: () => c.onToggle() }));
  return (
    <div ref={row} className={`kui-chiprow${className ? ` ${className}` : ""}`} role="group" aria-label={label} id={id}>
      {chips.map((c) => (
        <button
          key={c.id}
          type="button"
          className="kui-chip"
          data-chip={c.id}
          aria-pressed={!!c.pressed}
          disabled={c.disabled}
          title={c.title}
          onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
          onClick={(e) => c.onToggle({ metaKey: e.metaKey, shiftKey: e.shiftKey })}
        >
          {c.icon}
          <span className="kui-chip-label">{c.label}</span>
          {c.count !== undefined && c.count !== null && <span className="kui-chip-count">{c.count}</span>}
        </button>
      ))}
      <button
        type="button"
        className="kui-chip kui-chip-more"
        hidden={state.asButton || state.hidden === 0}
        aria-haspopup="menu"
        aria-expanded={menu.open && !state.asButton}
        aria-label={`${state.hidden} more ${label.toLowerCase()}`}
        ref={state.asButton ? undefined : menu.trigger}
        onClick={() => menu.setOpen((o) => !o)}
      >
        +{state.hidden}
      </button>
      <button
        type="button"
        className="kui-chip kui-chip-button"
        aria-haspopup="menu"
        aria-expanded={menu.open && state.asButton}
        aria-pressed={on > 0}
        ref={state.asButton ? menu.trigger : undefined}
        onClick={() => menu.setOpen((o) => !o)}
      >
        {buttonIcon}
        <span className="kui-chip-label">{buttonLabel}</span>
        <span className="kui-chip-count">{on ? `${on} on` : chips.length}</span>
        <Chevron />
      </button>
      {extra}
      {menu.open && menu.trigger.current && <OverflowMenu anchor={menu.trigger.current} label={label} checkable placement="bottom-start" onClose={menu.close} entries={entries(state.asButton)} />}
    </div>
  );
}
