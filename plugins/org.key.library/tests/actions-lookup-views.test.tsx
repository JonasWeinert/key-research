// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import SourcePage from "../ui/SourcePage";
import { loadNoteEditor } from "../../org.key.notes/ui/note-editor";
import { createActionSpecimenHost, specimenSources, specimenWorkspace } from "../../../apps/key-office/apps/key/src/renderer/action-specimen-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";

// org.key.metadata's lookups, as its package provides them (plugins/org.key.metadata/ui/index.tsx).
provideSeam("org.key.metadata", "org.key.metadata.lookups", { action: (name: string, params: Record<string, unknown>) => bridge().action(name, params) });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root;
const sourceId = specimenSources[0].id;
beforeAll(async () => {
  await loadNoteEditor();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
  HTMLElement.prototype.scrollIntoView = () => {};
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] })); container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });
function host() {
  const fixture = createActionSpecimenHost(), calls: { command: string; args?: Record<string, unknown>; workspace?: string }[] = [];
  const replies: Record<string, unknown | (() => unknown)> = {
    store_source: { ...specimenSources[0], citedByCount: 42 },
    store_refresh: { ...specimenSources[0], citedByCount: 42, refreshing: false },
    store_source_graph: { people: [], topics: [{ id: "t", name: "Memory systems", level: "topic", primary: true, path: [] }], keywords: [], grants: [], references: [], citedBy: [] }, store_enrich: 1,
    store_cite_render: { citations: [], bibliography: { entries: [] } }, store_cite_styles: [],
  };
  const dispatch: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace });
    if (command in replies) { const reply = replies[command]; return (typeof reply === "function" ? await reply() : structuredClone(reply)) as T; }
    return fixture.invoke<T>(command, args, workspace);
  };
  const invoke: Invoke = <T,>(command: string, args?: Record<string, unknown>, workspace?: string): Promise<T> => {
    if (["store_source_graph", "store_refresh", "store_enrich"].includes(command)) throw Error(`Legacy lookup control ${command}`);
    return dispatch<T>(command, args, workspace);
  };
  fixture.key.invoke = dispatch;
  const baseAction = fixture.key.action;
  fixture.key.action = <T,>(name: string, params: Record<string, unknown>): Promise<T> => {
    const routes: Record<string, string> = { "library.source.graph": "store_source_graph", "metadata.metrics.get": "store_refresh", "metadata.enrich": "store_enrich" };
    if (!routes[name]) return baseAction<T>(name, params);
    expect(params.workspaceId).toBe(specimenWorkspace); const { workspaceId, ...args } = params;
    return dispatch<T>(routes[name], name === "metadata.metrics.get" ? { ...args, kind: "source" } : args, workspaceId as string);
  };
  (window as unknown as { key: unknown }).key = fixture.key;
  return { ...fixture, invoke, replies, lookupCalls: calls };
}
async function render(fixture: ReturnType<typeof host>) { await act(async () => root.render(<SourcePage invoke={fixture.invoke} workspaceId={specimenWorkspace} sourceId={sourceId} />)); await advance(200); }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
async function click(label: string) { const found = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label); expect(found, label).toBeDefined(); await act(async () => found!.click()); }

it("loads the cached metrics and graph, then looks up the explicit source and reloads it", async () => {
  const fixture = host(); await render(fixture);
  expect(fixture.lookupCalls.find(c => c.command === "store_refresh")).toEqual({ command: "store_refresh", args: { kind: "source", id: sourceId }, workspace: specimenWorkspace });
  expect(fixture.lookupCalls.find(c => c.command === "store_source_graph")?.args).toEqual({ id: sourceId });
  await act(async () => container.querySelector<HTMLButtonElement>(".kx-page-details-toggle")!.click());
  expect(container.textContent).toContain("42 works"); expect(container.textContent).toContain("Memory systems");
  fixture.replies.store_enrich = () => { fixture.replies.store_source = { ...specimenSources[0], title: "Looked up title" }; return 1; };
  await click("Look up in OpenAlex"); expect(fixture.lookupCalls.find(c => c.command === "store_enrich")).toEqual({ command: "store_enrich", args: { ids: [sourceId] }, workspace: specimenWorkspace });
  expect(container.textContent).toContain("Looked up title"); expect(fixture.unexpected).toEqual([]);
});
it("retains the delayed read after a refresh is queued in the background", async () => {
  const fixture = host(); fixture.replies.store_refresh = { ...specimenSources[0], refreshing: true }; await render(fixture);
  const before = fixture.lookupCalls.filter(c => c.command === "store_source").length;
  fixture.replies.store_source = { ...specimenSources[0], title: "Background metrics arrived" }; await advance(2300);
  expect(fixture.lookupCalls.filter(c => c.command === "store_source")).toHaveLength(before + 1); expect(container.textContent).toContain("Background metrics arrived");
});
it("shows lookup execution errors and keeps cached source data when graph/refresh reads fail", async () => {
  const fixture = host(); fixture.replies.store_source_graph = () => { throw Error("Graph unavailable"); }; fixture.replies.store_refresh = () => { throw Error("Refresh unavailable"); };
  await render(fixture); expect(container.textContent).toContain(specimenSources[0].title);
  fixture.replies.store_enrich = () => { throw Error("Lookup refused"); }; await click("Look up in OpenAlex"); expect(container.querySelector(".kx-inline-error")?.textContent).toContain("Lookup refused");
  expect(fixture.lookupCalls.filter(c => ["store_refresh", "store_enrich", "store_source_graph"].includes(c.command)).every(c => c.workspace === specimenWorkspace)).toBe(true);
});
