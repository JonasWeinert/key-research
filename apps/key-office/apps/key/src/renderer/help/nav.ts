// Where Help goes and what the window shows: the target the Help tab opens at, the place the
// person is looking at (for the Help button and the cards), the seen and done record
// (guidance.ts) as a hook, and the requests for the in-window cards (Show me, the tour, What's new).
import { useSyncExternalStore } from "react";
import { shellUi } from "../actions-shell";
import { shellContext, toast } from "../item-actions";
import { readSeen, releaseUnread } from "./guidance";
import { lesson, type HelpPlace } from "./lessons";

export type HelpPage = "new" | "lessons" | "guides" | "search";
export interface HelpTarget {
  page: HelpPage;
  lesson?: string;
  guide?: string;
  query?: string;
}

function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      listeners.forEach((fn) => fn());
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}

/** The last place Help was asked to open at; the tab follows each new one. */
const target = store<(HelpTarget & { at: number }) | null>(null);
export const useHelpTarget = () => useSyncExternalStore(target.subscribe, target.get);

/** Reads a target: "new", "lessons", "guides", "lesson:<id>", "guide:<id>", or a lesson's id. */
export function parseTarget(given?: string | HelpTarget): HelpTarget {
  if (given && typeof given === "object") return given;
  const t = (given ?? "").trim();
  if (!t) return { page: releaseUnread() ? "new" : "lessons" };
  if (t === "new" || t === "lessons" || t === "guides") return { page: t };
  if (t.startsWith("guide:")) return { page: "guides", guide: t.slice(6) };
  if (t.startsWith("search:")) return { page: "search", query: t.slice(7) };
  return { page: "lessons", lesson: t.startsWith("lesson:") ? t.slice(7) : t };
}

/** Opens the Help tab (one per window) at `given`: What's new while it is unread, else Lessons. */
export function openHelp(given?: string | HelpTarget) {
  target.set({ ...parseTarget(given), at: Date.now() });
  // A window opened for Help (the launcher's `help` command) may not have its workspace yet.
  let tries = 0;
  const open = () => {
    const { workspaceId } = shellContext();
    if (!workspaceId) return void (++tries < 40 ? setTimeout(open, 100) : toast("Open a library to see Help"));
    void shellUi.openContent({ section: "view", view: "help", key: "help", title: "Help", workspaceId }).catch((e: unknown) => toast(String(e)));
  };
  open();
}

/** The focused tab's place, kept by App. */
const place = store<HelpPlace>({ section: "home" });
export const setHelpPlace = (next: HelpPlace) => {
  const now = place.get();
  if (now.section !== next.section || now.view !== next.view) place.set(next);
};
export const helpPlace = place.get;
export const useHelpPlace = () => useSyncExternalStore(place.subscribe, place.get);

/** The seen and done record, live across this window and the others. */
let seenCache = readSeen();
const seenListeners = new Set<() => void>();
const refreshSeen = () => {
  seenCache = readSeen();
  seenListeners.forEach((fn) => fn());
};
if (typeof window !== "undefined") {
  window.addEventListener("key:help-seen", refreshSeen);
  window.addEventListener("storage", (e) => e.key === "key.help.v1" && refreshSeen());
}
export const useSeen = () =>
  useSyncExternalStore(
    (fn) => {
      seenListeners.add(fn);
      return () => void seenListeners.delete(fn);
    },
    () => seenCache,
  );

/** The in-window cards Help asks for: a lesson in the corner, the tour, What's new. */
export type CardRequest = { kind: "corner"; lesson: string } | { kind: "tour" } | { kind: "new" } | null;
const card = store<CardRequest>(null);
export const useCard = () => useSyncExternalStore(card.subscribe, card.get);
export const showCard = (next: CardRequest) => card.set(next);
/** "Show me in my library": the lesson's place opens (the library, the Inbox) and the lesson goes
 *  on in a corner card over the real window. */
export function showMe(id: string) {
  const place = lesson(id)?.place;
  const { workspaceId } = shellContext();
  if (place && workspaceId) void shellUi.openContent({ section: place, workspaceId }).catch(() => {});
  showCard({ kind: "corner", lesson: id });
}

/** The tour of the library: only ever from Help. The library opens first. */
export function startTour() {
  const { workspaceId } = shellContext();
  if (workspaceId) void shellUi.openContent({ section: "sources", workspaceId }).catch(() => {});
  showCard({ kind: "tour" });
}
