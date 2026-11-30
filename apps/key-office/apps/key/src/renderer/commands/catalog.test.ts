import { expect, it, vi } from "vitest";
import { CommandRegistry } from "./registry";
import { commandSpec, paletteCommands, COMMAND_DEFAULTS } from "./catalog";
it("preserves existing shell/menu shortcut identities", () => {
  for (const [id, key] of Object.entries({ "quick-open": "Mod+p", palette: "Mod+k", search: "Mod+Shift+f", "copy-link": "Mod+l", "copy-citation": "Mod+Shift+c", "copy-in-text": "Mod+Shift+a", "send-to": "Mod+Shift+s", inspector: "Mod+Shift+i", highlights: "Mod+Shift+h", shortcuts: "Mod+/", settings: "Mod+,", split: "Mod+\\" })) expect(COMMAND_DEFAULTS[id].keys?.mac).toContain(key);
});
it("feeds current remaps and guarded command callbacks to the palette", () => {
  const registry = new CommandRegistry(), run = vi.fn();
  registry.register(commandSpec({ id: "copy-link", label: "Copy link", icon: "link", run }, c => c.selected === true));
  expect(paletteCommands(registry, {}, {}, "mac")).toEqual([]);
  const rows = paletteCommands(registry, { selected: true }, { "copy-link": ["Mod+Shift+l"] }, "mac");
  expect(rows[0].shortcut).toBe("⌘⇧L"); rows[0].run(); expect(run).toHaveBeenCalledTimes(1);
  expect(paletteCommands(registry, { selected: true }, { "copy-link": [] }, "mac")[0].shortcut).toBe("");
});
