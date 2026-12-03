// @vitest-environment jsdom
// Item 15: canvas surfaces (its page, Home, the sidebar, previews and Send to, through the
// org.key.canvas.items seam) on the typed catalogue (a search hit's source details moved to the
// app's SearchSourceMetadata.test.tsx). The same fake host answers
// both paths; with B1_LEGACY unset the migrated legacy commands are rejected, so a passing run
// cannot hide a legacy fallback. B1_LEGACY=1 runs the same interactions on the legacy path.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const toasts = vi.hoisted(() => [] as { message: string; undo?: () => void }[]);
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", async original => ({ ...(await original<typeof import("../../../apps/key-office/apps/key/src/renderer/item-actions")>()), toast: (message: string, undo?: () => void) => { toasts.push({ message, undo }); } }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children, GlobalDialog: ({ children }: { children: React.ReactNode }) => children }));
import CanvasPage from "../ui/CanvasPage";
import { sendToCanvas } from "../ui/canvases";
// Every plugin's contributions and seams (the canvas's, the library's and the notes'), as the shell loads them.
import "../../../apps/key-office/apps/key/src/renderer/plugin-index";
// The shell's search palette (`org.key.shell.palette`), provided as the shell starts.
import "../../../apps/key-office/apps/key/src/renderer/Palette";
import HomeView from "../../org.key.library/ui/HomeView";
import WorkspaceSection, { type WorkspaceEntry } from "../../org.key.library/ui/WorkspaceSection";
import { describeItem, forgetItems, setShellContext } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { commandRegistry } from "../../../apps/key-office/apps/key/src/renderer/commands/registry";
import { activeSurface } from "../../../apps/key-office/apps/key/src/renderer/commands/surface-commands";
import { specimenInfo, specimenSettings } from "../../../apps/key-office/apps/key/src/renderer/action-specimen-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { TEST_WINDOW_ID, viaTabAction } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const strict = !process.env.B1_LEGACY;
const blank = { version: 1, nodes: [], edges: [] };
// Fixture adapter only: production routes and the blank document come from the Rust catalogue.
const routes: Record<string, string> = {
  "library.canvas.list": "store_canvases", "library.canvas.get": "store_canvas", "library.canvas.save": "store_canvas_save", "library.canvas.delete": "store_canvas_delete",
  "library.source.details": "library_metadata_details", "library.document.list": "semantic_library_page",
  "note.save": "store_note_save", "note.list": "store_notes", "note.get": "store_note", "note.delete": "store_note_delete",
  "annotation.highlight.list": "library_annotations", "library.record.get": "workspace_record", "library.source.get": "store_source", "library.source.list": "store_sources",
  "link.get": "store_links", "link.targets": "store_link_targets", "workspace.uiState.get": "store_ui_get", "workspace.uiState.set": "store_ui_set",
  "search.index.status": "store_status", "library.status.get": "store_status", "history.undo": "store_undo",
  "library.folder.list": "store_linked_folders",
  // The canvas palette's search may still run after a test ends; it finds nothing.
  "library.find": "store_find",
};
const migrated = new Set(["store_canvases", "store_canvas", "store_canvas_save", "store_canvas_delete", "library_metadata_details", "semantic_library_page", "store_note_save", "store_notes", "store_note", "library_annotations", "workspace_record", "store_source"]);
const ws = "canvas-workspace";
let root: Root, container: HTMLDivElement;
type Call = { command: string; args: Record<string, unknown>; workspace?: string };
function host(replies: Record<string, unknown | ((args: Record<string, unknown>) => unknown)> = {}) {
  const calls: Call[] = [];
  const answer = async <T,>(command: string, args: Record<string, unknown> = {}, workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace });
    const reply = command in replies ? replies[command] : command === "store_links" ? { outgoing: [], backlinks: [] } : command === "store_find" ? { titles: [], text: [], meaning: [], pending: false, semantic: false, counts: {}, all: 0 } : command === "store_link_targets" || command === "store_linked_folders" || command === "store_notes" || command === "library_annotations" ? [] : null;
    return structuredClone(typeof reply === "function" ? await (reply as (args: Record<string, unknown>) => unknown)(args) : reply) as T;
  };
  const invoke: Invoke = (command, args, workspace) => {
    if (strict && migrated.has(command)) throw Error(`Legacy surface call ${command}`);
    return answer(command, args, workspace);
  };
  const action = vi.fn(<T,>(name: string, params: Record<string, unknown>) => {
    if (name.startsWith("ui.")) return viaTabAction<T>(tabAction, name, params);
    const { workspaceId, ...args } = params;
    if (name === "library.canvas.create") return answer<T>("store_canvas_save", { id: null, title: args.title ?? "", doc: blank }, workspaceId as string);
    // The note save action leaves absent ids out, exactly as the Rust preparation does.
    if (name === "note.save") return answer<T>("store_note_save", Object.fromEntries(Object.entries(args).filter(([, v]) => v !== null)), workspaceId as string);
    if (!routes[name]) throw Error(`Unexpected action ${name}`);
    return answer<T>(routes[name], args, workspaceId as string);
  });
  const tabAction = vi.fn().mockResolvedValue(undefined);
  (window as unknown as { key: unknown }).key = { invoke, action, tabAction, actionWindowId: () => TEST_WINDOW_ID, on: () => () => {}, viewCommands: async () => [], appSettings: async () => ({ settings: specimenSettings, info: specimenInfo }) };
  return { invoke, calls, action, tabAction, of: (command: string) => calls.filter(call => call.command === command).map(({ args, workspace }) => ({ args, workspace })) };
}
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
const wait = (ms: number) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
const button = (text: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.includes(text) || b.getAttribute("aria-label") === text) as HTMLButtonElement;
const key = (target: Element, init: KeyboardEventInit) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init })); });
const type = (input: HTMLInputElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
beforeEach(() => {
  toasts.length = 0; localStorage.clear(); forgetItems();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0));
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  HTMLElement.prototype.scrollIntoView = () => {};
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); setShellContext({ invoke: undefined, workspaceId: undefined }); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const sourceRef = { kind: "source", id: "s1" };
const doc = (nodes: unknown[]) => ({ version: 1, nodes, edges: [] });
const card = (id: string, ref: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ id, type: "item", ref, x: 0, y: 0, w: 240, h: 120, title: id, ...extra });

it("Home's New canvas creates the blank canvas in its explicit workspace and opens it", async () => {
  const fixture = host({ store_sources: { items: [], total: 0, nextOffset: null }, store_canvas_save: { id: "c-new", title: "", doc: blank, createdAt: 1, updatedAt: 1 } });
  const openContent = vi.fn();
  await act(async () => root.render(<HomeView workspaces={[{ id: ws, name: "Research" } as never]} active invoke={fixture.invoke} openContent={openContent} openSource={() => {}} importSources={() => {}} />));
  await flush();
  await act(async () => button("New canvas").click()); await flush();
  expect(fixture.of("store_canvas_save")).toEqual([{ args: { id: null, title: "", doc: blank }, workspace: ws }]);
  expect(openContent).toHaveBeenCalledWith({ section: "canvas", workspaceId: ws, canvasId: "c-new", title: "" });
});

it("the canvas page loads, saves its document and title, and deletes through its explicit id", async () => {
  const stored = doc([card("n1", { kind: "note", id: "note-1" }), card("r1", { kind: "record", id: "rec-1" })]);
  const fixture = host({
    store_canvas: { id: "c1", title: "Plan", doc: stored, createdAt: 1, updatedAt: 1 }, store_canvas_save: (args: Record<string, unknown>) => ({ id: "c1", title: args.title ?? "Plan", doc: args.doc ?? stored, createdAt: 1, updatedAt: 2 }),
    store_note: { id: "note-1", sourceId: null, title: "Idea", body: "Body", createdAt: 1, updatedAt: 1 }, workspace_record: { kind: "page", body: "Page body" }, store_canvas_delete: null,
  });
  await act(async () => root.render(<CanvasPage invoke={fixture.invoke} workspaceId={ws} canvasId="c1" viewId="view-1" />));
  await flush();
  expect(fixture.of("store_canvas")).toEqual([{ args: { id: "c1" }, workspace: ws }]);
  expect(fixture.of("store_note")).toEqual([{ args: { id: "note-1" }, workspace: ws }]);
  expect(fixture.of("workspace_record")).toEqual([{ args: { id: "rec-1" }, workspace: ws }]);
  const title = container.querySelector('input[aria-label="Canvas title"]') as HTMLInputElement;
  expect(title.value).toBe("Plan");
  await type(title, "Plan B"); await wait(350); await flush();
  expect(fixture.of("store_canvas_save")).toEqual([{ args: { id: "c1", title: "Plan B" }, workspace: ws }]);
  expect(fixture.tabAction).toHaveBeenCalledWith("content-title", { viewId: "view-1", title: "Plan B" });
  // ⌘A then ⌫ removes every card; the document saves once after the pause.
  const surface = container.querySelector("[tabindex='0']") as HTMLElement;
  await key(surface, { key: "a", metaKey: true }); await key(surface, { key: "Backspace" }); await wait(450); await flush();
  expect(fixture.of("store_canvas_save").slice(1)).toEqual([{ args: { id: "c1", doc: { ...stored, nodes: [] } }, workspace: ws }]);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await act(async () => button("Delete canvas").click()); await flush();
  expect(fixture.of("store_canvas_delete")).toEqual([{ args: { id: "c1" }, workspace: ws }]);
  expect(container.textContent).toContain("This canvas was deleted.");
});

it("says it is deleting the canvas at once, and why not when the host refuses", async () => {
  let refuse!: (error: Error) => void;
  const fixture = host({ store_canvas: { id: "c1", title: "Plan", doc: blank, createdAt: 1, updatedAt: 1 }, store_canvas_delete: () => new Promise((_resolve, reject) => (refuse = reject)) });
  await act(async () => root.render(<CanvasPage invoke={fixture.invoke} workspaceId={ws} canvasId="c1" viewId="view-1" />));
  await flush();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await act(async () => button("Delete canvas").click()); await flush();
  // The host has not answered: the page already says so, and a second click does nothing.
  expect(container.textContent).toContain("Deleting…");
  expect(button("Delete canvas").disabled).toBe(true);
  await act(async () => refuse(new Error("Disk full"))); await flush();
  expect(container.textContent).toContain("Not deleted: Disk full");
  expect(button("Delete canvas").disabled).toBe(false);
});

it("canvas source cards read the source, then unfold its notes and highlights", async () => {
  const fixture = host({
    store_canvas: { id: "c2", title: "", doc: doc([card("s", sourceRef, { face: "notes" })]), createdAt: 1, updatedAt: 1 },
    store_source: { id: "s1", kind: "reference", title: "A source", creators: [], tags: [] },
    store_notes: [{ id: "note-2", sourceId: "s1", title: "Note", body: "Text", createdAt: 1, updatedAt: 1 }], library_annotations: [],
    store_canvas_save: (args: Record<string, unknown>) => ({ id: "c2", title: "", doc: args.doc, createdAt: 1, updatedAt: 2 }),
  });
  await act(async () => root.render(<CanvasPage invoke={fixture.invoke} workspaceId={ws} canvasId="c2" viewId="view-2" />));
  await flush();
  expect(fixture.of("store_source")).toEqual([{ args: { id: "s1" }, workspace: ws }]);
  // The notes face reads the source's notes and highlights.
  expect(fixture.of("store_notes")).toEqual([{ args: { sourceId: "s1" }, workspace: ws }]);
  expect(fixture.of("library_annotations")).toEqual([{ args: { hash: "s1" }, workspace: ws }]);
  const surface = container.querySelector("[tabindex='0']") as HTMLElement;
  await key(surface, { key: "a", metaKey: true }); await key(surface, { key: "u" }); await flush();
  expect(fixture.of("store_notes").slice(1)).toEqual([{ args: { sourceId: "s1" }, workspace: ws }]);
  expect(fixture.of("library_annotations").slice(1)).toEqual([{ args: { hash: "s1" }, workspace: ws }]);
});

it("New note here writes a blank note and places it as a card", async () => {
  const fixture = host({
    store_canvas: { id: "c3", title: "", doc: doc([]), createdAt: 1, updatedAt: 1 },
    store_note_save: { id: "note-new", sourceId: null, title: "", body: "", createdAt: 1, updatedAt: 1 },
    store_canvas_save: (args: Record<string, unknown>) => ({ id: "c3", title: "", doc: args.doc, createdAt: 1, updatedAt: 2 }),
  });
  await act(async () => root.render(<CanvasPage invoke={fixture.invoke} workspaceId={ws} canvasId="c3" viewId="view-3" />));
  await flush();
  const surface = container.querySelector("[tabindex='0']") as HTMLElement;
  await key(surface, { key: "/" }); await flush();
  const entry = [...container.querySelectorAll("[role='option'], button, li")].find(el => el.textContent?.trim() === "New note here") as HTMLElement;
  await act(async () => entry.click()); await flush(); await wait(450); await flush();
  expect(fixture.of("store_note_save")[0]).toEqual({ args: strict ? { title: "", body: "" } : { id: null, sourceId: null, title: "", body: "" }, workspace: ws });
  const saved = fixture.of("store_canvas_save").at(-1)!.args as { id: string; doc: { nodes: { ref?: unknown }[] } };
  expect(saved.id).toBe("c3");
  expect(saved.doc.nodes.map(node => node.ref)).toEqual([{ kind: "note", id: "note-new" }]);
});

it("the sidebar renames, duplicates and deletes canvases with an undo that saves them back", async () => {
  const stored = doc([card("n1", sourceRef)]);
  const fixture = host({
    store_ui_get: null, store_ui_set: true, store_linked_folders: [],
    store_canvas: { id: "c1", title: "Plan", doc: stored, createdAt: 1, updatedAt: 1 }, store_canvas_delete: null,
    store_canvas_save: (args: Record<string, unknown>) => ({ id: args.id ?? "c-copy", title: args.title ?? "Plan", doc: args.doc ?? stored, createdAt: 1, updatedAt: 2 }),
  });
  const entries: WorkspaceEntry[] = [{ key: "canvas:c1", kind: "canvas", id: "c1", title: "Plan", icon: "canvas", type: "canvas" }];
  await act(async () => root.render(<WorkspaceSection invoke={fixture.invoke} workspaceId={ws} name="Research" entries={entries} onOpen={() => {}} itemDrop={() => ({})} createMenu={null} onNewNote={async () => undefined} />));
  await flush();
  const row = () => container.querySelector('[data-tree-key="canvas:c1"]') as HTMLElement;
  await key(row(), { key: "Enter" }); await flush();
  const input = container.querySelector("input") as HTMLInputElement;
  await type(input, "Plan B"); await key(input, { key: "Enter" }); await flush();
  expect(fixture.of("store_canvas_save")).toEqual([{ args: { id: "c1", title: "Plan B" }, workspace: ws }]);
  await key(row(), { key: "d", metaKey: true }); await flush();
  expect(fixture.of("store_canvas").at(-1)).toEqual({ args: { id: "c1" }, workspace: ws });
  expect(fixture.of("store_canvas_save").at(-1)).toEqual({ args: { id: null, title: "Plan copy", doc: stored }, workspace: ws });
  await key(row(), { key: "Backspace", metaKey: true }); await flush();
  expect(fixture.of("store_canvas_delete")).toEqual([{ args: { id: "c1" }, workspace: ws }]);
  expect(toasts.at(-1)?.message).toBe("Deleted “Plan”");
  await act(async () => { await toasts.at(-1)!.undo!(); }); await flush();
  expect(fixture.of("store_canvas_save").at(-1)).toEqual({ args: { id: "c1", title: "Plan", doc: stored }, workspace: ws });
});

it("item previews and Send to canvas read and save the explicit canvas, with an undo", async () => {
  let current: unknown = doc([card("n1", sourceRef)]);
  const fixture = host({
    store_canvas: (args: Record<string, unknown>) => args.id === "gone" ? null : { id: "c1", title: "", doc: current, createdAt: 1, updatedAt: 1 },
    store_canvas_save: (args: Record<string, unknown>) => { current = args.doc; return { id: "c1", title: "", doc: current, createdAt: 1, updatedAt: 2 }; },
  });
  expect(await describeItem(fixture.invoke, ws, { kind: "canvas", id: "c1" })).toMatchObject({ title: "Untitled canvas", kindLabel: "Canvas", subtitle: "1 cards · 1 objects", exists: true });
  expect(await describeItem(fixture.invoke, ws, { kind: "canvas", id: "gone" })).toMatchObject({ exists: false });
  const undo = await sendToCanvas(ws, "c1", [{ kind: "note", id: "note-1", title: "Idea" }]);
  expect((current as { nodes: { ref: unknown }[] }).nodes.map(node => node.ref)).toEqual([sourceRef, { kind: "note", id: "note-1" }]);
  undo(); await flush();
  expect((current as { nodes: { ref: unknown }[] }).nodes.map(node => node.ref)).toEqual([sourceRef]);
  expect(fixture.calls.map(call => [call.command, call.workspace])).toEqual([
    ["store_canvas", ws], ["store_canvas", ws], ["store_canvas", ws], ["store_canvas_save", ws], ["store_canvas", ws], ["store_canvas_save", ws],
  ]);
  await expect(sendToCanvas(ws, "gone", [])).rejects.toThrow("This canvas no longer exists");
});

it("the focused canvas's keyboard actions are commands the palette and remapped keys run", async () => {
  const stored = doc([card("n1", { kind: "note", id: "note-1" }), card("s", sourceRef)]);
  const fixture = host({
    store_canvas: { id: "c4", title: "", doc: stored, createdAt: 1, updatedAt: 1 }, store_note: null, store_source: null,
    store_canvas_save: (args: Record<string, unknown>) => ({ id: "c4", title: "", doc: args.doc, createdAt: 1, updatedAt: 2 }),
  });
  await act(async () => root.render(<CanvasPage invoke={fixture.invoke} workspaceId={ws} canvasId="c4" viewId="view-4" />));
  await flush();
  const ids = commandRegistry.list().filter(spec => spec.id.startsWith("canvas.")).map(spec => [spec.id, spec.keys?.mac, spec.when]);
  expect(ids).toEqual([
    ["canvas.undo", ["Mod+z"], { surface: "canvas" }], ["canvas.redo", ["Mod+Shift+z"], { surface: "canvas" }], ["canvas.selectAll", ["Mod+a"], { surface: "canvas" }],
    ["canvas.group", ["Mod+g"], { surface: "canvas" }], ["canvas.ungroup", ["Mod+Shift+g"], { surface: "canvas" }], ["canvas.duplicate", ["Mod+d"], { surface: "canvas" }],
    ["canvas.zoomIn", ["Mod+=", "Mod+Plus"], { surface: "canvas" }], ["canvas.zoomOut", ["Mod+-"], { surface: "canvas" }], ["canvas.remove", ["Backspace", "Delete"], { surface: "canvas" }],
    ["canvas.copy", ["Mod+c"], { surface: "canvas" }], ["canvas.unfold", ["u"], { surface: "canvas" }], ["canvas.add", ["/"], { surface: "canvas" }],
  ]);
  const surface = container.querySelector("[tabindex='0']") as HTMLElement;
  await act(async () => { surface.focus(); surface.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
  expect(activeSurface()).toBe("canvas");
  const context = { surface: "canvas" };
  expect(commandRegistry.available("canvas.copy", context)).toBe(false);
  expect(commandRegistry.available("canvas.unfold", context)).toBe(false);
  await act(async () => { await commandRegistry.execute("canvas.selectAll", context); });
  expect(commandRegistry.available("canvas.copy", context)).toBe(true);
  await act(async () => { await commandRegistry.execute("canvas.remove", context); }); await wait(450); await flush();
  expect(fixture.of("store_canvas_save")).toEqual([{ args: { id: "c4", doc: { ...stored, nodes: [] } }, workspace: ws }]);
  await act(async () => { await commandRegistry.execute("canvas.undo", context); }); await wait(450); await flush();
  expect(fixture.of("store_canvas_save").at(-1)).toEqual({ args: { id: "c4", doc: stored }, workspace: ws });
  await act(async () => root.unmount()); root = createRoot(container);
  expect(commandRegistry.list().filter(spec => spec.id.startsWith("canvas."))).toEqual([]);
});
