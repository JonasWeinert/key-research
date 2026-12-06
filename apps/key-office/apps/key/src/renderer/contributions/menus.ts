// The `menus` contribution point: entries for the item and selection context menus, the
// selection panels and the view toolbars (`MenuItem` in key-plugin-api). The shell owns where a
// menu shows and the order of its groups; a contribution says which menu, group and order,
// its when-condition, and (first-party, in-process) what runs. One renderer per surface draws
// every contributed entry: the context menu (item-ui's ContextMenu), a panel's buttons
// (ContributedButtons) and a toolbar (ContributedToolbar).
import type { MenuId, MenuItem } from "@key/plugin-api";
import type { IconName } from "../icons";
import type { Invoke } from "../library-api";
import { ContributionPoint, useContributionPoint, type Contributed, type PluginId } from "./registry";
import { nativeShortcutLabel, shortcutLabel } from "./shortcuts";
import type { WhenContext } from "./when";

export type { MenuId, MenuItem };

/** One row of a context menu, as the shared ContextMenu draws it. */
export interface MenuEntry {
  label: string;
  icon?: IconName;
  shortcut?: string;
  run: () => void;
  disabled?: boolean;
}
export type MenuRow = MenuEntry | "-";

/** What a first-party entry runs and how it labels itself for the context it is shown in. */
export interface MenuBinding<C> {
  /** The entry's label; defaults to the contribution's `title`. */
  label?: (cx: C) => string;
  /** Hover text (panel buttons). */
  hint?: string;
  /** Extra words the command palette matches. */
  keywords?: string;
  run: (cx: C) => unknown;
  disabled?: (cx: C) => boolean;
  /** Its shortcut: a command whose effective binding labels it (the default is the entry's
   *  `action`), a main-menu accelerator, or a list-local key that is not a command ("↩"). */
  shortcut?: { command: string } | { native: "share" } | { key: string } | false;
}

type AnyBinding = MenuBinding<never>;

/** What the command palette gives the rows contributed to `palette`. */
export interface PaletteContext {
  workspaceId?: string;
  /** The project the focused view belongs to, if any. */
  projectId?: string;
  panelOpen(id: string): boolean;
  togglePanel(id: string): void;
  invoke?: Invoke;
}
/** Palette rows in this group come before the shell's own (the window's create and go-to
 *  commands), the rest after them. */
export const PALETTE_LEAD = "lead";
export const menus = new ContributionPoint<MenuItem, AnyBinding>("menus", (d) => `${d.menu} ${d.action}`, (d) => d.order ?? 0);

/** Adds a menu entry owned by `owner`; returns the function that takes it away again. */
export function contributeMenu<C>(owner: PluginId, item: MenuItem, binding: MenuBinding<C>): () => void {
  return menus.contribute(owner, item, binding as unknown as AnyBinding);
}

export interface MenuQuery {
  /** Only these groups, in this order (the shell's order for the menu). */
  groups?: readonly string[];
  /** Only these actions. */
  actions?: readonly string[];
}

/** The contributions a menu shows in this context, in group order then `order`. */
export function contributedMenu(menu: MenuId, context: WhenContext, query: MenuQuery = {}): Contributed<MenuItem, AnyBinding>[] {
  const found = menus.visible(context, (d) => d.menu === menu && (!query.actions || query.actions.includes(d.action)) && (!query.groups || query.groups.includes(d.group ?? "")));
  if (query.groups) found.sort((a, b) => query.groups!.indexOf(a.data.group ?? "") - query.groups!.indexOf(b.data.group ?? ""));
  if (query.actions) found.sort((a, b) => query.actions!.indexOf(a.data.action) - query.actions!.indexOf(b.data.action));
  return found;
}

export function entryLabel<C>(entry: Contributed<MenuItem, AnyBinding>, cx: C): string {
  const binding = entry.native as unknown as MenuBinding<C>;
  return binding.label?.(cx) ?? entry.data.title ?? entry.data.action;
}

function entryShortcut(entry: Contributed<MenuItem, AnyBinding>): string | undefined {
  const shortcut = entry.native.shortcut;
  if (shortcut === false) return undefined;
  if (shortcut && "key" in shortcut) return shortcut.key;
  if (shortcut && "native" in shortcut) return nativeShortcutLabel(shortcut.native);
  return shortcutLabel(shortcut && "command" in shortcut ? shortcut.command : entry.data.action);
}

/** Context-menu rows for the contributions, with their effective shortcuts. */
export function menuRows<C>(entries: readonly Contributed<MenuItem, AnyBinding>[], cx: C): MenuEntry[] {
  return entries.map((entry) => {
    const binding = entry.native as unknown as MenuBinding<C>;
    const shortcut = entryShortcut(entry);
    return {
      label: entryLabel(entry, cx),
      ...(entry.data.icon ? { icon: entry.data.icon as IconName } : {}),
      ...(shortcut ? { shortcut } : {}),
      ...(binding.disabled?.(cx) ? { disabled: true } : {}),
      // The run's promise is returned, so a caller (or a test) can wait for it.
      run: () => binding.run(cx) as void,
    };
  });
}

/** Joins non-empty sections with separators, as every context menu does. */
export function joinSections(sections: readonly (readonly MenuRow[])[]): MenuRow[] {
  return sections.filter((s) => s.length).flatMap((s, i) => (i ? ["-" as const, ...s] : [...s]));
}

/** Runs a contribution's binding with the context it was shown for. */
export function runEntry<C>(entry: Contributed<MenuItem, AnyBinding>, cx: C) {
  return (entry.native as unknown as MenuBinding<C>).run(cx);
}
export const entryBinding = <C>(entry: Contributed<MenuItem, AnyBinding>) => entry.native as unknown as MenuBinding<C>;

/** Where a text selection was made: the `text/selection` menu is drawn by each of them. */
export type TextSurface = "pdf" | "reading" | "web" | "note" | "document" | "database" | "media";

/** The context of the `text/selection` menu: the selected text and where it is. `anchor` is the
 *  surface's own (a PDF's page rects, a quote, a cell), passed through to the action. */
export interface TextSelectionContext {
  text: string;
  surface: TextSurface;
  workspaceId?: string;
  sourceId?: string;
  /** 0-based, for paged surfaces. */
  page?: number;
  anchor?: unknown;
}

/** The when-keys a `text/selection` entry's condition sees. */
export const textSelectionWhenContext = (cx: TextSelectionContext): WhenContext => ({
  "selection.text": cx.text.trim().length > 0,
  "selection.length": cx.text.length,
  "text.surface": cx.surface,
  "workspace.open": !!cx.workspaceId,
  "source.open": !!cx.sourceId,
});

/** The rows of the `text/selection` menu for this selection (none without one). */
export function textSelectionRows(cx: TextSelectionContext | null): MenuEntry[] {
  if (!cx || !cx.text.trim()) return [];
  return menuRows(contributedMenu("text/selection", textSelectionWhenContext(cx)), cx);
}

/** The shared hook every reader's and editor's selection menu draws: the rows for the current
 *  selection, kept current as features contribute or withdraw entries. */
export function useTextSelectionMenu(cx: TextSelectionContext | null): MenuEntry[] {
  useContributionPoint(menus);
  return textSelectionRows(cx);
}
