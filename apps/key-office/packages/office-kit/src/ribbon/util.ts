// Small helpers the ribbon's parts share: running commands, labels, shortcuts, remembered choices.
import type { EditorController } from "../state/editor";

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Runs a command; a failure becomes a notice rather than an unhandled rejection. */
export function runCommand(editor: EditorController, cmd: string, params?: unknown): Promise<unknown> {
  // Typing goes back to the document after a ribbon command, unless it opened a dialog, a pane or the backstage.
  const refocus = !cmd.startsWith("ui.");
  if (refocus) editor.focus();
  return editor.run(cmd, params).then(
    (v) => {
      if (refocus && !editor.state.dialog) editor.focus();
      return v;
    },
    (e: unknown) => {
      const message = e instanceof Error ? e.message : String(e);
      editor.host.notify?.(message, "error");
      return undefined;
    },
  );
}

/** Runs a command for its data (lists, suggestions); `fallback` when it fails. */
export async function ask<T>(editor: EditorController, cmd: string, params: unknown, fallback: T): Promise<T> {
  try {
    // Read-only: the host runs pure commands without touching the selection or opening anything.
    const v = await editor.client.run("query", { doc: editor.state.doc, name: cmd, params });
    return (v ?? fallback) as T;
  } catch (e) {
    // Listing commands that are registered as mutating (Quick Parts, AutoText) answer through cmd.run.
    if (!String(e instanceof Error ? e.message : e).includes("changes the document")) return fallback;
    try {
      return ((await editor.run(cmd, params)) ?? fallback) as T;
    } catch {
      return fallback;
    }
  }
}

/** A command's label: the given one, else the engine's. */
export function labelOf(editor: EditorController, cmd: string | undefined, label?: string): string {
  if (label) return label;
  if (!cmd) return "";
  return editor.info(cmd)?.label ?? cmd;
}

const KEY_NAMES: Record<string, string> = isMac
  ? { Mod: "⌘", Shift: "⇧", Alt: "⌥", Ctrl: "⌃", Enter: "↩", Backspace: "⌫", Delete: "⌦", Escape: "⎋", Space: "Space", Up: "↑", Down: "↓", Left: "←", Right: "→", Tab: "⇥", PageUp: "⇞", PageDown: "⇟" }
  : { Mod: "Ctrl", Shift: "Shift", Alt: "Alt", Ctrl: "Ctrl", Enter: "Enter" };

/** `Mod+Shift+B` → `⇧⌘B` (macOS order) or `Ctrl+Shift+B`; only the first of `a / b` alternatives. */
export function formatShortcut(shortcut: string | undefined): string {
  if (!shortcut) return "";
  const first = shortcut.split(" / ")[0].trim();
  const parts = first.split("+").filter(Boolean);
  if (first.endsWith("++")) parts.push("+");
  const names = parts.map((p) => KEY_NAMES[p] ?? (p.length === 1 ? p.toUpperCase() : p));
  if (!isMac) return names.join("+");
  const order = ["⌃", "⌥", "⇧", "⌘"];
  const mods = names.filter((n) => order.includes(n)).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const rest = names.filter((n) => !order.includes(n));
  return mods.join("") + rest.join("");
}

/** Remembered UI choices (last colour, QAT, ribbon collapsed…), per user; `ns` keeps an editor
 *  kind's own apart (the ribbon passes its spec's `storage`). */
export function remembered<T>(key: string, fallback: T, ns = "key-docx"): T {
  try {
    const raw = localStorage.getItem(`${ns}.${key}`);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
export function remember(key: string, value: unknown, ns = "key-docx"): void {
  try {
    localStorage.setItem(`${ns}.${key}`, JSON.stringify(value));
  } catch {
    /* storage unavailable: the choice lasts for this session only */
  }
}

/** Points shown in the interface unit (cm outside the US, else inches) with one or two decimals. */
export function formatLength(pt: number | null | undefined, unit: "pt" | "cm" | "in" = defaultUnit()): string {
  if (pt == null || !Number.isFinite(pt)) return "";
  if (unit === "pt") return `${Math.round(pt * 10) / 10} pt`;
  if (unit === "in") return `${Math.round((pt / 72) * 100) / 100}″`;
  return `${Math.round((pt / 28.3465) * 100) / 100} cm`;
}
export function parseLength(text: string, unit: "pt" | "cm" | "in" = defaultUnit()): number | null {
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*(pt|cm|mm|in|″|"|pi)?\s*$/i.exec(text);
  if (!m) return null;
  const n = parseFloat(m[1].replace(",", "."));
  const u = (m[2] ?? unit).toLowerCase();
  if (u === "pt") return n;
  if (u === "cm") return n * 28.3465;
  if (u === "mm") return n * 2.83465;
  if (u === "pi") return n * 12;
  return n * 72;
}
export function defaultUnit(): "cm" | "in" {
  const lang = typeof navigator !== "undefined" ? navigator.language : "en-US";
  return /^en-(US|LR)|^my/.test(lang) ? "in" : "cm";
}

/** Keytip letters from a label: its initials, or its first two letters. */
export function keytipFrom(label: string, taken: Set<string>): string {
  const words = label.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  const letters = words.join("").toUpperCase();
  const candidates: string[] = [];
  if (words[0]) candidates.push(words[0][0].toUpperCase());
  if (words.length > 1) candidates.push((words[0][0] + words[1][0]).toUpperCase());
  for (let i = 1; i < letters.length; i++) candidates.push(letters[0] + letters[i]);
  for (const c of candidates) if (!taken.has(c) && ![...taken].some((t) => t.startsWith(c) || c.startsWith(t))) return c;
  for (let a = 65; a < 91; a++)
    for (let b = 48; b < 91; b++) {
      if (b > 57 && b < 65) continue;
      const c = String.fromCharCode(a, b);
      if (!taken.has(c) && ![...taken].some((t) => t.startsWith(c) || c.startsWith(t))) return c;
    }
  return "";
}
