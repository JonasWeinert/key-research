// @vitest-environment jsdom
// Item 12: library/note surfaces that still called host commands which already have typed
// catalogue actions. The same fake host answers both paths; with B1_LEGACY unset, the migrated
// legacy commands are rejected, so a passing run cannot hide a legacy fallback.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const toasts = vi.hoisted(() => [] as { message: string; undo?: () => void }[]);
vi.mock("./item-actions", async original => ({ ...(await original<typeof import("./item-actions")>()), toast: (message: string, undo?: () => void) => { toasts.push({ message, undo }); } }));
vi.mock("./GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import HomeView from "./HomeView";
import EntityPage from "./EntityPage";
import MergeReview from "./MergeReview";
import HighlightsPage from "./HighlightsPage";
import Settings from "./Settings";
import { describeItem, forgetItems, setShellContext } from "./item-actions";
import { itemMenuEntries, type MenuEntry } from "./item-ui";
import { specimenInfo, specimenSettings, specimenSources } from "./action-specimen-model";
import type { Invoke } from "./library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const strict = !process.env.B1_LEGACY;
const routes: Record<string, string> = {
  "library.source.list": "store_sources", "library.note.save": "store_note_save", "library.note.delete": "store_note_delete",
  "library.source.trash": "store_trash", "library.index.control": "store_index_control", "library.index.status": "store_status",
  "library.records.get": "workspace_record", "library.properties.list": "workspace_attributes", "library.source.get": "store_source", "library.note.get": "store_note", "library.links.get": "store_links",
};
const migrated = new Set(["store_sources", "store_note_save", "store_note_delete", "store_trash", "store_index_control", "store_status", "workspace_record"]);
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
    if (!routes[name]) throw Error(`Unexpected action ${name}`);
    const { workspaceId, ...args } = params;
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
  await act(async () => root.render(<HomeView workspaces={[{ id: ws, name: "Research" } as never]} active invoke={fixture.invoke} action={action} openSource={() => {}} importSources={() => {}} />));
  await flush();
  expect(fixture.of("store_sources")[0]).toEqual({ command: "store_sources", args: { limit: 6, offset: 0, sort: "added", descending: true }, workspace: ws });
  expect(container.textContent).toContain(source.title);
  await act(async () => button("New note").click()); await flush();
  expect(fixture.of("store_note_save")).toEqual([{ command: "store_note_save", args: { id: null, sourceId: null, title: "", body: "" }, workspace: ws }]);
  expect(action).toHaveBeenCalledWith("open-content", { section: "note", workspaceId: ws, noteId: "new-note", title: "" });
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

it("all highlights pages through sources until the last page", async () => {
  const fixture = host({ store_sources: (args: Record<string, unknown>) => ({ items: args.offset === 0 ? [{ ...source, annotationCount: 1 }] : [], total: 1, nextOffset: args.offset === 0 ? 500 : null }), library_annotations: [] });
  await act(async () => root.render(<HighlightsPage invoke={fixture.invoke} workspaceId={ws} />));
  await flush();
  expect(fixture.of("store_sources").map(call => [call.args, call.workspace])).toEqual([0, 500].map(offset => [{ limit: 500, offset, sort: "added", descending: true }, ws]));
});

it("Settings counts every workspace's sources by its own id", async () => {
  const fixture = host({ store_status: { counts: { all: 41 } } });
  const workspaces = [{ id: "w1", name: "One", root: "/one" }, { id: "w2", name: "Two", root: "/two" }] as never;
  await act(async () => root.render(<Settings section="workspaces" onSection={() => {}} invoke={fixture.invoke} workspaceId="w1" workspaces={workspaces} settings={specimenSettings} info={specimenInfo} onSettings={() => {}} onClose={() => {}} onShowWelcome={() => {}} onOpenLibrary={() => {}} onWorkspacesChanged={() => {}} />));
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
