// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { CommandRegistry } from "./registry";
import { registerEditorCommands, activeEditorKind, engineBindings } from "./editor-commands";
import { dispatchShortcut } from "./dispatcher";
import { SLASH_ITEMS } from "../note-editor/menus";
it("registers all note block actions with stable unique ids", () => {
  expect(SLASH_ITEMS.length).toBeGreaterThan(20);
  expect(new Set(SLASH_ITEMS.map(item => item.id)).size).toBe(SLASH_ITEMS.length);
  expect(SLASH_ITEMS.every(item => item.label && item.group && typeof item.run === "function")).toBe(true);
});
it("routes shared engine commands to the focused tab and respects live enabled state", async () => {
  const registry = new CommandRegistry(), first = document.createElement("div"), second = document.createElement("div");
  first.tabIndex = second.tabIndex = 0; document.body.append(first, second);
  const run1 = vi.fn(), run2 = vi.fn(); let enabled = true;
  const command = { id: "format.bold", title: "Bold", category: "Font", shortcut: "Mod+B", run: run1 };
  const off1 = registerEditorCommands("docx", first, [command], registry), off2 = registerEditorCommands("docx", second, [{ ...command, run: run2, enabled: () => enabled }], registry);
  try {
    second.focus(); expect(activeEditorKind()).toBe("docx"); expect(registry.list()).toHaveLength(1);
    await registry.execute("docx.format.bold", { editor: activeEditorKind() }); expect(run2).toHaveBeenCalledOnce(); expect(run1).not.toHaveBeenCalled();
    enabled = false; expect(await registry.execute("docx.format.bold", { editor: activeEditorKind() })).toBe(false);
    first.focus(); await registry.execute("docx.format.bold", { editor: activeEditorKind() }); expect(run1).toHaveBeenCalledOnce();
    off1(); off1(); expect(registry.list()).toHaveLength(1);
    enabled = true; second.focus(); await registry.execute("docx.format.bold", { editor: activeEditorKind() }); expect(run2).toHaveBeenCalledTimes(2);
  } finally { off1(); off2(); first.remove(); second.remove(); }
  expect(registry.list()).toHaveLength(0);
});
it("prevents editor local defaults from reappearing after remapping or disabling", () => {
  const registry = new CommandRegistry(), run = vi.fn();
  registry.register({ id: "note.bold", title: "Bold", category: "Note", ownsDefaultKeys: true, allowInInput: true, keys: { mac: ["Mod+b"] }, run });
  const event = { key: "b", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };
  expect(dispatchShortcut(registry, { "note.bold": [] }, "mac", event, { context: {}, editable: true }, () => {})).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(engineBindings("Mod++ / Mod+Shift+Z")).toEqual(["Mod+Plus", "Mod+Shift+z"]);
});
it("offers native-reader proxies only for their owning active view", async () => {
  const { registerRemoteCommands } = await import("./remote-commands");
  const registry = new CommandRegistry(), run = vi.fn();
  const off = registerRemoteCommands(registry, "pdf:a", [{ id: "pdf.find", title: "Find in PDF", category: "PDF", keys: { mac: ["Mod+f"] } }], run);
  try {
    expect(await registry.execute("pdf.find", { view: "pdf:b" })).toBe(false);
    expect(await registry.execute("pdf.find", { view: "pdf:a" })).toBe(true);
    expect(run).toHaveBeenCalledWith("pdf:a", "pdf.find");
  } finally { off(); }
});
