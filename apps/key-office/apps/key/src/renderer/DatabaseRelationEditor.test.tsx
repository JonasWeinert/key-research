// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseRelationEditor } from "./DatabaseRelationEditor";
import type { Invoke } from "./library-api";

const search = vi.hoisted(() => vi.fn());
vi.mock("./item-links", () => ({ linkTargets: search, targetRef: (item: { id: string; kind: "note"; title: string }) => ({ id: item.id, itemKind: item.kind, title: item.title }) }));
vi.stubGlobal("React", React);
HTMLElement.prototype.scrollIntoView = () => {};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); search.mockReset(); });
const column = { id: "c", name: "Links", type: "relation", config: { kinds: ["note"] } };

describe("relation cell picker", () => {
  it("uses the note picker results and restricts kinds", async () => {
    search.mockResolvedValue([{ kind: "note", id: "n1", title: "A note" }]);
    const invoke: Invoke = async <T,>() => null as T;
    const save = vi.fn();
    await act(async () => {
      root.render(<DatabaseRelationEditor column={column} value={[]} invoke={invoke} workspaceId="w" onSave={save} onCancel={() => {}} onMove={() => {}} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(search).toHaveBeenCalledWith(invoke, "w", "", ["note"], 12);
    const suggestion = [...document.querySelectorAll<HTMLButtonElement>(".ne-menu-item")].find(button => button.textContent?.includes("A note"));
    expect(suggestion).toBeDefined();
    await act(async () => suggestion!.click());
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Done")!.click());
    expect(save).toHaveBeenCalledWith([{ kind: "note", id: "n1" }]);
  });
  it("offers row anchors from a configured target database", async () => {
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_database_open") return { revision: 1, rowCount: 1, schema: { titleColumn: "title", columns: [], views: [] } } as T;
      if (command === "store_database_window") {
        expect(args?.databaseId).toBe("target");
        return { revision: 1, rows: [{ id: "row", cells: { title: "A row" } }], total: 1, groups: [], resolvedRefs: [] } as T;
      }
      throw new Error(command);
    };
    const save = vi.fn();
    await act(async () => {
      root.render(<DatabaseRelationEditor column={{ ...column, config: { targetDatabase: "target", kinds: ["record"] } }} value={[]} invoke={invoke} workspaceId="w" onSave={save} onCancel={() => {}} onMove={() => {}} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const suggestion = [...document.querySelectorAll<HTMLButtonElement>(".ne-menu-item")].find(button => button.textContent?.includes("A row"));
    expect(suggestion).toBeDefined();
    await act(async () => suggestion!.click());
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Done")!.click());
    expect(save).toHaveBeenCalledWith([{ kind: "record", id: "target", anchor: "row:row" }]);
  });
});
