// The `keybindings` contribution point (key-plugin-api `Keybinding`): a plugin declares the
// default keys of its commands in its manifest (`contributes.keybindings`), and they join the
// shell's own defaults (commands/catalog.ts) in the one keybindings system: the person's keymap
// overrides them, Settings › Keyboard lists and remaps them, and conflicts are found there
// (`keymapConflicts`) and checked for every first-party manifest at build time (keybindings.test.ts).
// A binding names an action of the plugin or, for a first-party plugin, a shell command it owns
// (`owns.commands`: its palette rows, such as canvas's `new-canvas`). A plugin that is off has no
// registered commands, so its keys bind nothing.
import type { Keybinding } from "@key/plugin-api";
import type { CommandSpec, Platform, When } from "../commands/registry";
import { normalizeBinding } from "../../shared/command-keys";
import { pluginManifests, type PluginManifest } from "./plugin-manifests";

export interface ContributedKeybinding {
  owner: string;
  command: string;
  keys: Partial<Record<Platform, readonly string[]>>;
  when?: When;
}

/** A manifest chord (`cmd+alt+c`) in the shell's grammar (`Meta+Alt+c`). */
export const chordKeys = (chord: string) => normalizeBinding(chord);

/** A when-condition the command system can hold: `a == 'x' && b` (equalities and flags). Other
 *  conditions are refused (a command's availability is an equality object). */
export function whenObject(when: string | null | undefined): When | undefined {
  if (!when?.trim()) return undefined;
  const out: Record<string, string | boolean> = {};
  for (const term of when.split("&&").map((t) => t.trim())) {
    const eq = /^([a-zA-Z][\w.]*)\s*==\s*'([^']*)'$/.exec(term);
    const flag = /^(!?)([a-zA-Z][\w.]*)$/.exec(term);
    if (eq) out[eq[1]] = eq[2];
    else if (flag) out[flag[2]] = flag[1] !== "!";
    else throw Error(`A keybinding's when-condition is equalities joined by &&: ${when}`);
  }
  return out;
}

/** Every manifest's keybindings, by the command they bind. */
export function contributedKeybindings(manifests: readonly PluginManifest[] = pluginManifests): ContributedKeybinding[] {
  const out: ContributedKeybinding[] = [];
  for (const manifest of manifests) {
    for (const binding of (manifest.contributes?.keybindings ?? []) as Keybinding[]) {
      const mac = chordKeys(binding.mac);
      const other = binding.other ? chordKeys(binding.other) : mac;
      const when = whenObject(binding.when);
      const existing = out.find((b) => b.owner === manifest.id && b.command === binding.action);
      if (existing) {
        // A second chord for the same command: an alternative key.
        existing.keys = { mac: [...(existing.keys.mac ?? []), mac], windows: [...(existing.keys.windows ?? []), other], linux: [...(existing.keys.linux ?? []), other] };
        continue;
      }
      out.push({ owner: manifest.id, command: binding.action, keys: { mac: [mac], windows: [other], linux: [other] }, ...(when ? { when } : {}) });
    }
  }
  return out;
}

let bindings: Map<string, ContributedKeybinding> | undefined;
/** The manifest's default keys (and their context) for a command, if a plugin declares them. */
export function manifestDefaults(command: string): Pick<CommandSpec, "keys" | "when"> | undefined {
  bindings ??= new Map(contributedKeybindings().map((b) => [b.command, b]));
  const found = bindings.get(command);
  return found && { keys: found.keys, ...(found.when ? { when: found.when } : {}) };
}
