// Quick Look's state and the rules it follows, apart from how it looks (quick-look.tsx) so
// they can be tested. One preview at a time for the window; any view opens it with
// `quickLook` (Space or ⌘Y on what is selected or hovered, a menu's Quick Look). It follows
// the list it was opened from as macOS Quick Look does: arrows move the list's selection and
// the preview with it, a click on another row previews that one.
import type { DetailWork } from "../../../../../../plugins/org.key.library/ui/item-detail";
import type { ItemInfo } from "./item-actions";
import type { IconName } from "./icons";
import { itemHref, type ItemLink } from "./item-link";

/** What one preview shows: an item Key holds, or a work it doesn't yet (an Inbox item). */
export interface LookEntry {
  item?: ItemLink & { title?: string };
  work?: DetailWork;
  /** Stable across renders: the item's href, or the view's own id for a work. */
  key: string;
  title?: string;
}
export interface LookAction {
  id: string;
  label: string;
  icon?: IconName;
  shortcut?: string;
  primary?: boolean;
  disabled?: boolean;
  run: (anchor: HTMLElement | null) => void | Promise<void>;
}
export interface LookRequest {
  entry: LookEntry;
  /** Which opening this is (set by the store): each grows from its own row. */
  session?: number;
  /** Where it grows from (the row or card), and shrinks back to when it moved nowhere else. */
  from?: DOMRect;
  /** The element it was opened from; its list is what arrows move through by default. */
  origin?: Element | null;
  /** The view's own order (search results, a canvas's cards, the Inbox): arrows step through
   *  these and tell the view (`onMove`) so its selection follows. */
  entries?: LookEntry[];
  onMove?: (entry: LookEntry, index: number) => void;
  /** The view opens it its own way (the search popup closes first, the Inbox opens a page). */
  onOpen?: (entry: LookEntry, placement: "tab" | "split") => void;
  /** The view's actions for an entry (the Inbox's Add to library, Save for later). */
  actions?: (entry: LookEntry) => LookAction[];
}

export const entryOf = (item: ItemLink & { title?: string }, title = item.title): LookEntry => ({
  item: { kind: item.kind, id: item.id, anchor: item.anchor, title },
  key: itemHref(item),
  title,
});

// ── The store ────────────────────────────────────────────────────────────────

let current: LookRequest | undefined;
const listeners = new Set<() => void>();
const publish = (next: LookRequest | undefined) => {
  current = next;
  listeners.forEach((listener) => listener());
};
export const lookState = () => current;
export function subscribeLook(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let sessions = 0;
/** Opens Quick Look on an item (or replaces what it shows). */
export function openLook(request: LookRequest) {
  publish({ ...request, session: current?.session ?? ++sessions });
}
/** Closes it, or opens it when it is closed (Space, ⌘Y). */
export function toggleLook(request: LookRequest) {
  if (current) closeLook();
  else openLook(request);
}
/** Shows another entry in the open preview (the view's selection moved); nothing when closed. */
export function followLook(entry: LookEntry, patch: Partial<Omit<LookRequest, "entry">> = {}) {
  if (!current || (current.entry.key === entry.key && !Object.keys(patch).length)) return;
  publish({ ...current, ...patch, entry, from: undefined });
}
let closer: (() => void) | undefined;
/** The panel registers how it animates away; without it (not yet drawn) it just goes. */
export function setLookCloser(fn: (() => void) | undefined) {
  closer = fn;
}
export function closeLook() {
  if (!current) return;
  if (closer) closer();
  else publish(undefined);
}
/** Called by the panel once its closing animation ends. */
export const clearLook = () => publish(undefined);
export const lookOpen = () => !!current;

// ── Actions other features add (Add to library or Inbox for what Key does not hold yet) ──

type LookActionProvider = (entry: LookEntry, info: ItemInfo | undefined) => LookAction[];
const providers = new Set<LookActionProvider>();
/** Adds actions to Quick Look's row for the entries they apply to; returns an unregister. */
export function registerLookActions(provider: LookActionProvider) {
  providers.add(provider);
  return () => {
    providers.delete(provider);
  };
}
export function lookActionsFor(entry: LookEntry, info: ItemInfo | undefined): LookAction[] {
  return [...providers].flatMap((provider) => {
    try {
      return provider(entry, info);
    } catch {
      return [];
    }
  });
}

// ── Rules ────────────────────────────────────────────────────────────────────

/** The next index moving `delta` through `length` entries; stays at the ends (as Finder does). */
export function stepIndex(length: number, at: number, delta: number): number {
  if (length <= 0) return -1;
  if (at < 0) return delta > 0 ? 0 : length - 1;
  return Math.max(0, Math.min(length - 1, at + delta));
}

/** Which item Space previews: the row the keyboard is on when the keys were used last, the
 *  one under the pointer when it moved last, otherwise the selection. */
export function lookTarget<T>(options: { focused?: T; pointed?: T; selected?: T; lastInput: "keys" | "pointer" }): T | undefined {
  const { focused, pointed, selected, lastInput } = options;
  if (lastInput === "keys") return focused ?? selected ?? pointed;
  return pointed ?? focused ?? selected;
}

/** Containers whose rows move with the arrow keys by themselves. */
export const LIST_SELECTOR = "[role='listbox'], [role='tree'], [role='grid'], [role='table'], table, [role='list'], ul[tabindex], ol[tabindex], .kx-library, .kx-results";

/** The list an element is a row of (for arrows and the rows a preview may move to). */
export function listOf(el: Element | null | undefined): Element | null {
  return el?.closest?.(LIST_SELECTOR) ?? null;
}

/** An element's item: on it, above it, or (a row whose label carries it) inside it. */
export function itemElementOf(el: Element | null | undefined): HTMLElement | null {
  if (!el || !(el instanceof Element)) return null;
  const up = el.closest<HTMLElement>("[data-item]");
  if (up) return up;
  if (el.matches("[role='treeitem'], [role='row'], [role='option'], tr, li")) return el.querySelector<HTMLElement>(":scope [data-item]");
  return null;
}

/** The previewable rows of a list in order, one per item, skipping hidden ones. */
export function rowsOf(list: Element): HTMLElement[] {
  const seen = new Set<string>();
  const rows: HTMLElement[] = [];
  for (const el of list.querySelectorAll<HTMLElement>("[data-item]")) {
    const href = el.getAttribute("data-item")!;
    // A row's own links (its authors, its journal) are not rows.
    if (seen.has(href) || el.closest("[data-no-preview]") || el.parentElement?.closest("[data-item]")) continue;
    // Rows inside a collapsed group, or virtualised away, have no box.
    if (!el.getClientRects().length) continue;
    seen.add(href);
    rows.push(el);
  }
  return rows;
}

/** Where an item shows in the window now (to shrink back to), the one nearest `near` first. */
export function elementForKey(key: string, within?: Element | null): HTMLElement | null {
  const css = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(key) : key.replace(/"/g, '\\"');
  const scope = within?.isConnected ? within : document;
  for (const el of scope.querySelectorAll<HTMLElement>(`[data-item="${css}"]`)) if (el.getClientRects().length) return el;
  return scope === document ? null : elementForKey(key);
}
