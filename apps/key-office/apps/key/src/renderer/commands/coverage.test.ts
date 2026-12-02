// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { CommandRegistry } from "./registry";
import { registerEditorCommands, activeEditorKind, engineBindings } from "./editor-commands";
import { dispatchShortcut } from "./dispatcher";
import { SLASH_ITEMS } from "../../../../../../../plugins/org.key.notes/ui/note-editor/menus";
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

it("routes real media commands by focus and suppresses remapped local defaults", async () => {
  const { createElement, act } = await import("react"), { createRoot } = await import("react-dom/client");
  const { MediaImageViewer } = await import("../../../../../../../plugins/org.key.media/ui/MediaImageViewer"), { MediaVideoViewer } = await import("../../../../../../../plugins/org.key.media/ui/MediaVideoViewer");
  const { commandRegistry } = await import("./registry"), { activeSurface } = await import("./surface-commands"), { installShortcuts } = await import("./dispatcher");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const off = installShortcuts(document, commandRegistry, { platform: "mac", keymap: () => ({ "media.image.rotate": ["Alt+r"] }), context: () => ({ surface: activeSurface() }), onError: error => { throw error; } });
  try {
    await act(async () => root.render(createElement("div", null, createElement(MediaImageViewer, { src: "one.png", title: "One" }), createElement(MediaImageViewer, { src: "two.png", title: "Two" }), createElement(MediaVideoViewer, { title: "Video", playback: { mode: "video", url: "https://fixture.test/video.webm" } }))));
    for (const id of ["media.image.zoomIn", "media.image.zoomOut", "media.image.fit", "media.image.rotate", "media.image.annotate", "media.video.playPause", "media.video.annotate", "media.video.forward"]) {
      const spec = commandRegistry.get(id)!; expect(spec, id).toBeDefined(); expect(spec.when).toEqual({ surface: id.startsWith("media.image") ? "media.image" : "media.video" }); expect(spec.keys?.mac?.length).toBeGreaterThan(0);
    }
    const canvases = host.querySelectorAll<HTMLElement>('[aria-label="Image canvas"]'); canvases[1].focus();
    expect(activeSurface()).toBe("media.image");
    await act(async () => canvases[1].dispatchEvent(new KeyboardEvent("keydown", { key: "+", shiftKey: true, bubbles: true, cancelable: true })));
    expect([...host.querySelectorAll('[aria-label="Image zoom"]')].map(el => el.textContent)).toEqual(["100%", "125%"]);
    await act(async () => canvases[1].dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true })));
    expect(host.querySelectorAll<HTMLElement>(".kx-media-image-stage")[1].style.transform).toContain("rotate(0deg)");
    await act(async () => canvases[1].dispatchEvent(new KeyboardEvent("keydown", { key: "r", altKey: true, bubbles: true, cancelable: true })));
    expect(host.querySelectorAll<HTMLElement>(".kx-media-image-stage")[1].style.transform).toContain("rotate(90deg)");
    expect(commandRegistry.available("media.video.playPause", { surface: activeSurface() })).toBe(false);
  } finally { off(); await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("covers file editor, folder terminal and run intents with guarded portable bindings", async () => {
  const { fileCommands } = await import("../../../../../../../plugins/org.key.files/ui/commands"), { registerSurfaceCommands, activeSurface } = await import("./surface-commands");
  const registry = new CommandRegistry(), root = document.createElement("section"), input = document.createElement("textarea"); root.append(input); document.body.append(root);
  const run = vi.fn(), terminal = vi.fn();
  const specs = fileCommands({ find: vi.fn(), wrap: vi.fn(), reload: vi.fn(), openDefault: vi.fn(), reveal: vi.fn(), terminal, run });
  const off = registerSurfaceCommands("files", root, specs, registry);
  try {
    input.focus(); const context = { surface: activeSurface(registry) }; expect(registry.list()).toHaveLength(7);
    for (const spec of registry.list()) { expect(spec.when).toEqual({ surface: "files" }); expect(spec.keys?.mac?.length).toBeGreaterThan(0); expect(spec.allowInInput).toBe(true); }
    await registry.execute("files.run", context); await registry.execute("files.terminal", context);
    expect(run).toHaveBeenCalledOnce(); expect(terminal).toHaveBeenCalledOnce(); expect(await registry.execute("files.run", { surface: "media.image" })).toBe(false);
  } finally { off(); root.remove(); }
});

it("uses the shared registry contract for extension citation and clip commands", async () => {
  const { default: metadata } = await import("../../shared/browser-commands.json");
  const registry = new CommandRegistry(), run = vi.fn(); const off = metadata.map(spec => registry.register({ ...spec, when: Object.fromEntries(Object.entries(spec.when).filter(([, value]) => typeof value === "boolean")), run }));
  try {
    expect(metadata.map(s => s.id)).toEqual(["browser.insertCitation", "browser.clip"]);
    expect(await registry.execute("browser.insertCitation", { browserPage: true })).toBe(false);
    expect(await registry.execute("browser.insertCitation", { browserPage: true, editor: true })).toBe(true);
    expect(await registry.execute("browser.clip", { browserPage: false })).toBe(false);
    expect(await registry.execute("browser.clip", { browserPage: true })).toBe(true); expect(run).toHaveBeenCalledTimes(2);
  } finally { off.forEach(dispose => dispose()); }
});
