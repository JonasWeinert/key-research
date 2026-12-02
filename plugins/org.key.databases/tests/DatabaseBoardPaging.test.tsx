// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DatabaseBoard } from "../ui/DatabaseBoard";
import type { DatabaseClient, DatabaseWindowRow } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: ({ count }: { count: number }) => ({ getVirtualItems: () => Array.from({ length: count }, (_, index) => ({ index, key: index, start: index * 80 })), getTotalSize: () => count * 80, measureElement: () => {} }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
it("preserves refs beyond the preview when moving a relation board card", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const refs = Array.from({ length: 12 }, (_, i) => ({ kind: "record", id: `ref-${i}` }));
  const row: DatabaseWindowRow = { id: "r", rank: "A", subject: null, cells: { title: "Row", links: { refs: refs.slice(0, 8), more: 4 } }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false };
  const groups = [{ key: "a", value: refs[0], count: 1, offset: 0 }, { key: "b", value: refs[11], count: 0, offset: 1 }];
  const reads: string[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_window") return { revision: 1, rows: args?.group === "b" ? [] : [row], groups, total: args?.group === "b" ? 0 : 1, resolvedRefs: [] } as T;
    if (command === "store_database_row") { reads.push(String(args?.rowId)); return { ...row, databaseId: "db", body: "", cells: { title: "Row", links: refs } } as T; }
    throw Error(command);
  };
  const apply = vi.fn(async () => ({ revision: 2, rows: [], deletedRowIds: [], entry: null }));
  const client = { databaseId: "db", revision: 1, apply, schema: { titleColumn: "title", columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "links", name: "Links", type: "relation", config: {} }] } } as unknown as DatabaseClient;
  const error = vi.fn();
  try {
    await act(async () => root.render(<DatabaseBoard client={client} invoke={withDatabaseActions(invoke)} workspaceId="w" spec={{}} options={{ groupColumn: "links", hiddenGroups: [], collapsedGroups: [], properties: [] }} nested={false} focused on={() => () => {}} onOptions={() => {}} onConfigure={() => {}} onOpen={() => {}} onError={error} />));
    const card = host.querySelector(".key-db-board-card")!;
    const target = [...host.querySelectorAll(".key-db-board-column")].find(column => column.textContent?.includes("ref-11"))!;
    const drag = (type: string) => { const event = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(event, "dataTransfer", { value: { setData() {}, effectAllowed: "" } }); return event; };
    await act(async () => { card.dispatchEvent(drag("dragstart")); target.dispatchEvent(drag("drop")); });
    expect(error).not.toHaveBeenCalled();
    expect(reads).toEqual(["r"]);
    expect(apply).toHaveBeenCalledWith([{ type: "setCell", rowId: "r", columnId: "links", value: [refs[11], ...refs.filter(ref => ref.id !== "ref-11")] }]);
  } finally { await act(async () => root.unmount()); host.remove(); }
});
