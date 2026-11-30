import { contextsOverlap, type CommandSpec, type Platform } from "./registry";
import { resolvedBinding } from "./keys";
import type { Keymap } from "../../shared/keyboard-settings";
export { parseKeymap, validateKeymap } from "../../shared/keyboard-settings";
export type { Keymap } from "../../shared/keyboard-settings";
export const effectiveKeys = (spec: Pick<CommandSpec, "id" | "keys">, keymap: Keymap, platform: Platform): readonly string[] =>
  Object.hasOwn(keymap, spec.id) ? keymap[spec.id] : spec.keys?.[platform] ?? [];
export interface KeyConflict { keys: string; first: string; second: string }
export function keymapConflicts(commands: readonly CommandSpec[], keymap: Keymap, platform: Platform): KeyConflict[] {
  const conflicts: KeyConflict[] = [], seen = new Map<string, CommandSpec[]>();
  for (const command of commands) for (const keys of new Set(effectiveKeys(command, keymap, platform).map(k => resolvedBinding(k, platform)))) {
    const prior = seen.get(keys) ?? [];
    for (const other of prior) if (contextsOverlap(command.when, other.when)) conflicts.push({ keys, first: other.id, second: command.id });
    seen.set(keys, [...prior, command]);
  }
  return conflicts;
}
export const unknownCommands = (commands: readonly CommandSpec[], keymap: Keymap) => Object.keys(keymap).filter(id => !commands.some(c => c.id === id));
export function remap(keymap: Keymap, id: string, keys: readonly string[] | undefined): Keymap {
  const next = { ...keymap };
  if (keys === undefined) delete next[id]; else next[id] = keys;
  return next;
}
