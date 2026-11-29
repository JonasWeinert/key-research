// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseRowPeek } from "./DatabaseRowPeek";
import type { DatabaseClient } from "./database-client";
import type { Invoke } from "./library-api";
vi.mock("./GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./note-sources", () => ({ noteSources: () => ({ searchSources: async () => [], resolveSource: async () => undefined, onOpenSource: () => {}, searchItems: async () => [], onOpenItem: () => {} }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("loads row properties and embeds the note editor, saving the body through apply", async () => {
  const writes: unknown[] = [];
  const row = { id: "r", databaseId: "db", rank: "A", subject: null, cells: { title: "Row title", status: "Ready" }, body: "Hello", revision: 1, createdAt: 0, updatedAt: 0 };
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_row") return row as T;
    if (command === "store_database_window") return { revision: 1, rows: [row], total: 1, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_apply") { writes.push(args?.ops); return { revision: 2, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const client = { databaseId: "db", revision: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "status", name: "Status", type: "text", config: {} }], views: [] }, apply: vi.fn() } as unknown as DatabaseClient;
  const close = vi.fn();
  await act(async () => { root.render(<DatabaseRowPeek client={client} rowId="r" index={0} spec={{}} invoke={invoke} workspaceId="w" onClose={close} />); });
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
    if (command === "store_database_window") return { revision: 1, rows: [row], total: 1, groups: [], resolvedRefs: [] } as T;
    if (command === "store_database_apply") { writes.push(args?.ops); return { revision: 2, rows: [], deletedRowIds: [], entry: null } as T; }
    throw Error(command);
  };
  const client = { databaseId: "db", revision: 1, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }], views: [] } } as unknown as DatabaseClient;
  await act(async () => { root.render(<DatabaseRowPeek client={client} rowId="r" index={0} spec={{}} invoke={invoke} workspaceId="w" onClose={() => {}} />); });
  await vi.waitFor(() => expect(host.querySelector(".ProseMirror")).not.toBeNull());
  const editor = (host.querySelector(".ProseMirror") as HTMLElement & { editor: Editor }).editor;
  await act(async () => { editor.commands.insertContentAt(editor.state.doc.firstChild!.nodeSize - 1, " after"); });
  await act(async () => { root.render(null); });
  await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0));
  expect(writes.at(-1)).toEqual([{ type: "setBody", rowId: "r", body: "Before after" }]);
});
