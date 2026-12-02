import { expect, it, vi } from "vitest";
import { CommandRegistry } from "./registry";
import { commandSpec, paletteCommands, COMMAND_DEFAULTS } from "./catalog";
it("preserves existing shell/menu shortcut identities", () => {
  for (const [id, key] of Object.entries({ "quick-open": "Mod+p", palette: "Mod+k", "copy-link": "Mod+l", "send-to": "Mod+Shift+s", inspector: "Mod+Shift+i", shortcuts: "Mod+/", settings: "Mod+,", split: "Mod+\\" })) expect(COMMAND_DEFAULTS[id].keys?.mac).toContain(key);
});
it("keeps Search everything's ⌘⇧F, now declared in search's manifest", () => {
  const spec = commandSpec({ id: "search", label: "Search everything…", icon: "search", run: vi.fn() });
  expect(spec.keys?.mac).toContain("Meta+Shift+f");
  expect(spec.category).toBe("Find");
});
it("keeps citations' copy keys, now declared in its manifest", () => {
  const run = vi.fn();
  expect(commandSpec({ id: "copy-citation", label: "Copy reference", icon: "quote", run }).keys?.mac).toContain("Meta+Shift+c");
  expect(commandSpec({ id: "copy-in-text", label: "Copy in-text citation", icon: "quote", run }).keys?.mac).toContain("Meta+Shift+a");
  expect(commandSpec({ id: "copy-citation", label: "Copy reference", icon: "quote", run }).category).toBe("Selection");
});
it("keeps the library's Library ⌘⌥L and Highlights ⌘⇧H, now declared in its manifest", () => {
  const run = vi.fn();
  expect(commandSpec({ id: "library", label: "Library", icon: "library", run }).keys?.mac).toContain("Meta+Alt+l");
  expect(commandSpec({ id: "highlights", label: "All Highlights", icon: "highlight", run }).keys?.mac).toContain("Meta+Shift+h");
});
it("feeds current remaps and guarded command callbacks to the palette", () => {
  const registry = new CommandRegistry(), run = vi.fn();
  registry.register(commandSpec({ id: "copy-link", label: "Copy link", icon: "link", run }, c => c.selected === true));
  expect(paletteCommands(registry, {}, {}, "mac")).toEqual([]);
  const rows = paletteCommands(registry, { selected: true }, { "copy-link": ["Mod+Shift+l"] }, "mac");
  expect(rows[0].shortcut).toBe("⌘⇧L"); rows[0].run(); expect(run).toHaveBeenCalledTimes(1);
  expect(paletteCommands(registry, { selected: true }, { "copy-link": [] }, "mac")[0].shortcut).toBe("");
});
