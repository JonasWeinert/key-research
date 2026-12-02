// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { DatabaseRowPeek } from "../ui/DatabaseRowPeek";
import type { DatabaseClient } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
function windowRow(row: { databaseId: string; body: string; [key: string]: unknown }) { const { databaseId, body, ...rest } = row; return rest; }
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children, presentation }: { children: ReactNode; presentation: string }) => <div data-presentation={presentation}>{children}</div> }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/note-sources", () => ({ noteSources: () => ({ searchSources: async () => [], resolveSource: async () => undefined, onOpenSource: () => {}, searchItems: async () => [], onOpenItem: () => {} }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The body is drawn by org.key.notes's editor, through its seam, as in the app.
beforeAll(async () => {
  await import("../../org.key.notes/ui/index");
  await (await import("../../org.key.notes/ui/note-editor")).loadNoteEditor();
});
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("shows the resolved parent row as a breadcrumb", async () => {
  const row = { id: "child", databaseId: "db", rank: "A", subject: null, cells: { title: "Child" }, body: "", revision: 1, createdAt: 0, updatedAt: 0 };
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_row") return row as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ ...windowRow(row), parentId: "parent", depth: 1, childCount: 0, childDone: 0, context: false }], total: 1, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_resolve") { expect(args?.refs).toEqual([{ kind: "record", id: "db", anchor: "row:parent" }]); return [{ kind: "record", id: "db", anchor: "row:parent", title: "Tasks", anchorLabel: "Parent task", exists: true }] as T; }
    throw Error(command);
  };
  const client = { databaseId: "db", revision: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [] } } as unknown as DatabaseClient;
  await act(async () => { root.render(<DatabaseRowPeek client={client} rowId="child" index={0} total={1} onNavigate={async () => {}} spec={{ nested: true }} invoke={withDatabaseActions(invoke)} workspaceId="w" onClose={() => {}} />); });
  await vi.waitFor(() => expect(host.querySelector('nav[aria-label="Parent row"]')?.textContent).toContain("Parent task"));
});
it("loads row properties and embeds the note editor, saving the body through apply", async () => {
  const writes: unknown[] = [];
  const row = { id: "r", databaseId: "db", rank: "A", subject: null, cells: { title: "Row title", status: "Ready" }, body: "Hello", revision: 1, createdAt: 0, updatedAt: 0 };
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_row") return row as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ ...windowRow(row), parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], total: 1, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_apply") { writes.push(args?.ops); return { revision: 2, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const client = { databaseId: "db", revision: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "status", name: "Status", type: "text", config: {} }], views: [] }, apply: vi.fn() } as unknown as DatabaseClient;
  const close = vi.fn();
  await act(async () => { root.render(<DatabaseRowPeek client={client} rowId="r" index={0} total={1} onNavigate={async () => {}} spec={{}} invoke={withDatabaseActions(invoke)} workspaceId="w" onClose={close} />); });
  await vi.waitFor(() => expect(host.querySelector(".ProseMirror")).not.toBeNull());
  expect(host.textContent).toContain("Row title");
  expect(host.textContent).toContain("Ready");
  const editor = (host.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;
  await act(async () => { editor.commands.insertContentAt(editor.state.doc.firstChild!.nodeSize - 1, " world"); editor.commands.blur(); });
  await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0));
  expect(writes.at(-1)).toEqual([{ type: "setBody", rowId: "r", body: "Hello world" }]);
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Close")!.click(); });
  expect(close).toHaveBeenCalled();
});
it("saves the editor's final flush even when the peek unmounts", async () => {
  const writes: unknown[] = [];
  const row = { id: "r", databaseId: "db", rank: "A", subject: null, cells: { title: "Row" }, body: "Before", revision: 1, createdAt: 0, updatedAt: 0 };
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_row") return row as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ ...windowRow(row), parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], total: 1, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_apply") { writes.push(args?.ops); return { revision: 2, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const client = { databaseId: "db", revision: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [] } } as unknown as DatabaseClient;
  await act(async () => { root.render(<DatabaseRowPeek client={client} rowId="r" index={0} total={1} onNavigate={async () => {}} spec={{}} invoke={withDatabaseActions(invoke)} workspaceId="w" onClose={() => {}} />); });
  await vi.waitFor(() => expect(host.querySelector(".ProseMirror")).not.toBeNull());
  const editor = (host.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;
  await act(async () => { editor.commands.insertContentAt(editor.state.doc.firstChild!.nodeSize - 1, " after"); });
  await act(async () => { root.render(null); });
  await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0));
  expect(writes.at(-1)).toEqual([{ type: "setBody", rowId: "r", body: "Before after" }]);
});

it("waits for the final body save before navigating and keeps the row open on failure", async () => {
  let finish!: () => void;
  let fail = true;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const writes: string[] = [];
  const row = { id: "r", databaseId: "db", rank: "A", subject: null, cells: { title: "Row" }, body: "Before", revision: 1, createdAt: 0, updatedAt: 0 };
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_row") return row as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ ...windowRow(row), parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], total: 3, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_apply") { writes.push(String((args!.ops as { body: string }[])[0].body)); await pending; if (fail) throw Error("save failed"); return { revision: 2 } as T; }
    throw Error(command);
  };
  const client = { databaseId: "db", revision: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [] } } as unknown as DatabaseClient;
  const navigate = vi.fn(async () => {});
  await act(async () => { root.render(<DatabaseRowPeek client={client} rowId="r" index={1} total={3} onNavigate={navigate} spec={{}} invoke={withDatabaseActions(invoke)} workspaceId="w" onClose={() => {}} />); });
  await vi.waitFor(() => expect(host.querySelector(".ProseMirror")).not.toBeNull());
  expect(host.querySelector('[data-presentation="sheet"]')).not.toBeNull();
  const editor = (host.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;
  await act(async () => { editor.view.dom.focus(); editor.commands.insertContentAt(editor.state.doc.firstChild!.nodeSize - 1, " after"); });
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Next row"]')!.click(); });
  expect(navigate).not.toHaveBeenCalled();
  await act(async () => { finish(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(navigate).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Row");
  fail = false;
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Next row"]')!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(navigate).toHaveBeenCalledWith(1);
  expect(writes.at(-1)).toBe("Before after");
});

it("rolls back overlapping failed edits to the last confirmed cell value", async () => {
  const row = { id: "r", databaseId: "db", rank: "A", subject: null, cells: { title: "Row", done: false }, body: "", revision: 1, createdAt: 0, updatedAt: 0 };
  const invoke: Invoke = async <T,>(command: string) => {
    if (command === "store_database_row") return row as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ ...windowRow(row), parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], total: 1, groups: [], resolvedRefs: [] } as T;
    throw Error(command);
  };
  const failures: ((error: Error) => void)[] = [];
  const apply = vi.fn(() => new Promise((_resolve, reject) => failures.push(reject)));
  const client = { databaseId: "db", revision: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "done", name: "Done", type: "checkbox", config: {} }], views: [] }, apply } as unknown as DatabaseClient;
  await act(async () => { root.render(<DatabaseRowPeek client={client} rowId="r" index={0} total={1} onNavigate={async () => {}} spec={{}} invoke={withDatabaseActions(invoke)} workspaceId="w" onClose={() => {}} />); });
  await vi.waitFor(() => expect(host.querySelector('[role="checkbox"]')).not.toBeNull());
  const checkbox = () => host.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
  await act(async () => checkbox().click());
  expect(checkbox().getAttribute("aria-checked")).toBe("true");
  await act(async () => checkbox().click());
  expect(checkbox().getAttribute("aria-checked")).toBe("false");
  await act(async () => { failures[0](Error("first failed")); await Promise.resolve(); });
  expect(checkbox().getAttribute("aria-checked")).toBe("false");
  await act(async () => { failures[1](Error("second failed")); await Promise.resolve(); });
  expect(checkbox().getAttribute("aria-checked")).toBe("false");
});

it("refreshes bound titles on background changes without replacing the open body", async () => {
  let title = "Before", body = "Local body";
  const row = () => ({ id: "r", databaseId: "db", rank: "A", subject: { kind: "source", id: "s" }, cells: { title: "stale" }, body, revision: 1, createdAt: 0, updatedAt: 0, parentId: null });
  const invoke: Invoke = async <T,>(command: string) => {
    if (command === "store_database_row") return row() as T;
    if (command === "store_database_window") return { revision: 1, rows: [{ ...windowRow(row()), depth: 0, childCount: 0, childDone: 0, context: false }], total: 1, groups: [], resolvedRefs: [{ kind: "source", id: "s", title, exists: true }] } as T;
    if (command === "store_database_resolve") return [{ kind: "source", id: "s", title, exists: true }] as T;
    throw Error(command);
  };
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const on = (event: string, callback: (value: unknown) => void) => { const callbacks = listeners.get(event) ?? new Set(); callbacks.add(callback); listeners.set(event, callbacks); return () => { callbacks.delete(callback); }; };
  const client = { databaseId: "db", revision: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [] }, whenSettled: async () => {} } as unknown as DatabaseClient;
  await act(async () => { root.render(<DatabaseRowPeek client={client} rowId="r" index={0} total={1} onNavigate={async () => {}} spec={{}} invoke={withDatabaseActions(invoke)} on={on} workspaceId="w" onClose={() => {}} />); });
  await vi.waitFor(() => expect(host.querySelector("h2")?.textContent).toBe("Before"));
  title = "After"; body = "Different remote body";
  await act(async () => { listeners.get("library-sources-changed")?.forEach(callback => callback({ workspaceId: "w" })); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(host.querySelector("h2")?.textContent).toBe("After");
  expect(host.querySelector(".ProseMirror")?.textContent).toContain("Local body");
  expect(host.querySelector(".ProseMirror")?.textContent).not.toContain("Different remote body");
});

it("previews and pages full-row relations even when the row is outside the view", async () => {
  const links = Array.from({ length: 12 }, (_, i) => ({ kind: "note", id: `note-${i}` }));
  const row = { id: "r", databaseId: "db", rank: "A", subject: null, cells: { title: "Row", links }, body: "", revision: 1, createdAt: 0, updatedAt: 0 };
  const pages: number[] = [];
  let resolved = 0;
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_row") return row as T;
    if (command === "store_database_window") return { revision: 1, rows: [], total: 0, groups: [], resolvedRefs: [] } as T;
    // The row page resolves the eight previewed links; the picker resolves later pages it shows.
    if (command === "store_database_resolve") { if (!resolved++) expect((args?.refs as unknown[]).length).toBe(8); return (args?.refs as { kind: string; id: string }[]).map(ref => ({ ...ref, title: ref.id, exists: true })) as T; }
    if (command === "store_database_cell_refs") { pages.push(Number(args?.offset)); return { refs: links.slice(Number(args?.offset)), resolvedRefs: [], total: 12 } as T; }
    throw Error(command);
  };
  const apply = vi.fn(async () => ({ rows: [] }));
  const client = { databaseId: "db", schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "links", name: "Links", type: "relation", config: {} }], views: [] }, apply } as unknown as DatabaseClient;
  await act(async () => root.render(<DatabaseRowPeek client={client} rowId="r" index={0} total={1} spec={{ hiddenColumns: ["links"] }} invoke={withDatabaseActions(invoke)} workspaceId="w" onClose={() => {}} onNavigate={async () => {}} />));
  await vi.waitFor(() => expect(host.textContent).toContain("+4 more"));
  expect(host.textContent).not.toContain("note-8");
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "+4 more")!.click());
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>(".key-db-relation-editor button")].find(button => button.textContent === "+4 more")!.click());
  expect(pages).toEqual([8]);
  await vi.waitFor(() => expect(document.querySelector(".key-db-relation-editor")?.textContent).toContain("note-11"));
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>(".key-db-relation-editor button")].find(button => button.textContent === "Done")!.click());
  expect(apply).toHaveBeenCalledWith([{ type: "setCell", rowId: "r", columnId: "links", value: links }]);
});
