import { describe, expect, it, vi } from "vitest";
import { UiActions, type UiWindowHost } from "./actions-ui";
import { uiVerbStubs } from "./actions-ui-stubs";
import type { UiWindow } from "../shared/actions-ui";

// Item 12: dialogs and other apps the shell's controls open, as ui.* actions. Each reaches the
// window host method that main's legacy IPC (or tab verb) also calls, with exactly the explicit
// arguments, and answers the legacy result inside an object.
function fixture() {
  const events: unknown[][] = [];
  const snapshot: UiWindow = { windowId: 3, workspaceId: "w", focused: true, groups: [{ groupId: "g", tabIds: [], activeTabId: null }], tabs: [], activeTabId: null, activeViewId: null };
  const record = (name: string, reply?: unknown) => vi.fn((...args: unknown[]) => { events.push([name, ...args]); return reply; }) as unknown as (...args: never[]) => never;
  const plugin = { file: "/k.xpi", install: { state: "installed" } };
  const menu = { apps: [{ id: "default", title: "Default app" }], preferred: "default" };
  const host: UiWindowHost = {
    ...uiVerbStubs(),
    snapshot: () => snapshot, open: vi.fn(), activate: vi.fn(), close: vi.fn(), move: vi.fn(), split: vi.fn(), splitRight: vi.fn(), reorder: vi.fn(), pin: vi.fn(), groupFocus: vi.fn(), groupResize: vi.fn(), groupEqualize: vi.fn(), history: vi.fn(), focus: vi.fn(), revealPdf: vi.fn(),
    openContent: vi.fn(), openSource: vi.fn(), setTitle: vi.fn(), sidebarWidth: vi.fn(), inspectorWidth: vi.fn(), overlay: vi.fn(), focusWindow: vi.fn(),
    addFiles: record("addFiles", Promise.resolve([{ id: "s1" }])), importPaths: record("importPaths", Promise.resolve([{ id: "s2" }])),
    choosePath: record("choosePath", Promise.resolve("/a.bib")), choosePaths: record("choosePaths", Promise.resolve(["/a.pdf", "/b"])),
    zoteroPlugin: vi.fn(async (op?: string) => { events.push(["zoteroPlugin", op]); return op === "wake" ? null : plugin; }) as never,
    fileOpenIn: vi.fn(async (path: string, application?: string) => { events.push(["fileOpenIn", path, application]); return application === undefined ? menu : undefined; }) as never,
    openPath: record("openPath", Promise.resolve()), revealPath: record("revealPath"),
    linkFolder: vi.fn(async (workspaceId: string) => { events.push(["linkFolder", workspaceId]); return workspaceId === "w" ? { id: "f", name: "Data" } : null; }) as never,
    openUrl: record("openUrl", Promise.resolve()),
  };
  return { events, snapshot, plugin, menu, actions: new UiActions({ windows: () => [host], renderer: vi.fn() }) };
}
const failure = (promise: Promise<unknown>) => promise.then(() => { throw Error("Expected a failure"); }, error => (error as { failure: unknown }).failure);

describe("dialog and other-app UI actions", () => {
  it("reach each shared implementation with explicit arguments and answer the legacy results", async () => {
    const { actions, events, snapshot, plugin, menu } = fixture();
    expect(await actions.run("ui.files.add", { windowId: 3, workspaceId: "w" })).toEqual({ sources: [{ id: "s1" }] });
    await actions.run("ui.files.add", { windowId: 3, workspaceId: "w", collectionId: "c" });
    expect(await actions.run("ui.paths.import", { windowId: 3, workspaceId: "w", paths: ["/a.pdf"] })).toEqual({ sources: [{ id: "s2" }] });
    await actions.run("ui.paths.import", { windowId: 3, workspaceId: "w", paths: [], collectionId: "c" });
    expect(await actions.run("ui.path.choose", { windowId: 3, mode: "save", title: "Export", defaultPath: "x.bib", extensions: ["bib"] })).toEqual({ path: "/a.bib" });
    await actions.run("ui.path.choose", { windowId: 3, mode: "open", filterName: "Models", extensions: ["onnx"], allowFolders: true });
    expect(await actions.run("ui.paths.choose", { windowId: 3, title: "Add to library", allowFolders: true })).toEqual({ paths: ["/a.pdf", "/b"] });
    expect(await actions.run("ui.zotero.plugin", { windowId: 3, op: "wake" })).toEqual({ plugin: null });
    expect(await actions.run("ui.zotero.plugin", { windowId: 3, op: "status" })).toEqual({ plugin });
    expect(await actions.run("ui.zotero.plugin", { windowId: 3 })).toEqual({ plugin });
    expect(await actions.run("ui.file.openIn", { windowId: 3, path: "/a.csv" })).toEqual({ menu });
    expect(await actions.run("ui.file.openIn", { windowId: 3, path: "/a.csv", application: "finder" })).toEqual({ menu: null });
    expect(await actions.run("ui.file.open", { windowId: 3, path: "/a.csv" })).toEqual(snapshot);
    expect(await actions.run("ui.file.reveal", { windowId: 3, path: "/a.csv" })).toEqual(snapshot);
    expect(await actions.run("ui.folder.link", { windowId: 3, workspaceId: "w" })).toEqual({ folder: { id: "f", name: "Data" } });
    expect(await actions.run("ui.folder.link", { windowId: 3, workspaceId: "cancelled" })).toEqual({ folder: null });
    expect(await actions.run("ui.url.open", { windowId: 3, url: "https://x.example", placement: { mode: "split", fromViewId: "v" } })).toEqual(snapshot);
    await actions.run("ui.url.open", { windowId: 3, url: "https://x.example/p", pdfFor: { workspaceId: "w", sourceId: "s", title: "T" } });
    await actions.run("ui.url.open", { windowId: 3, url: "https://x.example", external: true, background: false });
    expect(events).toEqual([
      ["addFiles", "w", undefined], ["addFiles", "w", "c"], ["importPaths", "w", ["/a.pdf"], undefined], ["importPaths", "w", [], "c"],
      ["choosePath", { mode: "save", title: "Export", defaultPath: "x.bib", extensions: ["bib"] }], ["choosePath", { mode: "open", filterName: "Models", extensions: ["onnx"], allowFolders: true }],
      ["choosePaths", { title: "Add to library", allowFolders: true }],
      ["zoteroPlugin", "wake"], ["zoteroPlugin", "status"], ["zoteroPlugin", undefined],
      ["fileOpenIn", "/a.csv", undefined], ["fileOpenIn", "/a.csv", "finder"], ["openPath", "/a.csv"], ["revealPath", "/a.csv"],
      ["linkFolder", "w"], ["linkFolder", "cancelled"],
      ["openUrl", { url: "https://x.example", placement: { mode: "split", fromViewId: "v" } }],
      ["openUrl", { url: "https://x.example/p", pdfFor: { workspaceId: "w", sourceId: "s", title: "T" } }],
      ["openUrl", { url: "https://x.example", external: true, background: false }],
    ]);
  });
  it("refuses malformed requests and other windows before any effect", async () => {
    const { actions, events } = fixture();
    for (const [name, params] of [
      ["ui.files.add", { windowId: 3 }],
      ["ui.files.add", { windowId: 3, workspaceId: "w", collectionId: "" }],
      ["ui.paths.import", { windowId: 3, workspaceId: "w", paths: "/a.pdf" }],
      ["ui.path.choose", { windowId: 3, mode: "pick" }],
      ["ui.path.choose", { windowId: 3, mode: "open", allowFolders: "yes" }],
      ["ui.paths.choose", { windowId: 3, multiple: true }],
      ["ui.zotero.plugin", { windowId: 3, op: "uninstall" }],
      ["ui.file.openIn", { windowId: 3, path: " " }],
      ["ui.file.open", { path: "/a" }],
      ["ui.file.reveal", { windowId: 3 }],
      ["ui.folder.link", { windowId: 3 }],
      ["ui.url.open", { windowId: 3, url: "https://x.example", placement: "split" }],
      ["ui.url.open", { windowId: 3, url: "https://x.example", pdfFor: { workspaceId: "w" } }],
    ] as const) expect(await failure(actions.run(name, params as unknown as Record<string, unknown>)), `${name} ${JSON.stringify(params)}`).toMatchObject({ code: "invalid_params" });
    expect(await failure(actions.run("ui.file.reveal", { windowId: 9, path: "/a" }))).toMatchObject({ code: "target_unavailable" });
    expect(events).toEqual([]);
  });
});
