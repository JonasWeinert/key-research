// @vitest-environment jsdom
// Item 12: library/note surfaces that still called host commands which already have typed
// catalogue actions. The same fake host answers both paths; with B1_LEGACY unset, the migrated
// legacy commands are rejected, so a passing run cannot hide a legacy fallback.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const toasts = vi.hoisted(() => [] as { message: string; undo?: () => void }[]);
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", async original => ({ ...(await original<typeof import("../../../apps/key-office/apps/key/src/renderer/item-actions")>()), toast: (message: string, undo?: () => void) => { toasts.push({ message, undo }); } }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import HomeView from "../ui/HomeView";
import RelationMap from "../ui/RelationMap";
import WorkspaceSwitcher from "../../../apps/key-office/apps/key/src/renderer/WorkspaceSwitcher";
import EntityPage from "../ui/EntityPage";
import MergeReview from "../ui/MergeReview";
import HighlightsPage from "../ui/HighlightsPage";
import SettingsView from "../../../apps/key-office/apps/key/src/renderer/SettingsView";
import { describeItem, forgetItems, setShellContext } from "../../../apps/key-office/apps/key/src/renderer/item-actions";
import { itemMenuEntries, type MenuEntry } from "../../../apps/key-office/apps/key/src/renderer/item-ui";
import { specimenInfo, specimenSettings, specimenSources } from "../../../apps/key-office/apps/key/src/renderer/action-specimen-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const strict = !process.env.B1_LEGACY;
const routes: Record<string, string> = {
  "library.source.list": "store_sources", "note.save": "store_note_save", "note.delete": "store_note_delete",
  "library.source.trash": "store_trash", "search.index.control": "store_index_control", "search.index.status": "store_status", "library.status.get": "store_status",
  "library.record.get": "workspace_record", "library.property.list": "workspace_attributes", "library.source.get": "store_source", "note.get": "store_note", "link.get": "store_links",
  "library.person.get": "store_person", "library.venue.get": "store_venue", "library.topic.get": "store_topic", "library.tag.get": "store_tag",
  "library.person.merge.suggestions": "store_merge_suggestions", "library.person.merge": "store_merge_people", "library.person.merge.dismiss": "store_merge_dismiss",
  "library.relation.map": "store_relation_map", "annotation.highlight.list": "library_annotations",
  "annotation.query": "annotations_query",
};
const refreshAction: Record<string, string> = { "metadata.person.refresh": "person", "metadata.venue.refresh": "venue" };
const migrated = new Set(["store_sources", "store_note_save", "store_note_delete", "store_trash", "store_index_control", "store_status", "workspace_record", "store_person", "store_venue", "store_topic", "store_tag", "store_refresh", "store_merge_suggestions", "store_merge_people", "store_merge_dismiss", "store_relation_map", "library_annotations"]);
const source = specimenSources[0], ws = "surface-workspace";
let root: Root, container: HTMLDivElement;
function host(replies: Record<string, unknown | ((args: Record<string, unknown>) => unknown)> = {}) {
  const calls: { command: string; args: Record<string, unknown>; workspace?: string }[] = [];
  const answer = async <T,>(command: string, args: Record<string, unknown> = {}, workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace });
    const reply = command in replies ? replies[command] : command === "store_links" ? { outgoing: [], backlinks: [] } : null;
    return structuredClone(typeof reply === "function" ? await (reply as (args: Record<string, unknown>) => unknown)(args) : reply) as T;
  };
  const invoke: Invoke = (command, args, workspace) => {
    if (strict && migrated.has(command)) throw Error(`Legacy surface call ${command}`);
    return answer(command, args, workspace);
  };
  const action = vi.fn(<T,>(name: string, params: Record<string, unknown>) => {
    const { workspaceId, ...args } = params;
    if (refreshAction[name]) return answer<T>("store_refresh", { kind: refreshAction[name], ...args }, workspaceId as string);
    if (!routes[name]) throw Error(`Unexpected action ${name}`);
    return answer<T>(routes[name], args, workspaceId as string);
  });
  const tabAction = vi.fn().mockResolvedValue(undefined);
  (window as unknown as { key: unknown }).key = { invoke, action, tabAction, on: () => () => {}, viewCommands: async () => [], appSettings: async () => ({ settings: specimenSettings, info: specimenInfo }) };
  return { invoke, calls, action, tabAction, of: (command: string) => calls.filter(call => call.command === command) };
}
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const button = (text: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.includes(text)) as HTMLButtonElement;
beforeEach(() => {
  toasts.length = 0; localStorage.clear(); forgetItems();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  HTMLElement.prototype.scrollIntoView = () => {};
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); setShellContext({ invoke: undefined, workspaceId: undefined }); vi.unstubAllGlobals(); });

it("Home lists recent sources, creates a note and pauses indexing in its explicit workspace", async () => {
  const status = { model: { state: "ready", received: 0, total: 0 }, busy: true, vectors: 1, counts: { all: 2, trashed: 0, starred: 0, unfiled: 0, ready: 1, indexing: 1, attention: 0 }, activity: { batchDone: 2, batchTotal: 9, paused: false, reading: null, embedding: null } };
  const fixture = host({ store_sources: { items: [source], total: 1, nextOffset: null, counts: status.counts }, store_note_save: { id: "new-note", title: "" }, store_status: status, store_index_control: true });
  const action = vi.fn();
  await act(async () => root.render(<HomeView workspaces={[{ id: ws, name: "Research" } as never]} active invoke={fixture.invoke} openContent={action} openSource={() => {}} importSources={() => {}} />));
  await flush();
  expect(fixture.of("store_sources")[0]).toEqual({ command: "store_sources", args: { limit: 6, offset: 0, sort: "added", descending: true }, workspace: ws });
  expect(container.textContent).toContain(source.title);
  await act(async () => button("New note").click()); await flush();
  expect(fixture.of("store_note_save")).toEqual([{ command: "store_note_save", args: { id: null, sourceId: null, title: "", body: "" }, workspace: ws }]);
  expect(action).toHaveBeenCalledWith({ section: "note", workspaceId: ws, noteId: "new-note", title: "" });
  const pause = container.querySelector(".kx-activity-pause") as HTMLButtonElement;
  await act(async () => pause.click()); await flush();
  expect(fixture.of("store_index_control")).toEqual([{ command: "store_index_control", args: { action: "pause" }, workspace: ws }]);
});

it("entity pages list their sources and create a linked note", async () => {
  const fixture = host({ store_person: { person: { id: "p1", name: "Ada Lovelace", sourceCount: 1 }, coauthors: [], venues: [], topics: [], suggestions: [] }, store_sources: { items: [source], total: 1, nextOffset: null }, store_refresh: null, store_note_save: { id: "n1", title: "On Ada Lovelace", body: "" } });
  await act(async () => root.render(<EntityPage invoke={fixture.invoke} workspaceId={ws} kind="person" id="p1" />));
  await flush();
  expect(fixture.of("store_sources")).toEqual([{ command: "store_sources", args: { filters: [{ field: "person", op: "is", value: "p1" }], sort: "year", descending: true, limit: 200 }, workspace: ws }]);
  await act(async () => button("New note about them").click()); await flush();
  expect(fixture.of("store_note_save")).toEqual([{ command: "store_note_save", args: { id: null, sourceId: null, title: "On Ada Lovelace", body: "[Ada Lovelace](key://person/p1)\n\n" }, workspace: ws }]);
});

it("merge review loads each person's latest sources", async () => {
  const person = (id: string, name: string) => ({ id, name, names: [], sourceCount: 2 });
  const fixture = host({ store_merge_suggestions: [{ person: person("a", "A. Lovelace"), other: person("b", "Ada Lovelace"), reason: "Same name" }], store_person: (args: Record<string, unknown>) => ({ person: person(String(args.id), "Ada"), coauthors: [], venues: [], topics: [], suggestions: [] }), store_sources: { items: [source], total: 1, nextOffset: null } });
  await act(async () => root.render(<MergeReview invoke={fixture.invoke} workspaceId={ws} onClose={() => {}} />));
  await flush();
  expect(fixture.of("store_sources").map(call => [call.args, call.workspace]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(["a", "b"].map(id => [{ filters: [{ field: "person", op: "is", value: id }], sort: "year", descending: true, limit: 4 }, ws]));
});

it("all highlights come from annotation.query, paged until the last, with no per-source fetching (R8)", async () => {
  const found = (id: string) => ({ sourceId: source.id, sourceTitle: source.title, page: 0, annotation: { id, text: `quote ${id}`, color: "blue", kind: "highlight" } });
  const fixture = host({ annotations_query: (args: Record<string, unknown>) => ({ items: Array.from({ length: args.offset === 0 ? 2000 : 1 }, (_, i) => found(`${args.offset}-${i}`)), total: 2001 }) });
  await act(async () => root.render(<HighlightsPage invoke={fixture.invoke} workspaceId={ws} />));
  await flush();
  expect(fixture.of("annotations_query").map(call => [call.args, call.workspace])).toEqual([0, 2000].map(offset => [{ limit: 2000, offset }, ws]));
  expect(fixture.of("store_sources")).toEqual([]);
  expect(fixture.of("library_annotations")).toEqual([]);
  expect(container.textContent).toContain("2001 of 2001");
});

it("Settings counts every workspace's sources by its own id", async () => {
  const fixture = host({ store_status: { counts: { all: 41 } } });
  const workspaces = [{ id: "w1", name: "One", root: "/one" }, { id: "w2", name: "Two", root: "/two" }] as never;
  // The page is one of the workspace's own, so its settings are read with it (not a library action).
  const library = fixture.action.getMockImplementation()!;
  fixture.action.mockImplementation(((name: string, params: Record<string, unknown>) => (name.startsWith("workspace.") ? Promise.resolve(null) : library(name, params))) as never);
  await act(async () => root.render(<SettingsView target={{ window: "workspace", section: "workspaces" }} onTarget={() => {}} invoke={fixture.invoke} workspaceId="w1" workspaces={workspaces} settings={specimenSettings} info={specimenInfo} onSettings={() => {}} onClose={() => {}} onShowWelcome={() => {}} onOpenLibrary={() => {}} onWorkspacesChanged={() => {}} onRemoved={() => {}} />));
  await flush();
  expect(fixture.of("store_status")).toEqual([{ command: "store_status", args: {}, workspace: "w1" }, { command: "store_status", args: {}, workspace: "w2" }]);
  expect(container.textContent).toContain("41");
});

it("Move to Trash and Delete note keep confirmation, order, notifications and undo", async () => {
  const fixture = host({ store_trash: 1, store_note_delete: null });
  setShellContext({ invoke: fixture.invoke, workspaceId: ws });
  const changed = vi.fn(); window.addEventListener("key:notes-changed", changed);
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  try {
    const entry = (items: { item: { kind: "source" | "note"; id: string }; title: string }[]) => itemMenuEntries(items).find((e): e is MenuEntry => e !== "-" && e.icon === "trash")!;
    const both = entry([{ item: { kind: "source", id: "s1" }, title: "S" }, { item: { kind: "note", id: "n1" }, title: "N" }]);
    expect(both.label).toBe("Delete 2 items…");
    await both.run(); expect(fixture.calls).toEqual([]);
    await both.run();
    expect(fixture.calls).toEqual([{ command: "store_trash", args: { ids: ["s1"], trashed: true }, workspace: ws }, { command: "store_note_delete", args: { id: "n1" }, workspace: ws }]);
    expect(changed).toHaveBeenCalledOnce(); expect(toasts.map(t => t.message)).toEqual(["Moved to Trash"]);
    toasts[0].undo!(); await flush();
    expect(fixture.calls.at(-1)).toEqual({ command: "store_trash", args: { ids: ["s1"], trashed: false }, workspace: ws });
    expect(confirm).toHaveBeenCalledTimes(2);
  } finally { window.removeEventListener("key:notes-changed", changed); confirm.mockRestore(); }
});

it("record items are described from the explicit workspace's record", async () => {
  const fixture = host({ workspace_record: (args: Record<string, unknown>) => args.id === "r1" ? { id: "r1", title: "", kind: "database", body: "Body" } : null });
  expect(await describeItem(fixture.invoke, ws, { kind: "record", id: "r1" })).toMatchObject({ title: "Untitled", kindLabel: "Database", icon: "database", body: "Body", exists: true });
  expect(await describeItem(fixture.invoke, ws, { kind: "record", id: "gone" })).toMatchObject({ exists: false });
  expect(fixture.calls).toEqual([{ command: "workspace_record", args: { id: "r1" }, workspace: ws }, { command: "workspace_record", args: { id: "gone" }, workspace: ws }]);
});

it("entity pages refresh cached counts by explicit kind", async () => {
  const fixture = host({ store_person: { person: { id: "p1", name: "Ada Lovelace", sourceCount: 1 }, coauthors: [], venues: [], topics: [], suggestions: [] }, store_sources: { items: [], total: 0, nextOffset: null }, store_refresh: (args: Record<string, unknown>) => ({ person: { id: args.id, name: "Ada Lovelace (refreshed)", sourceCount: 1 }, coauthors: [], venues: [], topics: [], suggestions: [], refreshing: false }) });
  await act(async () => root.render(<EntityPage invoke={fixture.invoke} workspaceId={ws} kind="person" id="p1" />));
  await flush();
  expect(fixture.of("store_person")).toEqual([{ command: "store_person", args: { id: "p1" }, workspace: ws }]);
  expect(fixture.of("store_refresh")).toEqual([{ command: "store_refresh", args: { kind: "person", id: "p1" }, workspace: ws }]);
  expect(container.textContent).toContain("Ada Lovelace (refreshed)");
});

it("merge review merges the kept person and dismisses the next pair", async () => {
  const person = (id: string, name: string) => ({ id, name, names: [], sourceCount: 2 });
  const fixture = host({ store_merge_suggestions: [{ person: person("a", "A"), other: person("b", "B"), reason: "Same name" }, { person: person("c", "C"), other: person("d", "D"), reason: "Similar name" }], store_person: null, store_sources: { items: [], total: 0, nextOffset: null }, store_merge_people: person("a", "A"), store_merge_dismiss: null });
  await act(async () => root.render(<MergeReview invoke={fixture.invoke} workspaceId={ws} first="c" onClose={() => {}} />));
  await flush();
  expect(fixture.of("store_merge_suggestions")).toEqual([{ command: "store_merge_suggestions", args: {}, workspace: ws }]);
  expect(fixture.of("store_person").map(call => call.args.id).sort()).toEqual(["c", "d"]);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" })); }); await flush();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "m" })); }); await flush();
  expect(fixture.of("store_merge_people")).toEqual([{ command: "store_merge_people", args: { keep: "d", other: "c" }, workspace: ws }]);
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "n" })); }); await flush();
  expect(fixture.of("store_merge_dismiss")).toEqual([{ command: "store_merge_dismiss", args: { personId: "a", otherId: "b" }, workspace: ws }]);
});

it("item previews read each entity kind's page and a source's highlights", async () => {
  const fixture = host({
    store_person: { person: { id: "p", name: "Ada", sourceCount: 1, institution: null, orcid: null }, coauthors: [], venues: [], topics: [], suggestions: [], firstYear: 2020, lastYear: 2020 },
    store_venue: { venue: { id: "v", name: "Memory", type: "journal", sourceCount: 2 } },
    store_topic: { topic: { id: "t", name: "Sleep", level: "topic", path: [], sourceCount: 3 } },
    store_tag: null,
    store_source: source, library_annotations: [{ id: "h1", text: "Quoted", anchor: { pages: [{ page: 0 }] } }],
  });
  expect(await describeItem(fixture.invoke, ws, { kind: "person", id: "p" })).toMatchObject({ title: "Ada", kindLabel: "Person", exists: true });
  expect(await describeItem(fixture.invoke, ws, { kind: "venue", id: "v" })).toMatchObject({ title: "Memory", kindLabel: "Journal" });
  expect(await describeItem(fixture.invoke, ws, { kind: "topic", id: "t" })).toMatchObject({ title: "Sleep", kindLabel: "Topic" });
  expect(await describeItem(fixture.invoke, ws, { kind: "tag", id: "gone" })).toMatchObject({ exists: false });
  expect(await describeItem(fixture.invoke, ws, { kind: "source", id: source.id, anchor: "highlight:h1" })).toMatchObject({ title: "Quoted", exists: true });
  expect(fixture.calls.map(call => [call.command, call.args, call.workspace])).toEqual([
    ["store_person", { id: "p" }, ws], ["store_venue", { id: "v" }, ws], ["store_topic", { id: "t" }, ws], ["store_tag", { id: "gone" }, ws],
    ["store_source", { id: source.id }, ws], ["library_annotations", { hash: source.id }, ws],
  ]);
});

it("relation maps load their explicit center, mapping fields to topics", async () => {
  const fixture = host({ store_relation_map: null });
  vi.stubGlobal("IntersectionObserver", class { constructor(private callback: IntersectionObserverCallback) {} observe() { this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); } disconnect() {} unobserve() {} });
  await act(async () => root.render(<RelationMap invoke={fixture.invoke} workspaceId={ws} center={{ kind: "field", id: "f1", name: "Field" }} />));
  await flush();
  expect(fixture.of("store_relation_map")).toEqual([{ command: "store_relation_map", args: { kind: "topic", id: "f1", limit: expect.any(Number) }, workspace: ws }]);
});

it("the workspace switcher renames through the explicit workspace before saving its appearance", async () => {
  const fixture = host();
  const calls: unknown[][] = [];
  const legacy = fixture.invoke;
  (window as unknown as { key: Record<string, unknown> }).key.invoke = (command: string, args: Record<string, unknown>, workspace?: string) => {
    if (strict && command === "workspace_rename") throw Error("Legacy surface call workspace_rename");
    calls.push(["invoke", command, args, workspace]); return legacy(command, args, workspace);
  };
  (window as unknown as { key: Record<string, unknown> }).key.action = async (name: string, params: Record<string, unknown>) => { calls.push(["action", name, params]); return { id: params.workspaceId, name: params.name }; };
  const onSave = vi.fn(async (...args: unknown[]) => { calls.push(["save", ...args]); });
  const props = { workspaces: [{ id: "w1", name: "Research", root: "/fixture/Research", icon: "📚", color: "#2563eb" }], selectedId: "w1", onSelect: () => {}, onAdd: async () => null, onSave, onHome: () => {}, onSettings: () => {} };
  await act(async () => root.render(<WorkspaceSwitcher {...props} openRequest={0} />));
  await act(async () => root.render(<WorkspaceSwitcher {...props} openRequest={1} />));
  await act(async () => ([...document.querySelectorAll("button")].find(b => b.textContent?.includes("Customize workspace")) as HTMLButtonElement).click());
  const input = document.querySelector('form[aria-label="Workspace appearance"] input') as HTMLInputElement;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "  Thesis  "); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { input.form!.requestSubmit(); }); await flush();
  expect(calls).toEqual(strict
    ? [["action", "workspace.rename", { workspaceId: "w1", name: "Thesis" }], ["save", "w1", "📚", "#2563eb"]]
    : [["invoke", "workspace_rename", { name: "Thesis" }, "w1"], ["save", "w1", "📚", "#2563eb"]]);
});
