import { describe, expect, it } from "vitest";
import { COMMAND_DEFAULTS, commandSpec } from "../commands/catalog";
import { effectiveKeys, keymapConflicts } from "../commands/keymap";
import type { CommandSpec } from "../commands/registry";
import { displayBinding } from "../commands/keys";
import { contributedKeybindings, manifestDefaults, whenObject } from "./keybindings";
import { pluginManifests, type PluginManifest } from "./plugin-manifests";
import { shortcutLabel } from "./shortcuts";

const run = () => undefined;
/** Every command with default keys: the shell's own and every first-party manifest's. */
const allDefaults = (manifests: readonly PluginManifest[] = pluginManifests): CommandSpec[] => [
  ...Object.entries(COMMAND_DEFAULTS).filter(([id]) => !contributedKeybindings(manifests).some((b) => b.command === id)).map(([id, d]) => ({ id, title: id, category: "x", ...d, run })),
  ...contributedKeybindings(manifests).map((b) => ({ id: b.command, title: b.command, category: "x", keys: b.keys, when: b.when, run })),
];

describe("keybindings declared in manifests", () => {
  it("binds canvas's New canvas to ⌘⌥C from its manifest, not the shell's table", () => {
    expect(COMMAND_DEFAULTS["new-canvas"].keys).toBeUndefined();
    const canvas = contributedKeybindings().find((b) => b.command === "new-canvas");
    expect(canvas).toMatchObject({ owner: "org.key.canvas", keys: { mac: ["Meta+Alt+c"], windows: ["Ctrl+Alt+c"], linux: ["Ctrl+Alt+c"] } });
    const spec = commandSpec({ id: "new-canvas", label: "New canvas", icon: "canvas", run });
    expect(spec.category).toBe("Create");
    expect(displayBinding(effectiveKeys(spec, {}, "mac")[0], "mac")).toBe("⌘⌥C");
    expect(displayBinding(effectiveKeys(spec, {}, "windows")[0], "windows")).toBe("Ctrl+Alt+C");
    // The label menus show, with no registered command (the canvas plugin's row not mounted).
    expect(shortcutLabel("new-canvas", { platform: "mac", keymap: {} })).toBe("⌘⌥C");
  });

  it("lets the person's keymap override or remove a manifest's keys", () => {
    const spec = commandSpec({ id: "new-canvas", label: "New canvas", icon: "canvas", run });
    expect(effectiveKeys(spec, { "new-canvas": ["Mod+Shift+n"] }, "mac")).toEqual(["Mod+Shift+n"]);
    expect(effectiveKeys(spec, { "new-canvas": [] }, "mac")).toEqual([]);
    expect(shortcutLabel("new-canvas", { platform: "mac", keymap: { "new-canvas": [] } })).toBeUndefined();
  });

  it("finds no conflicts among the shell's and every first-party manifest's defaults", () => {
    for (const platform of ["mac", "windows", "linux"] as const) expect(keymapConflicts(allDefaults(), {}, platform)).toEqual([]);
  });

  it("reports a plugin's binding that takes a key the shell already uses", () => {
    const clash = { id: "org.example.clash", name: "Clash", contributes: { keybindings: [{ action: "org.example.clash.go", mac: "cmd+k" }, { action: "org.example.clash.view", mac: "cmd+alt+shift+e", when: "view == 'pdf'" }] } } as unknown as PluginManifest;
    const conflicts = keymapConflicts(allDefaults([...pluginManifests, clash]), {}, "mac");
    expect(conflicts).toEqual([{ keys: "Meta+k", first: "palette", second: "org.example.clash.go" }]);
    // Remapped away: no conflict.
    expect(keymapConflicts(allDefaults([...pluginManifests, clash]), { "org.example.clash.go": ["Mod+Alt+g"] }, "mac")).toEqual([]);
  });

  it("reads when-conditions the command system can hold, and refuses others", () => {
    expect(whenObject("view == 'pdf' && workspace.open")).toEqual({ view: "pdf", "workspace.open": true });
    expect(whenObject("!selection.empty")).toEqual({ "selection.empty": false });
    expect(whenObject(undefined)).toBeUndefined();
    expect(() => whenObject("selection.count >= 1")).toThrow(/equalities/);
    expect(manifestDefaults("palette")).toBeUndefined();
  });
});
