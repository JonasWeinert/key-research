// Shortcut labels derived from the effective bindings: a menu, a share action or a palette row
// that runs a command shows that command's binding as the person has it now (their keymap,
// else the command's default), never a copy typed beside it.
import { commandRegistry, type CommandRegistry, type CommandSpec, type Platform } from "../commands/registry";
import { COMMAND_DEFAULTS } from "../commands/catalog";
import { manifestDefaults } from "./keybindings";
import { effectiveKeys, type Keymap } from "../commands/keymap";
import { currentPlatform, displayBinding, parseBinding, resolvedBinding } from "../commands/keys";
import { NATIVE_ACCELERATORS } from "../../shared/command-keys";

let keymap: Keymap = {};
/** The keymap the window's shortcuts run with (CommandCenter keeps it current). */
export function setEffectiveKeymap(next: Keymap | undefined) {
  keymap = next ?? {};
}
export const effectiveKeymap = () => keymap;

/** Where a shortcut label comes from: the registry (else `spec`, a surface's own command before
 *  it registers), the person's keymap and the platform. */
export interface ShortcutOptions {
  registry?: CommandRegistry;
  keymap?: Keymap;
  platform?: Platform;
  spec?: Pick<CommandSpec, "id" | "keys">;
}

/** The label of a command's first effective binding ("⌘⇧C"), or undefined when it has none. */
export function shortcutLabel(commandId: string, options: ShortcutOptions = {}): string | undefined {
  const platform = options.platform ?? currentPlatform();
  const defaults = COMMAND_DEFAULTS[commandId] || manifestDefaults(commandId) ? { ...COMMAND_DEFAULTS[commandId], ...manifestDefaults(commandId) } : undefined;
  const spec = (options.registry ?? commandRegistry).get(commandId) ?? options.spec ?? (defaults && { id: commandId, keys: defaults.keys });
  const keys = spec ? effectiveKeys(spec, options.keymap ?? keymap, platform) : [];
  return keys.length ? displayBinding(keys[0], platform) : undefined;
}

/** A native menu item's accelerator (main's menu template), in the order macOS menus show
 *  modifiers: ⌃⌥⇧⌘. */
export function nativeShortcutLabel(id: keyof typeof NATIVE_ACCELERATORS, platform: Platform = currentPlatform()): string {
  const binding = parseBinding(resolvedBinding(NATIVE_ACCELERATORS[id], platform));
  if (platform !== "mac") return displayBinding(NATIVE_ACCELERATORS[id], platform);
  const glyph: Record<string, string> = { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘" };
  return ["Ctrl", "Alt", "Shift", "Meta"].filter((m) => binding.modifiers.includes(m)).map((m) => glyph[m]).join("") + displayBinding(binding.key, platform);
}

/** A control's hover text with its command's effective shortcut: "Copy link (⌘L)". */
export function withShortcut(title: string, commandId: string, options: ShortcutOptions = {}): string {
  const label = shortcutLabel(commandId, options);
  return label ? `${title} (${label})` : title;
}

/** A control's hover text with a key a surface handles itself (not a command), written in
 *  the same order as every other shortcut: "Reading mode (⌘⇧R)". */
export function withKeys(title: string, binding: string, platform: Platform = currentPlatform()): string {
  return `${title} (${displayBinding(binding, platform)})`;
}
