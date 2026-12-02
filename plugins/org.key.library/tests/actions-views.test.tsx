// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ReferenceLibrary from "../ui/ReferenceLibrary";
import NotePage from "../../org.key.notes/ui/NotePage";
import CollectionTree from "../ui/CollectionTree";
import { loadNoteEditor } from "../../org.key.notes/ui/note-editor";
import { createActionSpecimenHost, specimenNote, specimenSources, specimenWorkspace } from "../../../apps/key-office/apps/key/src/renderer/action-specimen-model";
import { setShellContext } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { useRendererActions } from "../../../apps/key-office/apps/key/src/renderer/actions-react";
import { RendererActionRouter } from "../../../apps/key-office/apps/key/src/main/actions-routing";
import { UiActions, type UiWindowHost } from "../../../apps/key-office/apps/key/src/main/actions-ui";
import { ActionCatalogueService } from "../../../apps/key-office/apps/key/src/main/actions";
import type { RendererActionRequest } from "../../../apps/key-office/apps/key/src/shared/actions-ui";
import { selectedItems, selectItems } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { uiVerbStubs } from "../../../apps/key-office/apps/key/src/main/actions-ui-stubs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, container: HTMLDivElement;
let disposers: (() => void)[] = [];
beforeAll(async () => {
  await loadNoteEditor();
  vi.stubGlobal("ResizeObserver", class { constructor(private callback: ResizeObserverCallback) {} observe(target: HTMLElement) { this.callback([{ target, contentRect: target.getBoundingClientRect(), borderBoxSize: [{ inlineSize: 1000, blockSize: 700 }] } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver); } disconnect() {} unobserve() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  HTMLElement.prototype.scrollIntoView = () => {};
  for (const [property, value] of Object.entries({ clientWidth: 1000, clientHeight: 700, offsetWidth: 1000, offsetHeight: 700 })) Object.defineProperty(HTMLElement.prototype, property, { configurable: true, get: () => value });
  HTMLElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 700);
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 10, 20);
});
beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear();
  container = document.createElement("div"); container.dataset.contentView = "library-view"; document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); selectItems([]); container.remove(); disposers.forEach(dispose => dispose()); disposers = []; vi.useRealTimers(); });
function ActionShell({ children }: { children: React.ReactNode }) { useRendererActions(); return <>{children}</>; }
function wireHost() {
  let listener: ((request: RendererActionRequest) => void) | undefined;
  const router = new RendererActionRouter(id => id === 7 ? { windowId: 7, alive: () => true, send: request => listener?.(request), onClosed: () => () => {} } : undefined);
  const host: UiWindowHost = {
    ...uiVerbStubs(), snapshot: () => ({ windowId: 7, workspaceId: specimenWorkspace, focused: true, groups: [{ groupId: "g", tabIds: ["tab"], activeTabId: "tab" }], tabs: [{ tabId: "tab", groupId: "g", title: "Library", views: [{ viewId: "library-view", kind: "library", title: "Library", workspaceId: specimenWorkspace }, { viewId: "note-view", kind: "note", title: "Note", workspaceId: specimenWorkspace }] }], activeTabId: "tab", activeViewId: "library-view" }),
    open: vi.fn(), activate: vi.fn(), close: vi.fn(), move: vi.fn(), split: vi.fn(), splitRight: vi.fn(), reorder: vi.fn(), pin: vi.fn(), groupFocus: vi.fn(), groupResize: vi.fn(), groupEqualize: vi.fn(), history: vi.fn(), focus: vi.fn(), revealPdf: vi.fn(), openContent: vi.fn(), openSource: vi.fn(), setTitle: vi.fn(), sidebarWidth: vi.fn(), inspectorWidth: vi.fn(), overlay: vi.fn(), focusWindow: vi.fn(),
  };
  const service = new ActionCatalogueService({ desktop: vi.fn(), office: { list: vi.fn(), run: vi.fn() }, ui: new UiActions({ windows: () => [host], renderer: (action, params) => router.run(action, params) }) });
  Object.assign((window as unknown as { key: object }).key, {
    onActionRequest: (callback: (request: RendererActionRequest) => void) => { listener = callback; return () => { listener = undefined; }; },
    actionResult: (requestId: string, reply: unknown) => { router.receive(7, requestId, reply); },
  });
  disposers.push(() => router.dispose());
  return service;
}
function host() {
  const fixture = createActionSpecimenHost();
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
    if (command === "store_cite_render") return { bibliography: { entries: [] }, citations: [] } as T;
    if (command === "store_selection_overview") return null as T;
    if (command === "store_cite_styles") return [] as T;
    if (command === "store_note") return { ...specimenNote, sourceId: null, body: "# Methods\n\nCompare the methods before drawing a conclusion.\n\nA second paragraph." } as T;
    return fixture.invoke<T>(command, args, workspaceId);
  };
  fixture.key.invoke = invoke;
  (window as unknown as { key: unknown }).key = fixture.key;
  setShellContext({ invoke, workspaceId: specimenWorkspace });
  localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] }));
  return { ...fixture, invoke };
}
async function library(connected = false) {
  const fixture = host(), onOpen = vi.fn();
  const api = connected ? wireHost() : undefined;
  await act(async () => root.render(<ActionShell><ReferenceLibrary invoke={fixture.invoke} workspaceId={specimenWorkspace} workspaceName="Research" active refreshKey={0} viewId="library-view" onOpen={onOpen} onOpenHit={() => {}} onOpenNote={() => {}} /></ActionShell>));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  return { fixture, onOpen, api };
}
const rows = () => [...container.querySelectorAll<HTMLElement>(".kx-row")];
const selected = () => rows().filter(row => row.getAttribute("aria-selected") === "true").map(row => row.querySelector("strong")!.textContent);
describe("existing view behavior before UI action integration", () => {
  it("keeps click, modified selection, clear and source opening on the real library", async () => {
    const { fixture, onOpen } = await library(); expect(rows()).toHaveLength(3);
    await act(async () => { rows()[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
    expect(selected()).toEqual([specimenSources[0].title]);
    await act(async () => { rows()[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, metaKey: true })); });
    expect(selected()).toEqual(specimenSources.slice(0, 2).map(source => source.title));
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Clear selection"]')!.click(); });
    // Legacy Clear removes the explicit multi-selection but retains its focused row.
    expect(selected()).toEqual([specimenSources[1].title]);
    await act(async () => { rows()[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: specimenSources[1].id }));
    expect(fixture.unexpected).toEqual([]);
  });
  it("loads the real note editor without writing during selection/reveal preparation", async () => {
    const fixture = host();
    await act(async () => root.render(<NotePage invoke={fixture.invoke} workspaceId={specimenWorkspace} noteId={specimenNote.id} viewId="note-view" />));
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(container.querySelector(".ProseMirror")?.textContent).toContain("Compare the methods");
    expect(fixture.calls.some(call => call.command === "store_note_save")).toBe(false);
    expect(fixture.unexpected).toEqual([]);
  });
});
describe("catalogue to real renderer view integration", () => {
  it("selects exact library ids, rejects unknown ids atomically, clears and reads actual context", async () => {
    const { fixture, api } = await library(true);
    const ids = specimenSources.slice(0, 2).map(source => source.id);
    await act(async () => {
      expect(await api!.run("ui.selection.set", { windowId: 7, viewId: "library-view", ids })).toEqual({ kind: "source", ids });
      // Context is read before act can flush React: a success must already be committed.
      const context = await api!.run<{ renderer: { views: { selection: { ids: string[] } }[] } }>("ui.context", { windowId: 7 });
      expect(context.renderer.views[0].selection.ids).toEqual(ids);
    });
    expect(selected()).toEqual(specimenSources.slice(0, 2).map(source => source.title));
    const context = await api!.run<{ renderer: { views: { selection: { ids: string[] } }[] } }>("ui.context", { windowId: 7 });
    expect(context.renderer.views[0].selection.ids).toEqual(ids);
    await expect(api!.run("ui.selection.set", { windowId: 7, viewId: "library-view", ids: [ids[0], "not-loaded"] })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
    expect(selected()).toEqual(specimenSources.slice(0, 2).map(source => source.title));
    await act(async () => { await api!.run("ui.selection.set", { windowId: 7, viewId: "library-view", ids: [] }); });
    expect(selected()).toEqual([]);
    expect(selectedItems()).toEqual([]);
    expect(fixture.calls.some(call => ["store_update", "store_trash", "store_note_save"].includes(call.command))).toBe(false);
    expect(fixture.unexpected).toEqual([]);
  });
  it("refuses hidden/stale views rather than applying a selection in the focused view", async () => {
    const { api } = await library(true);
    container.hidden = true;
    await expect(api!.run("ui.selection.set", { windowId: 7, viewId: "library-view", ids: [specimenSources[0].id] })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    container.hidden = false;
    await expect(api!.run("ui.selection.set", { windowId: 7, viewId: "missing", ids: [] })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    expect(selected()).toEqual([]);
  });
  it("reveals real note text/headings and reads its selection without saving or changing content", async () => {
    const fixture = host(), api = wireHost(); container.dataset.contentView = "note-view";
    await act(async () => root.render(<ActionShell><NotePage invoke={fixture.invoke} workspaceId={specimenWorkspace} noteId={specimenNote.id} viewId="note-view" /></ActionShell>));
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    const original = container.querySelector(".ProseMirror")!.textContent;
    await act(async () => { expect(await api.run("ui.reveal", { windowId: 7, viewId: "note-view", anchor: { kind: "text", text: "Compare the methods" } })).toEqual({ found: true }); });
    const context = await api.run<{ renderer: { focus: { viewId: string }; views: { selection: { range: { text: string; from: number; to: number } } }[] } }>("ui.context", { windowId: 7 });
    expect(context.renderer.focus.viewId).toBe("note-view");
    expect(context.renderer.views[0].selection.range).toMatchObject({ text: "Compare the methods" });
    expect(context.renderer.views[0].selection.range.to).toBeGreaterThan(context.renderer.views[0].selection.range.from);
    await act(async () => { expect(await api.run("ui.reveal", { windowId: 7, viewId: "note-view", anchor: { kind: "heading", anchor: "heading:methods" } })).toEqual({ found: true }); });
    expect(await api.run("ui.reveal", { windowId: 7, viewId: "note-view", anchor: { kind: "text", text: "no matching passage" } })).toEqual({ found: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(container.querySelector(".ProseMirror")!.textContent).toBe(original);
    expect(fixture.calls.some(call => call.command === "store_note_save")).toBe(false);
    expect(fixture.unexpected).toEqual([]);
  });
});

function inputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
describe("migrated catalogue controls on real views", () => {
  it("keeps first-page replacement hints outside list/facet schemas and manual star edits explicit", async () => {
    const { fixture } = await library();
    const query = fixture.actionCalls.find(call => call.name === "library.source.list")!;
    expect(query.params).toMatchObject({ workspaceId: specimenWorkspace, offset: 0, limit: 300, descending: true });
    expect(query.params).not.toHaveProperty("$supersede");
    expect(query.options?.supersede).toMatch(/^list:.*:list$/);
    expect(fixture.actionCalls.find(call => call.name === "library.source.facets")?.options?.supersede).toMatch(/^list:.*:facets$/);
    const original = fixture.invoke;
    fixture.key.invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
      if (command === "store_edit") return { affected: 1, entry: null } as T;
      if (command === "store_source") return { ...specimenSources[0], starred: false } as T;
      return original<T>(command, args, workspaceId);
    };
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Unstar"]')!.click());
    expect(fixture.actionCalls.filter(call => call.name === "library.source.update")).toMatchObject([{ name: "library.source.update", params: { workspaceId: specimenWorkspace, ids: [specimenSources[0].id], edit: { patch: { starred: false }, byHand: true } } }]);
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Star"]')).not.toBeNull();
    expect(fixture.unexpected).toEqual([]);
  });
  it("keeps note saves serialized with the newest title and unchanged body through the catalogue", async () => {
    const fixture = host(), first: { resolve?: (result: unknown) => void } = {};
    const writes: Record<string, unknown>[] = [];
    const original = fixture.invoke;
    fixture.key.invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
      if (command === "store_note_save") {
        writes.push(structuredClone(args!));
        if (writes.length === 1) return await new Promise<unknown>(resolve => { first.resolve = resolve; }) as T;
        return { ...specimenNote, ...args } as T;
      }
      return original<T>(command, args, workspaceId);
    };
    await act(async () => root.render(<NotePage invoke={fixture.key.invoke} workspaceId={specimenWorkspace} noteId={specimenNote.id} viewId="note-view" />));
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    const input = container.querySelector<HTMLInputElement>('[aria-label="Note title"]')!;
    await act(async () => { inputValue(input, "First edit"); await vi.advanceTimersByTimeAsync(350); });
    expect(writes).toHaveLength(1);
    await act(async () => { inputValue(input, "Newest edit"); await vi.advanceTimersByTimeAsync(350); });
    expect(writes).toHaveLength(1);
    await act(async () => { first.resolve!({ ...specimenNote, ...writes[0] }); });
    expect(writes.map(write => write.title)).toEqual(["First edit", "Newest edit"]);
    expect(writes[0].body).toBe(writes[1].body);
    expect(writes[0].body).toContain("Compare the methods");
    expect(fixture.actionCalls.filter(call => call.name === "note.save").every(call => call.params.workspaceId === specimenWorkspace)).toBe(true);
    expect(fixture.unexpected).toEqual([]);
  });
  it("keeps collection keyboard rename and delete cancellation on the explicit workspace", async () => {
    const fixture = host(), original = fixture.invoke;
    fixture.key.invoke = async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
      if (command === "store_collection_update") return true as T;
      if (command === "store_collection_delete") return null as T;
      return original<T>(command, args, workspaceId);
    };
    localStorage.setItem(`key.sidebar.library:${specimenWorkspace}`, "open");
    await act(async () => root.render(<CollectionTree invoke={fixture.key.invoke} workspaceId={specimenWorkspace} sourcesCurrent onShowSources={() => {}} onOpenLibrary={() => {}} budget={1000} />));
    const row = () => container.querySelector<HTMLButtonElement>(".kx-library-collections .kx-tree-label")!;
    await act(async () => row().dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true })));
    const input = container.querySelector<HTMLInputElement>('[aria-label="Rename Reading"]')!;
    await act(async () => inputValue(input, "Methods"));
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(fixture.actionCalls.find(call => call.name === "library.collection.update")?.params).toEqual({ workspaceId: specimenWorkspace, id: "reading", name: "Methods" });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(async () => row().dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", metaKey: true, bubbles: true })));
    expect(fixture.actionCalls.some(call => call.name === "library.collection.delete")).toBe(false);
    confirm.mockReturnValue(true);
    await act(async () => row().dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", metaKey: true, bubbles: true })));
    expect(fixture.actionCalls.find(call => call.name === "library.collection.delete")?.params).toEqual({ workspaceId: specimenWorkspace, id: "reading" });
    confirm.mockRestore();
    expect(fixture.unexpected).toEqual([]);
  });
});
