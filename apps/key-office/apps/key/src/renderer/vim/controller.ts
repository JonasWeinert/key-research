// The Vim layer's place in the app: editors register as Vim surfaces (notes through
// ProseMirror, documents and decks through the office host's queue); one window listener,
// ahead of the shortcut dispatcher, gives a focused surface its keys while the Vim setting is
// on. Every Vim key is a registry command (`vim.*`), so the palette lists them, Settings ›
// Keyboard remaps them and Command-hold shows them; a remapped key reaches the grammar as the
// key it stands for. With the setting off nothing is registered and no key is touched.
import { commandRegistry, type CommandRegistry, type CommandSpec, type Platform } from "../commands/registry";
import type { Keymap } from "../commands/keymap";
import { parseBinding } from "../commands/keys";
import type { VimMode } from "./core";
import type { VimSession } from "./session";

export type VimKind = "note" | "docx" | "pptx";
export interface VimSurface {
  kind: VimKind;
  session: VimSession;
  /** The key's target is this editor's text. */
  owns(target: Element): boolean;
  /** It can be edited now (not read-only, not torn down). */
  active(): boolean;
  /** Something open over the text (a suggestion menu) answers Escape itself. */
  escapeTaken?(): boolean;
  /** The surface was given a key (the adapter remembers where it came from). */
  focused?(target: Element): void;
}

/** One Vim key: the registry command, the key the grammar knows it as, and its default. */
interface VimKeySpec { id: string; key: string; title: string; binding: string }
const k = (id: string, key: string, title: string, binding = key): VimKeySpec => ({ id: `vim.${id}`, key, title, binding });
export const VIM_KEYS: readonly VimKeySpec[] = [
  k("normalMode", "Escape", "Normal Mode", "Escape"),
  k("left", "h", "Move Left"), k("down", "j", "Move Down"), k("up", "k", "Move Up"), k("right", "l", "Move Right"),
  k("wordForward", "w", "Next Word"), k("wordBackward", "b", "Previous Word"), k("wordEnd", "e", "End of Word"),
  k("bigWordForward", "W", "Next WORD", "Shift+w"), k("bigWordBackward", "B", "Previous WORD", "Shift+b"), k("bigWordEnd", "E", "End of WORD", "Shift+e"),
  k("lineStart", "0", "Start of Line"), k("firstNonBlank", "^", "First Character of Line"), k("lineEnd", "$", "End of Line"),
  k("goPrefix", "g", "Go (gg: First Line; gj, gk: by Paragraph)"), k("lastLine", "G", "Last Line", "Shift+g"),
  k("paragraphBackward", "{", "Previous Paragraph"), k("paragraphForward", "}", "Next Paragraph"),
  k("findForward", "f", "Find Character"), k("findBackward", "F", "Find Character Backward", "Shift+f"),
  k("tillForward", "t", "Till Character"), k("tillBackward", "T", "Till Character Backward", "Shift+t"),
  k("repeatFind", ";", "Repeat Find"), k("repeatFindReverse", ",", "Repeat Find Backward"),
  k("delete", "d", "Delete (Operator)"), k("change", "c", "Change (Operator)"), k("yank", "y", "Yank (Operator)"),
  k("deleteChar", "x", "Delete Character"), k("deleteCharBefore", "X", "Delete Character Before", "Shift+x"),
  k("deleteToEnd", "D", "Delete to End of Line", "Shift+d"), k("changeToEnd", "C", "Change to End of Line", "Shift+c"),
  k("substitute", "s", "Substitute Character"), k("substituteLine", "S", "Substitute Line", "Shift+s"),
  k("yankLine", "Y", "Yank Line", "Shift+y"), k("replaceChar", "r", "Replace Character"),
  k("pasteAfter", "p", "Paste After"), k("pasteBefore", "P", "Paste Before", "Shift+p"),
  k("undo", "u", "Undo"), k("redo", "<C-r>", "Redo", "Ctrl+r"), k("repeat", ".", "Repeat Last Change"),
  k("insert", "i", "Insert"), k("append", "a", "Append"), k("insertLineStart", "I", "Insert at Line Start", "Shift+i"), k("appendLineEnd", "A", "Append at Line End", "Shift+a"),
  k("openBelow", "o", "Open Line Below"), k("openAbove", "O", "Open Line Above", "Shift+o"),
  k("visual", "v", "Visual Mode"), k("visualLine", "V", "Visual Line Mode", "Shift+v"),
];

/** Does `binding` (registry grammar) name this key press? Letters compare with Shift; other
 *  characters as typed (the layout decides whether `$` needs Shift). */
export function vimBindingMatches(binding: string, event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  let b;
  try { b = parseBinding(binding); } catch { return false; }
  // Vim's Ctrl is Control on every platform (Ctrl-r), never Command.
  if (event.ctrlKey !== b.modifiers.includes("Ctrl") || event.metaKey !== b.modifiers.includes("Meta") || event.altKey !== b.modifiers.includes("Alt")) return false;
  if (b.key.length === 1 && /\p{L}/u.test(b.key)) return event.key.toLowerCase() === b.key && event.shiftKey === b.modifiers.includes("Shift");
  if (b.key.length === 1) return event.key === b.key;
  return event.key === b.key && event.shiftKey === b.modifiers.includes("Shift");
}

/** The key the grammar sees for a press, through the user's remapping; "" for a key whose
 *  command was moved elsewhere or disabled; null for keys that are not Vim's. */
export function vimKeyFor(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">, keymap: Keymap, raw = false): string | null {
  const printable = [...event.key].length === 1;
  if (raw) return printable && !event.ctrlKey ? event.key : event.key === "Escape" ? "Escape" : null;
  for (const spec of VIM_KEYS) {
    const keys = Object.hasOwn(keymap, spec.id) ? keymap[spec.id] : [spec.binding];
    if (keys.some(b => vimBindingMatches(b, event))) return spec.key;
  }
  // A default that now belongs to nothing (remapped or disabled) does nothing.
  if (VIM_KEYS.some(spec => Object.hasOwn(keymap, spec.id) && vimBindingMatches(spec.binding, event))) return "";
  if (event.ctrlKey && event.key === "[") return "Escape";
  if (event.ctrlKey) return null;
  return printable ? event.key : null;
}

// ── surfaces and the status the bar shows ────────────────────────────────

const surfaces = new Set<VimSurface>();
let current: VimSurface | undefined;
let on = false;
const listeners = new Set<() => void>();
export interface VimStatus { kind: VimKind; mode: VimMode; pending: string }
let status: VimStatus | null = null;
const publish = () => {
  const next = on && current && current.active() ? { kind: current.kind, mode: current.session.mode, pending: current.session.pending } : null;
  if (JSON.stringify(next) === JSON.stringify(status)) return;
  status = next;
  listeners.forEach(l => l());
};
export const vimStatus = () => status;
export const subscribeVimStatus = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const vimEnabled = () => on;
/** The surface keys go to (the last one focused), for the registry's commands. */
export const currentVimSurface = () => (current && surfaces.has(current) && current.active() ? current : undefined);

export function registerVimSurface(surface: VimSurface): () => void {
  surfaces.add(surface);
  const off = surface.session.subscribe(() => { if (surface === current) publish(); });
  return () => {
    off();
    surfaces.delete(surface);
    if (current === surface) { current = undefined; publish(); }
  };
}
const surfaceAt = (target: EventTarget | null) => {
  if (!(target instanceof Element)) return undefined;
  for (const s of surfaces) if (s.owns(target) && s.active()) return s;
};
function focusSurface(target: EventTarget | null) {
  const s = surfaceAt(target);
  if (s) s.focused?.(target as Element);
  if (s !== current && (s || !(target instanceof Element) || !target.closest(".kx-palette, [aria-modal='true']"))) { current = s; publish(); }
  return s;
}

// ── the window listener and the registry ─────────────────────────────────

/** The surface is in a mode where the grammar reads keys (not insert). */
const reading = (s: VimSurface | undefined) => !!s && s.session.mode !== "insert";

export function vimCommandSpecs(): CommandSpec[] {
  return VIM_KEYS.map(spec => ({
    id: spec.id, title: `Vim: ${spec.title}`, category: "Vim", keywords: `vim ${spec.key}`,
    keys: { mac: [spec.binding], windows: [spec.binding], linux: [spec.binding] } satisfies Partial<Record<Platform, readonly string[]>>,
    allowInInput: true,
    // Normal and visual mode read keys; Escape also leaves insert mode (unless a menu takes it).
    enabled: () => {
      const s = currentVimSurface();
      return !!s && (reading(s) || (spec.key === "Escape" && !s.escapeTaken?.()));
    },
    run: () => { currentVimSurface()?.session.key(spec.key); },
  }));
}

export interface VimInstall { enabled: () => boolean; keymap: () => Keymap; platform?: Platform; registry?: CommandRegistry }
/** Installs the Vim layer in a window; returns how to remove it. */
export function installVimEditing(win: Window, options: VimInstall): () => void {
  const registry = options.registry ?? commandRegistry;
  let disposeCommands: (() => void)[] = [];
  const sync = () => {
    const want = options.enabled();
    if (want === on && (!want || disposeCommands.length)) return;
    on = want;
    disposeCommands.forEach(d => d()); disposeCommands = [];
    if (on) for (const spec of vimCommandSpecs()) { try { disposeCommands.push(registry.register(spec)); } catch { /* registered by another window's install */ } }
    for (const s of surfaces) s.session.reset("normal");
    publish();
  };
  sync();
  const keydown = (event: KeyboardEvent) => {
    sync();
    if (!on || event.defaultPrevented) return;
    const surface = focusSurface(event.target);
    if (!surface) return;
    const session = surface.session;
    if (event.isComposing || event.keyCode === 229 || event.metaKey) return;
    let key: string | null;
    if (session.mode === "insert") {
      // Insert mode belongs to the editor (and the input method); only leaving it is Vim's.
      if (event.key === "Enter" && !event.altKey && !event.ctrlKey) session.typedText("\n");
      else if (event.key === "Backspace") session.typedBackspace();
      if (event.altKey || surface.escapeTaken?.() || vimKeyFor(event, options.keymap()) !== "Escape") return;
      key = "Escape";
    } else if (event.altKey) return;
    else if (!session.machine.wantsChar && !event.ctrlKey && ["Enter", "Backspace", "Delete"].includes(event.key)) {
      // Editing keys in normal mode act as Vim's (never the editor's: Enter would split a line).
      key = ({ Enter: "j", Backspace: "h", Delete: "x" } as Record<string, string>)[event.key];
    } else key = vimKeyFor(event, options.keymap(), session.machine.wantsChar);
    if (key === null) return;
    const consumed = key === "" ? session.mode !== "insert" : session.key(key);
    if (consumed) { event.preventDefault(); event.stopImmediatePropagation(); }
    publish();
  };
  // What insert mode types, for `.` (an input method's text arrives once it is committed).
  const typed = (event: Event) => {
    if (!on) return;
    const s = currentVimSurface();
    if (!s || s.session.mode !== "insert" || !s.owns(event.target as Element)) return;
    if (event.type === "compositionend") { s.session.typedText((event as CompositionEvent).data ?? ""); return; }
    const input = event as InputEvent;
    if ((input.inputType === "insertText" || input.inputType === "insertReplacementText") && !input.isComposing && input.data) s.session.typedText(input.data);
  };
  const focus = (event: FocusEvent) => { if (on) focusSurface(event.target); };
  win.addEventListener("keydown", keydown, true);
  win.addEventListener("beforeinput", typed, true);
  win.addEventListener("compositionend", typed, true);
  win.addEventListener("focusin", focus, true);
  return () => {
    win.removeEventListener("keydown", keydown, true);
    win.removeEventListener("beforeinput", typed, true);
    win.removeEventListener("compositionend", typed, true);
    win.removeEventListener("focusin", focus, true);
    disposeCommands.forEach(d => d()); disposeCommands = [];
    on = false;
    publish();
  };
}

/** For tests: forget every surface. */
export function resetVimSurfaces() { surfaces.clear(); current = undefined; on = false; status = null; }
