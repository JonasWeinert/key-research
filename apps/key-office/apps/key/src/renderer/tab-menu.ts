// S7: the `tab/context` menu: plugins' entries in a tab's right-click menu (Bookmark Tab from
// org.key.tabs). The menu itself is main's native one (shell-main's tab-context-menu); the
// strip sends the entries the window's plugins contribute for that tab, in their groups, and
// main sends back the one chosen (`tab-menu-run`), which runs here with the tab's context.
import { bridge } from "./preload-bridge";
import { contributedMenu, entryBinding, entryLabel, runEntry, type MenuItem } from "./contributions/menus";
import type { Contributed } from "./contributions/registry";

/** What a `tab/context` entry runs with: the tab and what it shows. */
export interface TabMenuContext {
  tabId: string;
  viewId?: string;
  title: string;
  workspaceId?: string;
  pinned: boolean;
  groupTag?: string;
}
/** One entry as main draws it. */
export interface TabMenuOffer {
  id: string;
  label: string;
  enabled: boolean;
  group: string;
}

let provide: ((tabId: string) => TabMenuContext | undefined) | undefined;
/** The window's shell says what a tab is (App). */
export function provideTabMenuContext(fn: (tabId: string) => TabMenuContext | undefined): () => void {
  provide = fn;
  return () => {
    if (provide === fn) provide = undefined;
  };
}

let shown: { cx: TabMenuContext; entries: Contributed<MenuItem, never>[] } | undefined;
const entryId = (e: Contributed<MenuItem, unknown>) => `${e.owner} ${e.data.action}`;

/** The entries for `tabId`'s menu, or undefined with none. */
export function tabMenuOffer(tabId: string): TabMenuOffer[] | undefined {
  const cx = provide?.(tabId);
  if (!cx) return undefined;
  const entries = contributedMenu("tab/context", { "workspace.open": Boolean(cx.workspaceId), "tab.pinned": cx.pinned, "tab.grouped": Boolean(cx.groupTag) }) as Contributed<MenuItem, never>[];
  shown = { cx, entries };
  if (!entries.length) return undefined;
  return entries.map((e) => ({ id: entryId(e), label: entryLabel(e, cx), enabled: !entryBinding<TabMenuContext>(e).disabled?.(cx), group: e.data.group ?? "" }));
}

/** Runs the entry main says was chosen, for the tab its menu was offered for. */
export function runTabMenuEntry(id: string, tabId: string): unknown {
  if (!shown || shown.cx.tabId !== tabId) return undefined;
  const entry = shown.entries.find((e) => entryId(e) === id);
  return entry ? runEntry(entry, shown.cx) : undefined;
}

/** Listens for main's `tab-menu-run`; returns the function that stops. */
export function installTabMenu(): () => void {
  return bridge().on("tab-menu-run", (value) => {
    const { id, tabId } = (value ?? {}) as { id?: unknown; tabId?: unknown };
    if (typeof id === "string" && typeof tabId === "string") void runTabMenuEntry(id, tabId);
  });
}
