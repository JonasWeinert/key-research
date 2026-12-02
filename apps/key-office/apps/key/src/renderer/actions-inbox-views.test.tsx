// @vitest-environment jsdom
// Item 12: the selection inbox, search everywhere, workspace entries and the scholarly lookup on
// the typed catalogue. One fake host answers both paths; transport hints are compared in the
// legacy argument form ($priority, $supersede). With B1_LEGACY unset the migrated legacy commands
// are refused, so a passing run cannot hide a legacy fallback; B1_LEGACY=1 runs the original code.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const clipboard = vi.hoisted(() => [] as { text: string }[]);
vi.mock("../../../../../../plugins/org.key.citations/ui/cite", async (original) => ({ ...(await original<typeof import("../../../../../../plugins/org.key.citations/ui/cite")>()), writeRichClipboard: async (value: { text: string }) => void clipboard.push(value) }));
vi.mock("./add-from-source", async (original) => ({ ...(await original<typeof import("./add-from-source")>()), chooseCollections: async () => ({ collections: ["c1"], names: ["Reading"] }) }));
import { InboxSelection, copyWorkBibtex } from "./selection-inbox";
import { useInboxState } from "./inbox-save";
import { readerLibraryWorks } from "./reader-library-works";
import { searchTitles } from "../../../../../../plugins/org.key.search/ui/unified-search";
import { useFind } from "../../../../../../plugins/org.key.search/ui/global-search";
import { EntriesList, EntryDetails } from "./EntryTools";
import type { Invoke } from "./library-api";
// Citing goes through org.key.citations' seams (its renderer half, as the shell loads it).
import "../../../../../../plugins/org.key.citations/ui/index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const strict = !process.env.B1_LEGACY;
// Fixture adapter only: production routes come from the Rust catalogue.
const routes: Record<string, string> = {
  "library.inbox.state": "inbox_state", "library.inbox.save": "inbox_save", "library.inbox.overview": "inbox_selection_overview",
  "library.inbox.add": "inbox_add", "library.inbox.addUndo": "inbox_add_undo", "library.inbox.works": "inbox_works",
  "library.find": "store_find", "library.scholarly.lookup": "scholarly_lookup_resource",
  "library.entries.list": "workspace_entries", "library.entries.get": "workspace_entry", "library.entries.save": "workspace_save_entry",
  "library.bibliography.copy": "store_biblio_copy", "workspace.settings.get": "workspace_settings", "library.source.get": "store_source",
};
const migrated = new Set(["inbox_state", "inbox_save", "inbox_selection_overview", "inbox_add", "inbox_add_undo", "inbox_works", "store_find", "scholarly_lookup_resource", "workspace_entry", "workspace_save_entry"]);
const ws = "inbox-workspace";
type Call = { command: string; args: Record<string, unknown>; workspace?: string };
let root: Root, container: HTMLDivElement;
function host(replies: Record<string, unknown | ((args: Record<string, unknown>) => unknown)> = {}) {
  const calls: Call[] = [];
  const answer = async <T,>(command: string, args: Record<string, unknown> = {}, workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace });
    // A batched Inbox state read can outlive its test; it answers "none" for each work like an empty Inbox.
    const reply = command in replies ? replies[command] : command === "inbox_state" ? (args.works as unknown[]).map(() => ({ state: "none" })) : null;
    return structuredClone(typeof reply === "function" ? await (reply as (args: Record<string, unknown>) => unknown)(args) : reply) as T;
  };
  const invoke: Invoke = (command, args, workspace) => {
    // Without a workspace the entries list stays main's all-workspaces aggregate.
    if (strict && (migrated.has(command) || (command === "workspace_entries" && workspace))) return Promise.reject(Error(`Legacy call ${command}`));
    return answer(command, args, workspace);
  };
  const action = vi.fn(<T,>(name: string, params: Record<string, unknown>, options?: { priority?: string; supersede?: string }) => {
    const { workspaceId, ...args } = params;
    if (!routes[name]) throw Error(`Unexpected action ${name}`);
    if (typeof workspaceId !== "string" || !workspaceId) throw Error(`${name} needs an explicit workspaceId`);
    return answer<T>(routes[name], { ...args, ...(options?.priority ? { $priority: options.priority } : {}), ...(options?.supersede ? { $supersede: options.supersede } : {}) }, workspaceId);
  });
  (window as unknown as { key: unknown }).key = { invoke, action, on: () => () => {}, tabAction: vi.fn() };
  return { invoke, calls, of: (command: string) => calls.filter((c) => c.command === command).map(({ args, workspace }) => ({ args, workspace })) };
}
const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text) || b.getAttribute("aria-label") === text) as HTMLButtonElement;
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const type = (input: HTMLInputElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
const select = (el: HTMLSelectElement, value: string) => act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
const render = (node: React.ReactNode) => act(async () => root.render(node));
beforeEach(() => {
  clipboard.length = 0;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const overview = { total: 2, itemTypes: [], years: { min: null, max: null, histogram: [], without: 0 }, authors: [], authorCount: 0, journals: [], feeds: [], savedByYou: 0, inLibrary: 0, inLibraryIds: [], possiblyInLibrary: 0, openAccess: 0, withPdfLink: 0, retracted: 0, missingDoi: 0, missingAbstract: 0, saved: 0, unread: 0 };

it("reads the selection's overview, adds in batches with Undo and copies BibTeX", async () => {
  const h = host({ inbox_selection_overview: overview, workspace_settings: {}, inbox_add: (args: Record<string, unknown>) => ({ added: (args.ids as string[]).map((id) => ({ itemId: id, sourceId: `s-${id}` })), skipped: [] }), inbox_add_undo: 2, inbox_works: [{ id: "w1" }], store_biblio_copy: "@article{w1}" });
  const actions = { current: undefined as { add?: () => void } | undefined };
  const onAdded = vi.fn();
  await render(<InboxSelection mode="inbox" invoke={h.invoke} workspaceId={ws} ids={["i1", "i2"]} loaded={[]} onTriage={async () => {}} onDismiss={() => {}} onAdded={onAdded} onOpen={() => {}} onClear={() => {}} actions={actions} />);
  await wait(120); await flush();
  expect(h.of("inbox_selection_overview")).toEqual([{ args: { ids: ["i1", "i2"], $supersede: expect.stringMatching(/^selection:/) }, workspace: ws }]);
  await act(async () => actions.current!.add!()); await flush();
  expect(h.of("inbox_add")).toEqual([{ args: { ids: ["i1", "i2"], collections: ["c1"] }, workspace: ws }]);
  expect(onAdded).toHaveBeenCalledWith([{ itemId: "i1", sourceId: "s-i1" }, { itemId: "i2", sourceId: "s-i2" }]);
  await click(button("Undo")); await flush();
  expect(h.of("inbox_add_undo")).toEqual([{ args: { added: [{ itemId: "i1", sourceId: "s-i1" }, { itemId: "i2", sourceId: "s-i2" }] }, workspace: ws }]);
  expect(container.textContent).toContain("Took the add back: 2 sources moved to the Trash");
  // Copy BibTeX reads the works in a source's shape first.
  expect(await copyWorkBibtex(ws, ["i1"])).toBe("Copied BibTeX for 1 work");
  expect(h.of("inbox_works")).toEqual([{ args: { ids: ["i1"] }, workspace: ws }]);
  expect(clipboard).toEqual([{ text: "@article{w1}" }]);
});

it("adds later batches in the background, asking again while the host's queue is full", async () => {
  let refusals = 1;
  const ids = Array.from({ length: 30 }, (_, i) => `i${i}`);
  const h = host({ inbox_selection_overview: { ...overview, total: 30 }, workspace_settings: {}, inbox_add: (args: Record<string, unknown>) => {
    if (args.$priority === "background" && refusals-- > 0) throw Error("Background work is queued; skipped this round");
    return { added: (args.ids as string[]).map((id) => ({ itemId: id, sourceId: `s-${id}` })), skipped: [] };
  } });
  const actions = { current: undefined as { add?: () => void } | undefined };
  await render(<InboxSelection mode="inbox" invoke={h.invoke} workspaceId={ws} ids={ids} loaded={[]} onTriage={async () => {}} onDismiss={() => {}} onAdded={() => {}} onOpen={() => {}} onClear={() => {}} actions={actions} />);
  await wait(120); await flush();
  await act(async () => actions.current!.add!()); await wait(300); await flush();
  expect(h.of("inbox_add").map((c) => c.args)).toEqual([
    { ids: ids.slice(0, 25), collections: ["c1"] },
    { ids: ids.slice(25), collections: ["c1"], $priority: "background" },
    { ids: ids.slice(25), collections: ["c1"], $priority: "background" },
  ]);
  expect(container.textContent).toContain("Added 30 works to Reading");
});

it("asks works' Inbox states for lists and the readers, and saves a cited work", async () => {
  const work = { title: "Attention", doi: "10.7/a", year: 2020, landingUrl: null };
  const h = host({ inbox_state: (args: Record<string, unknown>) => (args.works as unknown[]).map(() => ({ state: "inbox", itemId: "i1" })), inbox_save: { state: "inbox", existed: false }, store_source: { title: "Reading source" } });
  function State() { const [state] = useInboxState(h.invoke, ws, work); return <span>{state?.state ?? "…"}</span>; }
  await render(<State />); await wait(60); await flush();
  expect(container.textContent).toBe("inbox");
  expect(h.of("inbox_state")).toEqual([{ args: { works: [work] }, workspace: ws }]);
  // A database search's records: plugins/org.key.literature/tests/db-search-api.test.ts.
  // The readers' cited works.
  const legacy = <T,>(command: string, args?: Record<string, unknown>) => h.invoke<T>(command, args, ws);
  const works = readerLibraryWorks({ invoke: legacy, workspaceId: ws, open: () => {}, collections: async () => [], origin: async () => ({ sourceId: "src", kind: "reader" }) } as never);
  const reader = (works as unknown as { host: { saveToInbox(w: unknown): Promise<string>; inInbox(w: unknown[]): Promise<string[]> } }).host;
  const cited = { key: "k1", title: "Cited work", doi: "10.7/c", year: 2019, authors: ["A"], url: "https://x.example/c" };
  expect(await reader.saveToInbox(cited)).toBe("inbox");
  expect(h.of("inbox_save")).toEqual([{ args: { work: expect.objectContaining({ title: "Cited work", landingUrl: "https://x.example/c" }), origin: { kind: "reader", label: "Reading source", sourceId: "src" } }, workspace: ws }]);
  expect(await reader.inInbox([cited])).toEqual(["k1"]);
  expect(h.of("inbox_state")[1]).toEqual({ args: { works: [expect.objectContaining({ title: "Cited work", landingUrl: "https://x.example/c" })] }, workspace: ws });
});

it("searches everywhere with each caller's arguments and the search tab's supersede keys", async () => {
  const found = { titles: [{ kind: "note", id: "n1", title: "Sleep", group: "titles" }], text: [], meaning: [], pending: true, semantic: false, counts: { note: 1 }, all: 1 };
  const h = host({ store_find: found });
  expect(await searchTitles(ws, " sleep ", { kinds: ["note"], limit: 4 })).toEqual(found.titles);
  expect(h.of("store_find")).toEqual([{ args: { text: "sleep", kinds: ["note"], titlesOnly: false, limit: 4, filters: [], phase: "titles" }, workspace: ws }]);
  function Search() { const result = useFind(h.invoke, ws, { text: "sleep", kinds: [], filters: [] } as never, 30); return <span>{result.found.titles.length}</span>; }
  await render(<Search />); await wait(80); await flush();
  const [titles, all] = h.of("store_find").slice(1);
  expect(titles.args).toEqual({ text: "sleep", counted: true, limit: 30, filters: [], item: null, show: [], phase: "titles", $supersede: expect.stringMatching(/^find:.*:titles$/) });
  expect(all.args).toEqual({ text: "sleep", counted: true, limit: 30, filters: [], item: null, show: [], $supersede: expect.stringMatching(/^find:.*:full$/) });
  expect(container.textContent).toBe("1");
});

it("lists, reads, looks up and saves workspace entries, and keeps the all-workspaces list", async () => {
  const entry = { id: "e1", kind: "entry", title: "Paper", body: "", properties: { sourceType: "reference", url: "10.1234/x", authors: ["A"], year: 2020 }, revision: 3, workspaceId: ws };
  const h = host({ workspace_entry: { ...entry, body: "Text" }, workspace_save_entry: { ...entry, revision: 4 }, scholarly_lookup_resource: { source: "crossref", doi: "10.1234/x", fullTextUrl: null }, workspace_entries: { entries: [entry], total: 1, nextOffset: null } });
  const onSaved = vi.fn();
  await render(<EntryDetails invoke={h.invoke} workspaceId={ws} projectId="p1" entry={entry} embedded onClose={() => {}} onSaved={onSaved} />);
  await flush();
  expect(h.of("workspace_entry")).toEqual([{ args: { id: "e1" }, workspace: ws }]);
  await click(button("Look up metadata")); await flush();
  expect(h.of("scholarly_lookup_resource")).toEqual([{ args: { resource: "10.1234/x" }, workspace: ws }]);
  await click(button("Save source")); await flush();
  expect(h.of("workspace_save_entry")).toEqual([{ args: { id: "e1", sourceType: "reference", title: "Paper", url: "https://doi.org/10.1234/x", content: "Text", properties: { sourceType: "reference", url: "10.1234/x", authors: ["A"], year: 2020, fullTextUrl: null, metadataSource: "crossref", doi: "10.1234/x" }, expectedRevision: 3, projectId: "p1" }, workspace: ws }]);
  expect(onSaved).toHaveBeenCalled();
  // A new entry with no workspace of its own is named by its view's workspace.
  await act(async () => root.unmount()); root = createRoot(container);
  await render(<EntryDetails invoke={h.invoke} workspaceId={ws} embedded onClose={() => {}} onSaved={() => {}} />);
  await select(container.querySelector("select")!, "web");
  await type(container.querySelectorAll("input")[0] as HTMLInputElement, "Page");
  await click(button("Save source")); await flush();
  expect(h.of("workspace_save_entry")[1]).toEqual({ args: { id: null, sourceType: "web", title: "Page", url: "", content: "", properties: { authors: [], year: null }, expectedRevision: null, projectId: null }, workspace: ws });
  // The list in one workspace, and across all of them (main's aggregate, unchanged).
  await act(async () => root.unmount()); root = createRoot(container);
  await render(<EntriesList invoke={h.invoke} workspaceId={ws} projectId="p1" onOpen={() => {}} />); await flush();
  expect(h.of("workspace_entries")).toEqual([{ args: { projectId: "p1", query: "", offset: 0, limit: 50 }, workspace: ws }]);
  await act(async () => root.unmount()); root = createRoot(container);
  await render(<EntriesList invoke={h.invoke} onOpen={() => {}} />); await flush();
  expect(h.of("workspace_entries")[1]).toEqual({ args: { projectId: null, query: "", offset: 0, limit: 50 }, workspace: undefined });
  expect(container.textContent).toContain("Paper");
});
