/** UI accelerator grammar, shared with native menu plumbing. No DOM or Electron imports. */
export type KeyPlatform = "mac" | "windows" | "linux";
const modifiers: Record<string, string> = { mod: "Mod", cmdorctrl: "Mod", cmd: "Meta", command: "Meta", meta: "Meta", ctrl: "Ctrl", control: "Ctrl", alt: "Alt", option: "Alt", shift: "Shift" };
const named: Record<string, string> = {
  space: "Space", spacebar: "Space", enter: "Enter", return: "Enter", esc: "Escape", escape: "Escape",
  tab: "Tab", backspace: "Backspace", delete: "Delete", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown",
  up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft", arrowright: "ArrowRight", plus: "Plus",
};
export interface Binding { key: string; modifiers: readonly string[] }
export function parseBinding(value: string): Binding {
  const parts = value.trim().split("+").map(s => s.trim());
  const last = parts.pop() ?? "";
  const mods = parts.map(p => modifiers[p.toLowerCase()]);
  if (mods.some(p => !p) || new Set(mods).size !== mods.length || (mods.includes("Mod") && (mods.includes("Meta") || mods.includes("Ctrl"))))
    throw Error(`Invalid modifiers: ${value}`);
  const key = named[last.toLowerCase()] ?? (/^F([1-9]|1[0-9]|2[0-4])$/i.test(last) ? last.toUpperCase() : [...last].length === 1 && !/\s|\+/.test(last) ? last.toLowerCase() : "");
  if (!key || modifiers[last.toLowerCase()]) throw Error(`Invalid key: ${value}`);
  return { key, modifiers: ["Mod", "Meta", "Ctrl", "Alt", "Shift"].filter(m => mods.includes(m)) };
}
export function normalizeBinding(value: string): string {
  const b = parseBinding(value); return [...b.modifiers, b.key].join("+");
}
export function resolvedBinding(value: string, platform: KeyPlatform): string {
  const b = parseBinding(value);
  const mods = b.modifiers.map(m => m === "Mod" ? platform === "mac" ? "Meta" : "Ctrl" : m);
  return [...["Meta", "Ctrl", "Alt", "Shift"].filter(m => mods.includes(m)), b.key].join("+");
}
export type KeyPress = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & { code?: string };
export function matchesBinding(value: string, event: KeyPress, platform: KeyPlatform): boolean {
  const b = parseBinding(resolvedBinding(value, platform));
  if (event.metaKey !== b.modifiers.includes("Meta") || event.ctrlKey !== b.modifiers.includes("Ctrl") || event.altKey !== b.modifiers.includes("Alt") || (event.shiftKey !== b.modifiers.includes("Shift") && !(b.key === "Plus" && event.key === "+" && event.shiftKey))) return false;
  const key = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === (b.key === "Plus" ? "+" : b.key)) return true;
  // Option and Shift change event.key (⌥⌘, -> ≤); use physical codes only for shortcuts.
  if (!b.modifiers.some(m => m !== "Shift") || (!event.altKey && !event.shiftKey)) return false;
  const codeKey: Record<string, string> = { Slash: "/", Backslash: "\\", BracketLeft: "[", BracketRight: "]", Comma: ",", Period: ".", Minus: "-", Equal: "=", Semicolon: ";", Quote: "'", Backquote: "`" };
  const base = event.code?.startsWith("Key") ? event.code.slice(3).toLowerCase() : event.code?.startsWith("Digit") ? event.code.slice(5) : codeKey[event.code ?? ""];
  return base === b.key;
}
export function displayBinding(value: string, platform: KeyPlatform): string {
  const b = parseBinding(resolvedBinding(value, platform));
  const names: Record<string, string> = { Meta: platform === "mac" ? "⌘" : "Super", Ctrl: platform === "mac" ? "⌃" : "Ctrl", Alt: platform === "mac" ? "⌥" : "Alt", Shift: platform === "mac" ? "⇧" : "Shift", Enter: "↩", Tab: "⇥", Escape: "Esc", Backspace: "⌫", Delete: "⌦", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Plus: "+" };
  return [...b.modifiers, b.key].map(p => names[p] ?? (p.length === 1 ? p.toUpperCase() : p)).join(platform === "mac" ? "" : "+");
}
export function electronAccelerator(value: string, platform: KeyPlatform): string {
  const b = parseBinding(resolvedBinding(value, platform));
  const names: Record<string, string> = { Meta: "Super", Ctrl: "Ctrl", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Plus: "Plus" };
  if (platform === "mac") names.Meta = "Command";
  return [...b.modifiers, b.key].map(p => names[p] ?? (p.length === 1 ? p.toUpperCase() : p)).join("+");
}
/** Accelerators of main's own menu items (no renderer command); renderer menus label from these. */
export const NATIVE_ACCELERATORS = { share: "Alt+CmdOrCtrl+S" } as const;
