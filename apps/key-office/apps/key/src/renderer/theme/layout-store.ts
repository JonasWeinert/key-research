// The shell layout this window draws (shared/shell-layout.ts), from the active theme the kernel
// sends every window (`theme-changed`, apply-theme.ts). Kept here so the shell re-renders when
// it changes, cached for the next window's first paint, and mirrored as root attributes and
// metrics for CSS (shell/layout.css). The kernel owns the choice; nothing here decides it.
import { useSyncExternalStore } from "react";
import { groupChrome, KEY_LAYOUT, normalLayout, TITLE_BAR_HEIGHT, type ActiveLayout, type LayoutChoice } from "../../shared/shell-layout";

const CACHE = "key.layout.active";
let current: ActiveLayout = cached() ?? KEY_LAYOUT;
const listeners = new Set<() => void>();

function cached(): ActiveLayout | undefined {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE) ?? "null") as ActiveLayout | null;
    return raw && typeof raw === "object" ? { ...KEY_LAYOUT, ...raw, layout: normalLayout(raw.layout) } : undefined;
  } catch {
    return undefined;
  }
}

/** Root attributes and metrics the shell's CSS draws the layout from. */
export function applyLayoutAttributes(active: ActiveLayout, root: HTMLElement = document.documentElement) {
  const l = active.layout;
  const chrome = groupChrome(l);
  const set = (name: string, value: string | null) => (value ? root.setAttribute(name, value) : root.removeAttribute(name));
  set("data-kx-tab-style", l.tabStyle);
  set("data-kx-tabs", l.tabs);
  set("data-kx-title-bar", l.titleBar);
  set("data-kx-content-card", chrome.inset ? "on" : null);
  set("data-kx-status-bar", l.statusBar ? null : "off");
  root.style.setProperty("--kx-title-bar-h", `${TITLE_BAR_HEIGHT[l.titleBar]}px`);
  root.style.setProperty("--kx-content-inset", `${chrome.inset}px`);
  root.style.setProperty("--kx-content-radius", `${chrome.radius}px`);
  root.style.setProperty("--kx-status-bar-height", l.statusBar ? "24px" : "0px");
}

/** Takes the kernel's layout (absent while the kernel is down: the last one stays). */
export function setActiveLayout(next: ActiveLayout | undefined) {
  if (!next) return;
  const active = { ...next, layout: normalLayout(next.layout) };
  const same = JSON.stringify(active) === JSON.stringify(current);
  current = active;
  try {
    localStorage.setItem(CACHE, JSON.stringify(active));
  } catch {
    /* private storage: the next window paints Classic first */
  }
  if (typeof document !== "undefined") applyLayoutAttributes(active);
  if (!same) listeners.forEach((l) => l());
}

export const activeLayout = () => current;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The layout this window draws; re-renders when any window changes it. */
export function useShellLayout(): ActiveLayout {
  return useSyncExternalStore(subscribe, activeLayout, activeLayout);
}

if (typeof document !== "undefined") applyLayoutAttributes(current);

/** Changes the layout in every window: the kernel keeps and checks it, main sends it on. */
export function chooseLayout(layout: LayoutChoice): Promise<unknown> {
  const theme = (window as unknown as { key?: { theme?: { choose(choice: { layout: LayoutChoice }): Promise<unknown> } } }).key?.theme;
  if (!theme) return Promise.reject(Error("Key's kernel is not running; the layout stays as it is"));
  return theme.choose({ layout });
}
