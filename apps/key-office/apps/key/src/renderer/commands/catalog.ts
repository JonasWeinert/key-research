import type { CommandContext, CommandSpec, CommandRegistry } from "./registry";
import { displayBinding } from "./keys";
import { effectiveKeys, type Keymap } from "./keymap";
import type { Platform } from "./registry";
import type { Command } from "../Palette";
import { manifestDefaults } from "../contributions/keybindings";
const platformKeys = (...keys: string[]) => ({ mac: keys, windows: keys, linux: keys });
/** The shell's own default keys; plugins declare theirs in their manifests
 *  (`contributes.keybindings`, contributions/keybindings.ts): canvas's New canvas is ⌘⌥C there, notes' New note ⌘⌥N,
 *  citations' Copy reference ⌘⇧C and Copy in-text citation ⌘⇧A, search's Search everything ⌘⇧F,
 *  the library's Library ⌘⌥L and Highlights ⌘⇧H. */
export const COMMAND_DEFAULTS: Record<string, Partial<CommandSpec>> = {
  "quick-open": { category: "Find", keys: platformKeys("Mod+p"), allowInInput: true },
  palette: { category: "Find", keys: platformKeys("Mod+k"), allowInInput: true },
  search: { category: "Find", allowInInput: true },
  "look-up": { category: "Find", keys: platformKeys("Mod+Shift+e"), allowInInput: true },
  "copy-link": { category: "Selection", keys: platformKeys("Mod+l") },
  "copy-citation": { category: "Selection" },
  "copy-in-text": { category: "Selection" },
  // V8: act on the citation at the cursor in a note or document (no keys of their own: inside
  // the editors Enter, ⌃⌘C and double-click edit, ⌘-click opens).
  "citation.edit": { category: "Cite", allowInInput: true },
  "citation.open-cited": { category: "Cite", allowInInput: true },
  // S9: ⌥⌘S (⇧⌘S is Save As).
  "send-to": { category: "Selection", keys: platformKeys("Mod+Alt+s") },
  "selection.inspect": { category: "Selection" },
  "selection.open-beside": { category: "Selection", keys: platformKeys("Alt+Enter") },
  "selection.quick-look": { category: "Selection", keys: platformKeys("Space", "Mod+y") },
  "new-note": { category: "Create" },
  "new-canvas": { category: "Create" },
  library: { category: "Navigate" },
  tags: { category: "Library" }, databases: { category: "Library" },
  "review-new": { category: "Reviews" }, "review-open": { category: "Reviews" },
  highlights: { category: "Navigate" },
  inspector: { category: "Panels", keys: platformKeys("Mod+Shift+i"), allowInInput: true },
  sidebar: { category: "Panels", keys: platformKeys("Mod+Alt+b"), allowInInput: true },
  split: { category: "Panels", keys: platformKeys("Mod+\\"), allowInInput: true },
  capture: { category: "Create", keys: platformKeys("Ctrl+Alt+Space"), allowInInput: true },
  settings: { category: "Settings", keys: platformKeys("Mod+,"), allowInInput: true },
  "workspace-settings": { category: "Settings", keys: platformKeys("Mod+Alt+,"), allowInInput: true },
  shortcuts: { category: "Settings", keys: platformKeys("Mod+/"), allowInInput: true },
  "all-tabs": { category: "Navigate", keys: platformKeys("Ctrl+Tab"), allowInInput: true },
  // Key Help leads the Help menu, before the plugins' topics.
  help: { category: "Help", allowInInput: true },
};
/** Converts existing callbacks into specs; callbacks remain explicit and reusable in wave B.
 *  Default keys come from the shell's table above and from plugins' manifests. */
export function commandSpec(command: Command, enabled?: CommandSpec["enabled"]): CommandSpec {
  return {
    // A plugin's help topic (contributions/help.tsx) goes in the Help menu.
    id: command.id, title: command.label, category: command.id.startsWith("help.") ? "Help" : "Workspace", ...COMMAND_DEFAULTS[command.id], ...manifestDefaults(command.id),
    icon: command.icon, keywords: command.keywords, enabled, run: command.run,
  };
}
export function paletteCommands(registry: CommandRegistry, context: CommandContext, keymap: Keymap, platform: Platform, onError: (error: unknown) => void = error => console.error(error)): Command[] {
  return registry.list().filter(spec => registry.available(spec.id, context)).map(spec => ({
    id: spec.id, label: spec.title, icon: (spec.icon ?? "command") as Command["icon"], keywords: `${spec.category} ${spec.keywords ?? ""}`,
    shortcut: effectiveKeys(spec, keymap, platform).map(keys => displayBinding(keys, platform)).join(" / "),
    run: () => { void registry.execute(spec.id, context).catch(onError); },
  }));
}
