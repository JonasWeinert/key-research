// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// The shell portal/animation is a separate boundary. All controls below are real views.
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import SelectionPanel, { useSelectionOverview, type SelectionOverview } from "../ui/SelectionPanel";
import { DuplicatesView, SourceMergeSheet } from "../ui/DuplicatesView";
import MetadataUpdateSheet from "../ui/MetadataUpdateSheet";
import { CleanupSheet } from "../ui/CleanupSheet";
import TagManager from "../ui/TagManager";
import { RetractionNotice } from "../ui/source-notices";
import { useHygiene } from "../ui/library-hygiene";
import { specimenSources } from "../../../apps/key-office/apps/key/src/renderer/action-specimen-model";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { ActionTransportOptions } from "../../../apps/key-office/apps/key/src/shared/actions";
import { planChange } from "../ui/tag-plan";
import { RelatedSources } from "../ui/related-sources";
import { libraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { provideSeam } from "../../../apps/key-office/apps/key/src/renderer/contributions/seams";
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";

// org.key.metadata's lookups, as its package provides them (plugins/org.key.metadata/ui/index.tsx).
provideSeam("org.key.metadata", "org.key.metadata.lookups", { action: (name: string, params: Record<string, unknown>) => bridge().action(name, params) });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear();
  localStorage.setItem("key.tips", JSON.stringify({ off: true, seen: [] }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
  HTMLElement.prototype.scrollIntoView = () => {};
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const workspaceId = "named-library";
const ids = ["a", "b"];
const sources = specimenSources.slice(0, 2).map((s, i) => ({ ...s, id: ids[i] }));
const entry = { seq: 1, kind: "edit", label: "Saved batch", count: 2, createdAt: 0, ids };
const overview: SelectionOverview = {
  total: 2, trashed: 0, kinds: [], itemTypes: [], years: { min: null, max: null, histogram: [], without: 2 },
  authors: [], authorCount: 0, journals: [], journalCount: 0, tags: [], collections: [], withFile: 2, withPdf: 2,
  unread: 2, reading: 0, read: 0, starred: 0, retracted: 0, missingDoi: 0, missingAbstract: 0, fields: {}, duplicates: [],
};
function host(extra: Record<string, unknown | ((args: Record<string, unknown>) => unknown)> = {}) {
  const calls: { command: string; args: Record<string, unknown>; workspace?: string }[] = [];
  const actions: { name: string; params: Record<string, unknown>; options?: ActionTransportOptions }[] = [];
  const replies: Record<string, unknown> = {
    store_selection_overview: overview, store_edit: { affected: 2, entry }, store_undo: { entry, state: {} },
    store_collection_create: { id: "inbox", name: "Inbox", parentId: null }, store_collections: [],
    store_duplicates: { groups: [{ id: "same", kind: "exact", reason: "Same DOI", score: 1, ids, sources }], count: 1, exactGroups: 1, exactRemovable: 1 },
    store_merge_exact: { affected: 1, entry }, store_merge_sources: { affected: 1, entry }, store_mark_distinct: { affected: 1, entry }, store_link_versions: { affected: 1, entry },
    store_merge_preview: (args: Record<string, unknown>) => {
      const ordered = args.keep === "b" ? [...sources].reverse() : sources;
      return { sources: ordered, fields: [{ field: "title", label: "Title", values: ordered.map(s => s.title), choice: 0, edited: [false, false] }], tags: [], collections: [], notes: 1, annotations: 1, files: 0 };
    },
    store_retraction_check: { checked: 2, flagged: 1 }, store_retraction_dismiss: 1,
    ...extra,
  };
  const invoke: Invoke = async <T,>(command: string, args: Record<string, unknown> = {}, workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace });
    if (!(command in replies)) throw Error(`Unexpected test call ${command}`);
    const reply = replies[command];
    return (typeof reply === "function" ? await reply(args) : structuredClone(reply)) as T;
  };
  (window as unknown as { key: unknown }).key = { invoke, on: () => () => {} };
  Object.assign((window as unknown as { key: object }).key, { action: <T,>(name: string, params: Record<string, unknown>, options?: ActionTransportOptions) => {
    actions.push(structuredClone({ name, params, options }));
    const routes: Record<string, string> = {
      "metadata.enrich": "store_enrich", "library.property.list": "workspace_attributes", "library.source.selection": "store_selection_overview", "library.source.update": "store_edit", "library.collection.create": "store_collection_create", "library.collection.list": "store_collections",
      "history.undo": "store_undo", "history.list": "store_journal", "workspace.uiState.get": "store_ui_get", "workspace.uiState.set": "store_ui_set",
      "library.duplicate.list": "store_duplicates", "library.duplicate.summary": "store_duplicates_summary", "library.duplicate.markDistinct": "store_mark_distinct",
      "library.merge.preview": "store_merge_preview", "library.merge.apply": "store_merge_sources", "library.merge.exact": "store_merge_exact", "library.version.link": "store_link_versions",
      "metadata.preview": "store_refresh_metadata", "metadata.apply": "store_apply_metadata", "metadata.published.add": "store_add_published",
      "metadata.retraction.list": "store_retractions", "metadata.retraction.dismiss": "store_retraction_dismiss", "metadata.retraction.check": "store_retraction_check",
      "library.tag.list": "store_tag_index", "library.tag.suggest": "store_tag_suggestions", "library.tag.apply": "store_tag_apply_many",
      "library.tag.plan": "store_tag_plan",
      "library.cleanup.list": "store_cleanup_proposals", "library.cleanup.apply": "store_cleanup_apply",
      "library.relation.list": "store_related", "library.relation.link": "store_link_related", "library.source.list": "store_sources",
    };
    if (!routes[name]) throw Error(`Unexpected action ${name}`);
    expect(params.workspaceId).toBe(workspaceId);
    const { workspaceId: namedWorkspace, ...args } = params;
    return invoke<T>(routes[name], args, namedWorkspace as string);
  } });
  // Controls receive this bridge: migrated calls must not quietly use legacy IPC.
  const legacy: Invoke = async <T,>(command: string, args?: Record<string, unknown>, workspace?: string): Promise<T> => {
    throw Error(`Legacy control call ${command}`);
  };
  return { invoke: legacy, calls, replies, actions };
}
async function render(view: React.ReactNode) { await act(async () => root.render(view)); await advance(200); }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
function button(label: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.getAttribute("aria-label") === label || b.title === label || b.textContent?.trim() === label);
  expect(found, `button ${label}`).toBeDefined(); return found!;
}
async function click(label: string) { await act(async () => button(label).click()); }
function selection(invoke: Invoke, onEdited = vi.fn()) {
  return <SelectionPanel invoke={invoke} workspaceId={workspaceId} ids={ids} loaded={sources} collections={[]} tagSuggestions={[]} definitions={[]} trashed={false} onEdited={onEdited} onClear={() => {}} onMetadata={() => {}} onMerge={() => {}} onTrash={() => {}} onDelete={() => {}} onOpen={() => {}} onFill={() => {}} onRetractionsChecked={() => {}} onNewProperty={() => {}} />;
}

it("keeps selection batch edits, undo, Inbox creation and notice results on explicit ids", async () => {
  const fixture = host(), edited = vi.fn();
  await render(selection(fixture.invoke, edited));
  const query = fixture.actions.find(c => c.name === "library.source.selection")!;
  expect(query.params).toEqual({ ids, workspaceId });
  expect(query.options).toEqual({ supersede: expect.stringMatching(/^selection:/) });
  await click("Star all");
  expect(fixture.calls.find(c => c.command === "store_edit")).toEqual({ command: "store_edit", args: { ids, edit: { patch: { starred: true } }, label: "Star 2 sources" }, workspace: workspaceId });
  expect(edited).toHaveBeenCalledOnce();
  await click("Undo"); expect(fixture.calls.some(c => c.command === "store_undo")).toBe(true);
  await click("Send to Inbox");
  expect(fixture.calls.find(c => c.command === "store_collection_create")?.args).toEqual({ name: "Inbox", parentId: null });
  expect(fixture.calls.filter(c => c.command === "store_edit").at(-1)?.args).toEqual({ ids, edit: { collectionsAdd: ["inbox"] }, label: "Send 2 sources to Inbox" });
  await click("Check retractions"); expect(container.textContent).toContain("1 of 2 flagged as retracted");
  expect(fixture.calls.every(c => c.workspace === workspaceId)).toBe(true);
});

it("keeps duplicate confirmation cancellable and source merge choices explicit", async () => {
  const fixture = host(), done = vi.fn();
  await render(<DuplicatesView invoke={fixture.invoke} workspaceId={workspaceId} onChanged={() => {}} onToast={() => {}} />);
  await click("Merge all exact duplicates…"); await click("Cancel");
  expect(fixture.calls.some(c => c.command === "store_merge_exact")).toBe(false);
  await click("Merge all exact duplicates…"); await click("Merge 1");
  expect(fixture.calls.filter(c => c.command === "store_merge_exact")).toHaveLength(1);
  await render(<SourceMergeSheet invoke={fixture.invoke} workspaceId={workspaceId} ids={ids} onClose={() => {}} onDone={done} />);
  expect(fixture.calls.find(c => c.command === "store_merge_preview")?.args).toEqual({ ids, keep: null });
  await click("Keep this one");
  expect(fixture.calls.filter(c => c.command === "store_merge_preview").at(-1)?.args).toEqual({ ids, keep: "b" });
  await act(async () => (container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]).click());
  await click("Merge");
  expect(fixture.calls.find(c => c.command === "store_merge_sources")?.args).toEqual({ request: { keep: "b", others: ["a"], fields: { title: sources[0].title } } });
  expect(done).toHaveBeenCalledWith({ affected: 1, entry });
});

it("offers field cleanup from the duplicates view and applies only the ticked fixes", async () => {
  const proposals = [
    { id: "a", title: "Rural water", reason: "The issue holds the volume", changes: [
      { field: "volume", label: "Volume", old: null, new: "6" },
      { field: "issue", label: "Issue", old: "Volume 6, 2014", new: "" },
      { field: "year", label: "Year", old: null, new: 2014 },
    ] },
    { id: "b", title: "Cities", reason: "The DOI is written as a link", changes: [{ field: "doi", label: "DOI", old: "https://doi.org/10.1/c", new: "10.1/c" }] },
  ];
  const fixture = host({ store_cleanup_proposals: { proposals, count: 2 }, store_cleanup_apply: { affected: 2, entry: { ...entry, label: "Clean up 2 sources" } } });
  const cleanup = vi.fn(), done = vi.fn();
  await render(<DuplicatesView invoke={fixture.invoke} workspaceId={workspaceId} onChanged={() => {}} onToast={() => {}} onCleanup={cleanup} />);
  await click("Clean up fields…"); expect(cleanup).toHaveBeenCalledOnce();
  await render(<CleanupSheet workspaceId={workspaceId} onClose={() => {}} onDone={done} />);
  expect(fixture.calls.find(c => c.command === "store_cleanup_proposals")?.args).toEqual({ ids: null });
  expect(container.textContent).toContain("2 sources have fields in the wrong shape");
  expect(container.textContent).toContain("Volume 6, 2014");
  // Nothing is written before Apply; an unticked field stays out.
  expect(fixture.calls.some(c => c.command === "store_cleanup_apply")).toBe(false);
  await act(async () => container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[2].click());
  await click("Apply 3 changes");
  expect(fixture.calls.find(c => c.command === "store_cleanup_apply")?.args).toEqual({ picks: [{ id: "a", fields: ["volume", "issue"] }, { id: "b", fields: ["doi"] }] });
  expect(done).toHaveBeenCalledWith("Clean up 2 sources");
});

it("keeps hand-edited metadata unchecked, applies only chosen fields and adds a published version", async () => {
  const proposal = { id: "a", title: "Original", changes: [
    { field: "title", label: "Title", old: "Original", new: "Provider title", edited: true, selected: false },
    { field: "year", label: "Year", old: null, new: 2026, edited: false, selected: true },
  ], published: { doi: "10.1234/published", year: 2026, title: null, venue: null, sourceId: null } };
  const fixture = host({ store_refresh_metadata: [proposal], store_apply_metadata: { affected: 1, entry }, store_add_published: { id: "published", entry } }), done = vi.fn();
  await render(<MetadataUpdateSheet invoke={fixture.invoke} workspaceId={workspaceId} ids={ids} onClose={() => {}} onDone={done} />);
  expect([...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map(i => i.checked)).toEqual([false, true]);
  await click("Add and link");
  expect(fixture.calls.find(c => c.command === "store_add_published")?.args).toEqual({ id: "a", published: proposal.published });
  await click("Apply 1 change");
  expect(fixture.calls.find(c => c.command === "store_apply_metadata")?.args).toEqual({ items: [{ id: "a", fields: { year: 2026 } }] });
  expect(done).toHaveBeenCalledWith("Saved batch");
});

function tags() {
  const index = { tags: [{ name: "ml", count: 1 }], items: [{ id: "a", tags: [0] }], sourceCount: 1, tree: {} };
  const change = { label: "Rename tag", items: 1, lines: [{ before: "ml", after: "Methods" }], operation: { replace: [{ from: "ml", to: ["Methods"] }], tree: {} } };
  const suggestion = { id: "rename-ml", kind: "merge", title: "Rename ml", evidence: "One source", confidence: 1, tags: ["ml"], items: 1, plan: { type: "rename", tag: "ml", to: "Methods" }, change };
  return { index, change, suggestion };
}
it("keeps tag suggestions, journaled apply, undo and dismissal persistence", async () => {
  const { index, change, suggestion } = tags();
  const fixture = host({ store_tag_index: index, store_journal: { undo: entry, entries: [{ ...entry, kind: "tags" }] }, workspace_attributes: [], store_ui_get: null, store_tag_suggestions: [suggestion], store_ui_set: true, store_tag_apply_many: { affected: 1, index } });
  await render(<TagManager invoke={fixture.invoke} workspaceId={workspaceId} onClose={() => {}} />);
  await advance(200); await click("Apply"); await advance(1000);
  expect(fixture.calls.find(c => c.command === "store_tag_apply_many")?.args).toEqual({ operations: [change.operation], label: "Rename tag", withIndex: true });
  await click("Undo"); expect(fixture.calls.some(c => c.command === "store_undo")).toBe(true);
  await advance(1000); await click("Dismiss: Rename ml");
  expect(fixture.calls.find(c => c.command === "store_ui_set")?.args).toEqual({ key: "tagManager.dismissed", value: [suggestion.id] });
});

it("retains tag apply errors and restores the original index", async () => {
  const { index, suggestion } = tags();
  const fixture = host({ store_tag_index: index, store_journal: { entries: [] }, workspace_attributes: [], store_ui_get: null, store_tag_suggestions: [suggestion], store_tag_apply_many: () => { throw Error("Saved tags changed elsewhere"); } });
  await render(<TagManager invoke={fixture.invoke} workspaceId={workspaceId} onClose={() => {}} />);
  await advance(200); await click("Apply"); await advance(1000);
  expect(container.textContent).toContain("Saved tags changed elsewhere");
  expect(container.textContent).toContain("1 tag on 1 item");
  expect(button("Apply").disabled).toBe(false);
});

it("keeps duplicate pending polling bounded and dismisses a named source notice", async () => {
  function Counts({ invoke }: { invoke: Invoke }) { const { duplicates } = useHygiene(invoke, workspaceId, true, 0); return <span>{duplicates?.count}</span>; }
  const fixture = host({ store_duplicates_summary: { count: 0, pending: true }, store_retractions: { flagged: 0, unseen: 0, checked: 0, items: [] } });
  await render(<Counts invoke={fixture.invoke} />);
  fixture.replies.store_duplicates_summary = { count: 2 };
  await advance(3000); expect(container.textContent).toBe("2");
  await render(<RetractionNotice invoke={fixture.invoke} workspaceId={workspaceId} source={{ ...sources[0], retracted: 1 }} onChanged={() => {}} />);
  const polls = fixture.calls.filter(c => c.command === "store_duplicates_summary").length;
  await advance(20_000); expect(fixture.calls.filter(c => c.command === "store_duplicates_summary")).toHaveLength(polls);
  await click("Dismiss");
  expect(fixture.calls.find(c => c.command === "store_retraction_dismiss")?.args).toEqual({ ids: ["a"], dismissed: true });
});

it("debounces selection requests, supersedes per panel and discards an out-of-order reply", async () => {
  const replies = new Map<string, (value: SelectionOverview) => void>();
  const fixture = host({ store_selection_overview: (args: Record<string, unknown>) => new Promise(resolve => replies.set((args.ids as string[])[0], resolve)) });
  function Overview({ ids }: { ids: string[] }) { const state = useSelectionOverview(fixture.invoke, workspaceId, ids); return <span>{state.overview?.total}</span>; }
  await act(async () => root.render(<Overview ids={["a"]} />));
  await advance(89); expect(fixture.actions).toEqual([]);
  await advance(1); expect(fixture.actions).toHaveLength(1);
  await act(async () => root.render(<Overview ids={["b"]} />));
  await advance(90); expect(fixture.actions).toHaveLength(2);
  expect(fixture.actions[0].options).toEqual(fixture.actions[1].options);
  expect(fixture.actions.map(a => a.params)).toEqual([{ workspaceId, ids: ["a"] }, { workspaceId, ids: ["b"] }]);
  await act(async () => replies.get("b")!({ ...overview, total: 7 }));
  await act(async () => replies.get("a")!({ ...overview, total: 99 }));
  expect(container.textContent).toBe("7");
});

it("retains blocked merge protection and reports an execution error without legacy fallback", async () => {
  const fixture = host({ store_merge_preview: { sources, fields: [], tags: [], collections: [], notes: 0, annotations: 0, files: 2, blocked: "Different files" }, store_merge_sources: () => { throw Error("Store changed"); } });
  const done = vi.fn();
  await render(<SourceMergeSheet invoke={fixture.invoke} workspaceId={workspaceId} ids={ids} onClose={() => {}} onDone={done} />);
  expect(button("Merge").disabled).toBe(true); await click("Merge");
  expect(fixture.actions.some(a => a.name === "library.merge.apply")).toBe(false);
  fixture.replies.store_merge_preview = { sources, fields: [], tags: [], collections: [], notes: 0, annotations: 0, files: 0 };
  await render(<SourceMergeSheet invoke={fixture.invoke} workspaceId={workspaceId} ids={[...ids]} onClose={() => {}} onDone={done} />);
  await click("Merge"); expect(container.textContent).toContain("Store changed");
  expect(done).not.toHaveBeenCalled(); expect(button("Merge").disabled).toBe(false);
});

it("requests tag plans through the catalogue with an explicit workspace", async () => {
  const { change } = tags();
  const fixture = host({ store_tag_plan: change });
  const plan = { type: "color" as const, tags: ["ml"], color: null };
  expect(await planChange(fixture.invoke, workspaceId, plan)).toEqual(change);
  expect(fixture.actions).toEqual([{ name: "library.tag.plan", params: { workspaceId, plan }, options: undefined }]);
});

it("keeps related-source unlinking and keyboard picker exclusion and identity", async () => {
  const fixture = host({ store_related: { manual: [sources[1]], cites: [], citedBy: [], versions: [] }, store_link_related: { affected: 1, entry }, store_sources: { items: sources, total: 2, nextOffset: null } });
  await render(<RelatedSources invoke={fixture.invoke} workspaceId={workspaceId} source={sources[0]} />);
  await act(async () => container.querySelector<HTMLButtonElement>('.kx-work-head')!.click());
  await click("Unlink");
  expect(fixture.calls.find(c => c.command === "store_link_related")?.args).toEqual({ a: "a", b: "b", linked: false });
  fixture.replies.store_related = { manual: [], cites: [], citedBy: [], versions: [] };
  await act(async () => libraryChanged()); await click("Add related…"); await advance(120);
  const options = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  expect(options.map(b => b.textContent)).toHaveLength(1);
  expect(options[0].textContent).toContain(sources[1].title);
  const input = document.querySelector<HTMLInputElement>('[aria-label="Find a source"]')!;
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(fixture.calls.filter(c => c.command === "store_link_related").at(-1)?.args).toEqual({ a: "a", b: "b", linked: true });
  expect(document.querySelector('[aria-label="Add a related source"]')).toBeNull();
});


it("keeps selection lookups on explicit ids and reports queued counts and failures", async () => {
  const fixture = host({ store_enrich: 2 }); await render(selection(fixture.invoke)); await click("Look up");
  expect(fixture.calls.find(c => c.command === "store_enrich")).toEqual({ command: "store_enrich", args: { ids }, workspace: workspaceId });
  expect(container.textContent).toContain("Looking up 2 sources in OpenAlex");
  fixture.replies.store_enrich = () => { throw Error("Lookup refused"); }; await click("Look up"); expect(container.textContent).toContain("Lookup refused");
});
