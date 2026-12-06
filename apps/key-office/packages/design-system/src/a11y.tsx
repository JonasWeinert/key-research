// F10: Key's accessibility kit (docs/design/accessibility.md). Announcements through one polite
// and one assertive live region (mounted once by the app, `LiveRegions`), roving focus for
// toolbars and tab strips, keyboard navigation for listboxes, a focus scope for overlays,
// positions for virtual lists, and the reduced-motion preference. The app's renderer reaches it
// as `renderer/a11y`.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { rovingNext, typeahead, virtualA11y, type Orientation } from "./a11y-core";

export { rovingNext, typeahead, virtualA11y, type Orientation } from "./a11y-core";

const REGION = { polite: "kx-live-polite", assertive: "kx-live-assertive" } as const;
const hidden = "position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0";
const HIDDEN = { position: "absolute", width: 1, height: 1, margin: -1, padding: 0, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap", border: 0 } as const;

/** The region for `politeness`, made on the page when the app has not drawn `LiveRegions`. */
function region(politeness: "polite" | "assertive"): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const id = REGION[politeness];
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement("div");
    el.id = id;
    el.setAttribute("aria-live", politeness);
    el.setAttribute("aria-atomic", "true");
    el.setAttribute("role", politeness === "assertive" ? "alert" : "status");
    el.style.cssText = hidden;
    document.body.append(el);
  }
  return el;
}

const pending: Record<"polite" | "assertive", ReturnType<typeof setTimeout> | undefined> = { polite: undefined, assertive: undefined };
/** Says `message` to screen readers: politely (after what they are reading) or, for what must
 *  interrupt (an error, a lost connection), assertively. The same message twice is said twice. */
export function announce(message: string, options: { assertive?: boolean } = {}): void {
  const politeness = options.assertive ? "assertive" : "polite";
  const el = region(politeness);
  if (!el || !message.trim()) return;
  el.textContent = "";
  clearTimeout(pending[politeness]);
  // Emptied first, filled a moment later, so a repeated message is a change the reader hears.
  pending[politeness] = setTimeout(() => (el.textContent = message), 40);
}

/** The two live regions; the app draws them once, at its root. */
export function LiveRegions() {
  return (
    <>
      <div id={REGION.polite} role="status" aria-live="polite" aria-atomic="true" style={HIDDEN} />
      <div id={REGION.assertive} role="alert" aria-live="assertive" aria-atomic="true" style={HIDDEN} />
    </>
  );
}

/** Roving focus (one tab stop for a toolbar, tab strip or menu): arrows, Home and End move
 *  focus among the items; Tab leaves the group. */
export function useRovingTabIndex(count: number, options: { orientation?: Orientation; loop?: boolean; initial?: number; disabled?: (i: number) => boolean } = {}) {
  const [active, setActive] = useState(Math.min(Math.max(0, options.initial ?? 0), Math.max(0, count - 1)));
  const items = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    if (active >= count && count > 0) setActive(count - 1);
  }, [active, count]);
  const move = useCallback((to: number) => {
    setActive(to);
    items.current[to]?.focus();
  }, []);
  const getItemProps = (index: number) => ({
    tabIndex: index === active ? 0 : -1,
    ref: (el: HTMLElement | null) => void (items.current[index] = el),
    onFocus: () => setActive(index),
    onKeyDown: (e: KeyboardEvent) => {
      const rtl = typeof document !== "undefined" && document.dir === "rtl";
      const to = rovingNext(e.key, index, count, { ...options, rtl });
      if (to === undefined) return;
      e.preventDefault();
      move(to);
    },
  });
  return { activeIndex: active, setActiveIndex: setActive, focusItem: move, getItemProps };
}

/** A listbox's keys, with focus staying on the list (`aria-activedescendant`): arrows, Home and
 *  End move, typing jumps to a label, Enter or Space activates. */
export function useListboxNav(options: { id: string; count: number; labels?: readonly string[]; orientation?: Orientation; onActivate?: (index: number) => void; onMove?: (index: number) => void; initial?: number }) {
  const { id, count, labels, orientation = "vertical", onActivate, onMove } = options;
  const [active, setActive] = useState(options.initial ?? (count ? 0 : -1));
  const typed = useRef({ text: "", at: 0 });
  const go = (to: number) => {
    setActive(to);
    onMove?.(to);
    if (typeof document !== "undefined") document.getElementById(`${id}-${to}`)?.scrollIntoView?.({ block: "nearest" });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const to = rovingNext(e.key, Math.max(0, active), count, { orientation, loop: false });
    if (to !== undefined) {
      e.preventDefault();
      return go(to);
    }
    if ((e.key === "Enter" || e.key === " ") && active >= 0) {
      e.preventDefault();
      return onActivate?.(active);
    }
    if (labels && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const now = Date.now();
      typed.current = { text: now - typed.current.at > 700 ? e.key : typed.current.text + e.key, at: now };
      const hit = typeahead(labels, typed.current.text, typed.current.text.length > 1 ? Math.max(0, active) : active + 1);
      if (hit !== undefined) go(hit);
    }
  };
  return {
    activeIndex: active,
    setActiveIndex: setActive,
    listProps: { id, role: "listbox" as const, tabIndex: 0, "aria-activedescendant": active >= 0 && active < count ? `${id}-${active}` : undefined, onKeyDown },
    optionProps: (index: number, selected = index === active) => ({ id: `${id}-${index}`, role: "option" as const, "aria-selected": selected, onMouseMove: () => active !== index && setActive(index) }),
  };
}

const TABBABLE = 'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),iframe,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';

/** Keeps keyboard focus inside its children while `contain` (a sheet, a popover), focuses the
 *  first control when `autoFocus`, and gives focus back to where it was when it goes. */
export function FocusScope({ children, contain = true, autoFocus = true, restoreFocus = true, className }: { children: ReactNode; contain?: boolean; autoFocus?: boolean; restoreFocus?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current;
    if (autoFocus && el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>(TABBABLE)?.focus();
    return () => {
      if (restoreFocus && before && document.contains(before)) before.focus();
    };
  }, [autoFocus, restoreFocus]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!contain || e.key !== "Tab" || !box.current) return;
    const stops = [...box.current.querySelectorAll<HTMLElement>(TABBABLE)].filter((n) => !n.closest("[inert]"));
    if (!stops.length) return e.preventDefault();
    const first = stops[0]!,
      last = stops.at(-1)!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  return (
    <div ref={box} className={className} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

/** Positions for a virtual list's or grid's rendered rows (`virtualA11y`), and the container's
 *  own count (`aria-rowcount` for a grid). */
export function useVirtualA11y(count: number, kind: "list" | "grid" = "list", header = false) {
  return {
    containerProps: kind === "grid" ? { "aria-rowcount": count < 0 ? -1 : count + (header ? 1 : 0) } : {},
    rowProps: (index: number) => virtualA11y(index, count, kind, header),
  };
}

const REDUCED = "(prefers-reduced-motion: reduce)";
const reducedNow = () => typeof window !== "undefined" && !!window.matchMedia?.(REDUCED).matches;
const subscribeReduced = (listener: () => void) => {
  const query = typeof window !== "undefined" ? window.matchMedia?.(REDUCED) : undefined;
  query?.addEventListener("change", listener);
  return () => query?.removeEventListener("change", listener);
};
/** Whether the system asks for reduced motion, kept current. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReduced, reducedNow, () => false);
}
