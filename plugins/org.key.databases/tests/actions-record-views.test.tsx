// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WorkspaceContent, { type RecordItem } from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
// Record pages are the databases and library plugins' views.
import "../ui/index";
import "../../../apps/key-office/apps/key/src/renderer/plugins/library";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { legacyShellVerb } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
// Exercise the parent's revision-rebase callback; the real property editor has its own suite.
const property = vi.hoisted(() => ({ rename: undefined as undefined | ((name: string, newName: string) => Promise<unknown>) }));
vi.mock("../ui/RecordProperties", () => ({ RecordProperties: (props: { onRename?: typeof property.rename }) => { property.rename = props.onRename; return null; } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const workspaceId = "record-workspace", viewId = "record-view", projectId = "project";
const record: RecordItem = { id: "page", kind: "page", title: "Research", body: "Original body", revision: 4, properties: { Flag: false } };
const routes: Record<string, string> = { "library.project.list": "workspace_projects", "library.record.list": "workspace_records", "library.record.save": "workspace_save_record", "library.record.get": "workspace_record", "library.project.setMembership": "workspace_set_project_membership", "library.property.rename": "workspace_rename_attribute" };
function fixture() {
  const calls: { command: string; args: any; workspaceId?: string }[] = [], tabs: { name: string; payload: any }[] = [];
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  const replies: Record<string, unknown | ((args: any) => unknown)> = {
    workspace_projects: [{ id: projectId, name: "Thesis", folder: "/fixture/Thesis" }], workspace_set_project_membership: null,
    workspace_save_record: (args: any) => ({ ...record, ...args, id: args.id || "created", revision: (args.expectedRevision ?? 0) + 1 }),
    workspace_records: (args: any) => Array.from({ length: args.offset ? 1 : 100 }, (_, i) => ({ ...record, id: `page-${args.offset + i}`, title: `Page ${args.offset + i}` })),
  };
  const dispatch: Invoke = async <T,>(command: string, args: Record<string, unknown> = {}, ws?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspaceId: ws });
    if (!Object.hasOwn(replies, command)) throw Error(`Unexpected record command ${command}`);
    const reply = replies[command]; return (typeof reply === "function" ? await reply(args) : structuredClone(reply)) as T;
  };
  const invoke: Invoke = (command, args, ws) => {
    if (Object.values(routes).includes(command)) throw Error(`Legacy record control call ${command}`);
    return dispatch(command, args, ws);
  };
  (window as unknown as { key: unknown }).key = {
    invoke, workspaces: async () => [{ id: workspaceId, name: "Research", root: "/fixture" }],
    tabAction: async (name: string, payload: unknown) => { tabs.push({ name, payload: structuredClone(payload) }); },
    on: (name: string, callback: (...args: any[]) => void) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(callback); return () => listeners.get(name)?.delete(callback); },
    actionWindowId: () => 7,
    action: <T,>(name: string, params: Record<string, unknown>) => { if (name.startsWith("ui.")) { const [verb, payload] = legacyShellVerb(name, params); tabs.push({ name: verb, payload: structuredClone(payload) }); return Promise.resolve(null as T); } expect(params.workspaceId).toBe(workspaceId); expect(routes[name]).toBeDefined(); const { workspaceId: ws, ...args } = params; return dispatch<T>(routes[name], args, ws as string); },
  };
  const view = (item = record, visible = true) => <WorkspaceContent viewId={viewId} spec={{ section: "record", workspaceId, projectId, record: item }} visible={visible} tabs={{ tabs: [], activeTabId: "tab", activeViewId: viewId }} />;
  return { calls, tabs, replies, view, emit: (name: string, ...args: any[]) => listeners.get(name)?.forEach(callback => callback(...args)) };
}
let root: Root, container: HTMLDivElement;
beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} }); vi.useFakeTimers(); container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });
async function render(view: React.ReactNode) { await act(async () => root.render(view)); }
async function input(label: string, value: string) {
  const el = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!; expect(el).toBeTruthy();
  await act(async () => { Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function click(text: string) { const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text); expect(button, text).toBeDefined(); await act(async () => button!.click()); }

it("keeps exact revision-fenced page saves, content notifications and new-page project membership", async () => {
  const f = fixture(); await render(f.view({ ...record, id: "", revision: 0 }));
  await input("Page title", "A new page"); await input("Page content", "Unicode evidence 🪶"); await click("Save changes");
  expect(f.calls.find(c => c.command === "workspace_save_record")).toEqual({ command: "workspace_save_record", workspaceId, args: { id: null, kind: "page", title: "A new page", body: "Unicode evidence 🪶", properties: { Flag: false }, expectedRevision: null } });
  expect(f.calls.find(c => c.command === "workspace_set_project_membership")).toEqual({ command: "workspace_set_project_membership", workspaceId, args: { projectId, recordId: "created", present: true } });
  expect(f.tabs).toContainEqual({ name: "content-saved", payload: { viewId, recordId: "created" } });
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved");
  await input("Page title", "Second revision"); await click("Save changes");
  expect(f.calls.filter(c => c.command === "workspace_save_record").at(-1)?.args.expectedRevision).toBe(1);
});

it("retains edits made during a save and uses the returned revision on the next save", async () => {
  const f = fixture(); let finish!: (value: unknown) => void;
  f.replies.workspace_save_record = () => new Promise(resolve => { finish = resolve; });
  await render(f.view()); await input("Page title", "First"); await click("Save changes");
  await input("Page title", "Second");
  await act(async () => finish({ ...record, title: "First", revision: 5 }));
  expect(container.querySelector<HTMLInputElement>('[aria-label="Page title"]')?.value).toBe("Second");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Unsaved changes");
  expect(f.tabs).toContainEqual({ name: "content-state", payload: { viewId, dirty: true, title: "Second", recordId: record.id } });
  f.replies.workspace_save_record = (args: any) => ({ ...record, ...args, revision: 6 });
  await click("Save changes");
  expect(f.calls.filter(c => c.command === "workspace_save_record").at(-1)?.args).toMatchObject({ title: "Second", expectedRevision: 5 });
});

it("keeps failed saves dirty, retries and scopes add/remove project controls", async () => {
  const f = fixture(); await render(f.view()); await input("Page content", "Changed body");
  f.replies.workspace_save_record = () => { throw Error("Changed elsewhere"); }; await click("Save changes");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Changed elsewhere");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Unsaved changes");
  expect(f.tabs.some(t => t.name === "content-saved")).toBe(false);
  f.replies.workspace_save_record = (args: any) => ({ ...record, ...args, revision: 5 }); await click("Save changes");
  await click("Add"); await click("Remove");
  expect(f.calls.filter(c => c.command === "workspace_set_project_membership").map(c => c.args)).toEqual([{ projectId, recordId: record.id, present: true }, { projectId, recordId: record.id, present: false }]);
  expect(f.calls.every(c => c.workspaceId === workspaceId)).toBe(true);
});

it("preserves legacy saved-view paging, selection and inactive-view read suppression", async () => {
  const f = fixture(), database = { ...record, id: "saved-view", kind: "database", body: "", properties: { view: { query: "term" } } };
  await render(f.view(database, false)); expect(f.calls).toEqual([]);
  await render(f.view(database));
  await act(async () => vi.advanceTimersByTime(249)); expect(f.calls.some(c => c.command === "workspace_records")).toBe(false);
  await act(async () => vi.advanceTimersByTime(1));
  expect(f.calls.find(c => c.command === "workspace_records")).toEqual({ command: "workspace_records", workspaceId, args: { projectId, query: "term", limit: 100, offset: 0 } });
  await click("Load next 100 records");
  expect(f.calls.filter(c => c.command === "workspace_records").at(-1)?.args.offset).toBe(100);
  expect(container.textContent).toContain("101 matching items in 101 loaded records");
  await click("Page 100");
  expect(f.tabs).toContainEqual({ name: "open-content", payload: { section: "record", projectId, record: expect.objectContaining({ id: "page-100" }), workspaceId } });
});

it("rebases only the property's own revision and refuses unrelated changes without saving the draft", async () => {
  const f = fixture();
  f.replies.workspace_rename_attribute = { attribute: { name: "Status", type: "text" } };
  f.replies.workspace_record = { ...record, revision: 5, properties: { Status: false } };
  await render(f.view()); await input("Page title", "Local draft");
  await act(async () => { await property.rename!("Flag", "Status"); });
  expect(f.calls.find(c => c.command === "workspace_record")).toEqual({ command: "workspace_record", workspaceId, args: { id: record.id } });
  await click("Save changes");
  expect(f.calls.find(c => c.command === "workspace_save_record")?.args).toMatchObject({ title: "Local draft", expectedRevision: 5, properties: { Status: false } });
  await input("Page title", "Unrelated edits remain");
  f.replies.workspace_record = { ...record, revision: 8, properties: { Other: false } };
  await act(async () => { await expect(property.rename!("Status", "Other")).rejects.toThrow("this item also changed elsewhere"); });
  expect(f.calls.filter(c => c.command === "workspace_save_record")).toHaveLength(1);
  expect(container.querySelector<HTMLInputElement>('[aria-label="Page title"]')?.value).toBe("Unrelated edits remain");
});
