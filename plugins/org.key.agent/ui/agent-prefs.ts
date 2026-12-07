// Settings › Agents, the agent's half: where the agent opens, what it may see, the standing
// instructions and folder of each workspace, and how threads are kept. Stored on this Mac
// (localStorage, like the default agent); every surface reads them from here. The never-share list
// is kept by main (the agent plugin's data folder, `agent.neverShare`), which enforces it on the
// agent's Key tools; this window keeps a copy so reads stay synchronous.
import { useEffect, useState } from "react";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

/** A: inspector tab, B: ask bar, C: floating, D: thread as a tab, E: docked bottom panel. */
export type Placement = "inspector" | "ask" | "floating" | "tab" | "bottom";
export type PlacementChoice = "auto" | Placement;
export const PLACEMENT_LABEL: Record<PlacementChoice, { title: string; detail: string }> = {
  auto: { title: "Automatic", detail: "In the inspector when the window is wide enough, in the agent window otherwise, and in a reader’s side panel when you are reading." },
  inspector: { title: "Inspector tab", detail: "The inspector’s Info | Agent tab: one right edge, the selection it shows is what the agent sees." },
  ask: { title: "Ask bar", detail: "A field over the window; answers drop below it. Good for quick questions." },
  floating: { title: "Floating", detail: "A card over the content’s corner that collapses to a small capsule." },
  tab: { title: "Agent window", detail: "The agent window: your threads, the conversation and its work pane (sources, drafts, evidence), beside Key’s window." },
  bottom: { title: "Bottom panel", detail: "Docked across the bottom of the content, under a reader or editor." },
};

export type Notify = "background" | "always" | "never";
export type NeverShare = { tags: string[]; collections: { id: string; name: string }[] };

const KEYS = {
  placement: "key.agent.placement",
  seesView: "key.agent.sees.view",
  seesSelection: "key.agent.sees.selection",
  never: "key.agent.neverShare",
  instructions: "key.agent.instructions",
  instructionsIn: (w: string) => `key.agent.instructions.${w}`,
  cwd: (w: string) => `key.agent.cwd.${w}`,
  ownSetup: "key.agent.ownSetup",
  retention: "key.agent.threads.retentionDays",
  steps: "key.agent.threads.stepsExpanded",
  notify: "key.agent.threads.notify",
};

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const listeners = new Set<() => void>();
const write = (key: string, value: string | null) => {
  try { if (value === null || value === "") localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* private mode */ }
  listeners.forEach((listener) => listener());
};
/** Re-renders when any agent preference changes in this window. */
export function usePrefs() {
  const [, set] = useState(0);
  useEffect(() => {
    const changed = () => set((n) => n + 1);
    listeners.add(changed);
    return () => void listeners.delete(changed);
  }, []);
}
export const onPrefsChanged = (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); };

export const placementChoice = (): PlacementChoice => {
  const v = read(KEYS.placement);
  return v && v in PLACEMENT_LABEL ? (v as PlacementChoice) : "auto";
};
export const setPlacementChoice = (choice: PlacementChoice) => write(KEYS.placement, choice === "auto" ? null : choice);

/** The sections that read or edit one thing: the agent docks under them by default. */
const READERS = new Set(["source", "webpage", "document", "note", "file", "review"]);
/** Narrower than this, the inspector is too tight for a conversation: a tab instead. */
export const WIDE_ENOUGH = 1180;
/** Where the agent opens now, for the focused tab's section and the window's width. */
export function effectivePlacement(section: string | undefined, width = typeof window === "undefined" ? 1440 : window.innerWidth): Placement {
  const choice = placementChoice();
  if (choice !== "auto") return choice;
  if (section && READERS.has(section)) return "bottom";
  return width >= WIDE_ENOUGH ? "inspector" : "tab";
}

/** What the agent sees by default: the view and the selection (each chip can still be removed). */
export const sees = () => ({ view: read(KEYS.seesView) !== "false", selection: read(KEYS.seesSelection) !== "false" });
export const setSees = (patch: Partial<{ view: boolean; selection: boolean }>) => {
  if (patch.view !== undefined) write(KEYS.seesView, patch.view ? null : "false");
  if (patch.selection !== undefined) write(KEYS.seesSelection, patch.selection ? null : "false");
};

const cleanNever = (value: Partial<NeverShare> | null | undefined): NeverShare => ({
  tags: Array.isArray(value?.tags) ? value!.tags.filter((t) => typeof t === "string") : [],
  collections: Array.isArray(value?.collections) ? value!.collections.filter((c) => c && typeof c.id === "string").map((c) => ({ id: c.id, name: typeof c.name === "string" ? c.name : c.id })) : [],
});
const readLocalNever = (): NeverShare => { try { return cleanNever(JSON.parse(read(KEYS.never) ?? "null")); } catch { return cleanNever(null); } };
const writeLocalNever = (value: NeverShare) => write(KEYS.never, value.tags.length || value.collections.length ? JSON.stringify(value) : null);
type MainAction = <T>(name: string, params: Record<string, unknown>, options?: Record<string, unknown>) => Promise<T>;
const mainAction = (): MainAction | null => { try { return ((bridge() as { action?: MainAction } | undefined)?.action) ?? null; } catch { return null; } };
let synced: Promise<void> | null = null;
/** Takes main's list (once per window); a list only this window had (from before main kept it) moves to main. */
export function syncNeverShare(): Promise<void> {
  if (synced) return synced;
  const action = mainAction();
  if (!action) return Promise.resolve();
  synced = action<NeverShare>("agent.neverShare", {}).then((remote) => {
    const main = cleanNever(remote);
    const local = readLocalNever();
    if (!main.tags.length && !main.collections.length && (local.tags.length || local.collections.length)) {
      void action("agent.setNeverShare", { ...local }).catch(() => undefined);
      return;
    }
    if (JSON.stringify(main) !== JSON.stringify(local)) writeLocalNever(main);
  }, () => { synced = null; });
  return synced;
}

/** Tags and collections the agent is never shown: items carrying one are left out of its context,
 *  and main leaves them out of the agent's library reads. */
export function neverShare(): NeverShare {
  void syncNeverShare();
  return readLocalNever();
}
export const setNeverShare = (value: NeverShare) => {
  const clean = cleanNever(value);
  writeLocalNever(clean);
  const action = mainAction();
  if (action) void action("agent.setNeverShare", { tags: clean.tags, collections: clean.collections }, { gesture: true, priority: "interactive" }).catch(() => undefined);
};

/** Standing instructions: Key-wide and per workspace. */
export const instructions = () => read(KEYS.instructions) ?? "";
export const setInstructions = (text: string) => write(KEYS.instructions, text.trim() ? text : null);
export const workspaceInstructions = (workspaceId: string) => read(KEYS.instructionsIn(workspaceId)) ?? "";
export const setWorkspaceInstructions = (workspaceId: string, text: string) => write(KEYS.instructionsIn(workspaceId), text.trim() ? text : null);
/** What a new thread in `workspaceId` is told before anything else, or "" for nothing. */
export function standingInstructions(workspaceId: string): string {
  return [instructions().trim(), workspaceInstructions(workspaceId).trim()].filter(Boolean).join("\n\n");
}

/** Claude Code starts with the person's own plugins, MCP servers and user settings (off: only Key's). */
export const ownSetup = () => read(KEYS.ownSetup) === "true";
export const setOwnSetup = (value: boolean) => write(KEYS.ownSetup, value ? "true" : null);

/** The folder a workspace's threads work in (empty: Key's default, a folder of Key's own for the workspace). */
export const workingFolder = (workspaceId: string) => read(KEYS.cwd(workspaceId)) ?? "";
export const setWorkingFolder = (workspaceId: string, path: string) => write(KEYS.cwd(workspaceId), path.trim() || null);

/** Threads: how long they are kept (0: always), whether steps start expanded, notifications. */
export const retentionDays = () => Number(read(KEYS.retention)) || 0;
export const setRetentionDays = (days: number) => write(KEYS.retention, days > 0 ? String(days) : null);
export const stepsExpanded = () => read(KEYS.steps) === "true";
export const setStepsExpanded = (value: boolean) => write(KEYS.steps, value ? "true" : null);
export const notifyWhen = (): Notify => { const v = read(KEYS.notify); return v === "always" || v === "never" ? v : "background"; };
export const setNotifyWhen = (value: Notify) => write(KEYS.notify, value === "background" ? null : value);
