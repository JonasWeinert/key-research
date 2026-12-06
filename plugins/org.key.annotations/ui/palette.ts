// The workspace's highlight palette (roadmap R4, over F3's `annotation.palette.*` actions): every
// reader draws its swatches and its highlights' colours from here. An annotation's `color` is a
// palette entry's id; an id the palette no longer lists (a removed entry, another workspace's)
// draws in the colour it last had when known, else Key's first colour.
import { useEffect, useState } from "react";
import type { PaletteEntry } from "./annotation";

/** Key's entries, as a new workspace starts (key-annotations `palette::DEFAULTS`). */
export const DEFAULT_PALETTE: readonly PaletteEntry[] = [
  { id: "orange", name: "Orange", token: "--annotation-orange", hex: "#ffb93c", order: 0 },
  { id: "green", name: "Green", token: "--annotation-green", hex: "#5ed281", order: 1 },
  { id: "blue", name: "Blue", token: "--annotation-blue", hex: "#509eff", order: 2 },
  { id: "pink", name: "Pink", token: "--annotation-pink", hex: "#f468ac", order: 3 },
  { id: "purple", name: "Purple", token: "--annotation-purple", hex: "#a46ef4", order: 4 },
];
export const DEFAULT_COLOR = "orange";

/** `#rrggbb[aa]` as the `r g b` triple the readers' `--annotation-color` takes. */
export function hexRgb(hex: string | undefined): string | undefined {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/i.exec(hex?.trim() ?? "");
  return m ? m.slice(1, 4).map((h) => parseInt(h, 16)).join(" ") : undefined;
}

/** The palette's colour id for a stored colour: the old `yellow` is Key's orange. */
export function paletteId(color: string | undefined | null): string {
  const id = color?.trim();
  return !id ? DEFAULT_COLOR : id === "yellow" ? "orange" : id;
}

type Action = (name: string, params: Record<string, unknown>) => Promise<unknown>;
const action = (): Action | undefined => {
  const key = (globalThis as unknown as { key?: { action?: Action } }).key;
  return typeof key?.action === "function" ? key.action.bind(key) : undefined;
};

// One palette per window: the workspace it was read for, the entries (deleted ones included, so
// their annotations keep their colour) and who to tell when it changes.
let current: { workspaceId?: string; entries: PaletteEntry[] } = { entries: [...DEFAULT_PALETTE] };
const listeners = new Set<() => void>();
const known = new Map<string, string>(DEFAULT_PALETTE.map((e) => [e.id, hexRgb(e.hex)!]));

function publish(workspaceId: string | undefined, entries: PaletteEntry[]) {
  const sorted = [...entries].sort((a, b) => a.order - b.order);
  for (const e of sorted) {
    const rgb = hexRgb(e.hex);
    if (rgb) known.set(e.id, rgb);
  }
  current = { workspaceId, entries: sorted };
  for (const listen of listeners) listen();
}

/** The palette's live entries in order (the swatches). */
export function paletteEntries(): PaletteEntry[] {
  return current.entries.filter((e) => !e.deleted);
}

/** The colour an annotation's `color` draws in, as `r g b`. */
export function colorRgb(color: string | undefined | null): string {
  return known.get(paletteId(color)) ?? known.get(DEFAULT_COLOR)!;
}

/** The entry an id names (a removed one too), for its name and meaning. */
export function paletteEntry(color: string | undefined | null): PaletteEntry | undefined {
  const id = paletteId(color);
  return current.entries.find((e) => e.id === id);
}

/** The colour of an entry the person picked (no theme token), as `r g b`; Key's own entries
 *  answer undefined, so views with theme-tuned versions of Key's colours keep them. */
export function pickedRgb(color: string | undefined | null): string | undefined {
  const entry = paletteEntry(color);
  return entry && !entry.token ? hexRgb(entry.hex) : undefined;
}

/** A swatch's label: its name, with its meaning when it has one. */
export function paletteLabel(entry: Pick<PaletteEntry, "name" | "meaning">): string {
  return entry.meaning ? `${entry.name}: ${entry.meaning}` : entry.name;
}

/** Reads the workspace's palette again (after a change elsewhere, or on first use). */
export async function loadPalette(workspaceId: string | undefined): Promise<PaletteEntry[]> {
  const run = action();
  if (!workspaceId || !run) return paletteEntries();
  const entries = (await run("annotation.palette.list", { workspaceId, includeDeleted: true })) as PaletteEntry[] | null;
  if (Array.isArray(entries) && entries.length) publish(workspaceId, entries);
  return paletteEntries();
}

/** Changes the palette and tells this window's readers; answers the new palette. */
export async function changePalette(
  workspaceId: string,
  change:
    | { set: Array<Partial<PaletteEntry> & { id?: string | null }> }
    | { remove: string[] }
    | { reorder: string[] },
): Promise<PaletteEntry[]> {
  const run = action();
  if (!run) throw Error("This window cannot change the palette");
  const strip = (e: Partial<PaletteEntry>) =>
    Object.fromEntries(
      (["id", "name", "meaning", "token", "hex", "shortcut", "order"] as const)
        .filter((k) => e[k] !== undefined)
        .map((k) => [k, e[k] === "" ? null : e[k]]),
    );
  if ("set" in change) await run("annotation.palette.set", { workspaceId, entries: change.set.map(strip) });
  else if ("remove" in change) await run("annotation.palette.remove", { workspaceId, ids: change.remove });
  else await run("annotation.palette.reorder", { workspaceId, ids: change.reorder });
  return loadPalette(workspaceId);
}

/** Gives annotations another palette entry (`annotation.recolor`); answers how many changed. */
export async function recolor(workspaceId: string, to: string, select: { ids?: string[]; sourceIds?: string[]; from?: string }): Promise<number> {
  const run = action();
  if (!run) throw Error("This window cannot recolour annotations");
  return Number(await run("annotation.recolor", { workspaceId, to, ...select })) || 0;
}

/** The palette's entry whose shortcut a key press is (`1`…`9`, a letter, with modifiers as `Alt+1`). */
export function shortcutEntry(event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">): PaletteEntry | undefined {
  if (event.ctrlKey || event.metaKey) return undefined;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const pressed = [event.altKey && "alt", event.shiftKey && key.length > 1 && "shift", key].filter(Boolean).join("+");
  return paletteEntries().find((e) => e.shortcut && normalShortcut(e.shortcut) === pressed);
}
function normalShortcut(shortcut: string): string {
  return shortcut.trim().toLowerCase().replace(/\s+/g, "").replace(/^option\+/, "alt+").replace(/^⌥/, "alt+");
}

/**
 * The palette for a reader: its live entries, read for the workspace and again whenever the
 * window comes back to the front (it may have been changed in Settings). `version` changes
 * with every change, for drawings that cache colours.
 */
export function usePalette(workspaceId: string | undefined): { entries: PaletteEntry[]; version: number } {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const changed = () => setVersion((v) => v + 1);
    listeners.add(changed);
    const refresh = () => void loadPalette(workspaceId).catch(() => undefined);
    if (current.workspaceId !== workspaceId) refresh();
    const visible = () => document.visibilityState === "visible" && refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", visible);
    return () => {
      listeners.delete(changed);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [workspaceId]);
  return { entries: paletteEntries(), version };
}

/** Tests: forget what was read. */
export function resetPaletteForTests() {
  known.clear();
  for (const e of DEFAULT_PALETTE) known.set(e.id, hexRgb(e.hex)!);
  current = { entries: [...DEFAULT_PALETTE] };
}
export { publish as publishPaletteForTests };
