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
        return { revision: 1, rows: [{ id: "row", rank: "A", subject: null, cells: { title: "A row" }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], total: 1, groups: [], resolvedRefs: [] } as T;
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
  it("uses the subject title for a bound row in a target database", async () => {
    const invoke: Invoke = async <T,>(command: string) => {
      if (command === "store_database_open") return { revision: 1, rowCount: 1, schema: { titleColumn: "title", columns: [], views: [] } } as T;
      if (command === "store_database_window") return { revision: 1, rows: [{ id: "row", subject: { kind: "source", id: "s" }, cells: { title: "Old title" } }], total: 1, groups: [], resolvedRefs: [{ kind: "source", id: "s", title: "Current title", exists: true }] } as T;
      throw Error(command);
    };
    await act(async () => {
      root.render(<DatabaseRelationEditor column={{ ...column, config: { targetDatabase: "target" } }} value={[]} invoke={invoke} workspaceId="w" onSave={() => {}} onCancel={() => {}} onMove={() => {}} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(document.querySelector(".ne-menu")?.textContent).toContain("Current title");
    expect(document.querySelector(".ne-menu")?.textContent).not.toContain("Old title");
  });
  it("preserves row anchors from title search and excludes them for subjects", async () => {
    search.mockResolvedValue([]);
    const invoke: Invoke = async <T,>(command: string) => {
      if (command === "store_find") return { titles: [{ id: "db", title: "Task row", detail: "Tasks", anchor: "row:r1" }, { id: "page", title: "Whole page" }] } as T;
      throw Error(command);
    };
    const save = vi.fn();
    const props = { column: { ...column, config: { kinds: ["record"] } }, value: [], invoke, workspaceId: "w", onSave: save, onCancel: () => {}, onMove: () => {} };
    await act(async () => {
      root.render(<DatabaseRelationEditor {...props} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const suggestion = [...document.querySelectorAll<HTMLButtonElement>(".ne-menu-item")].find(button => button.textContent?.includes("Task row"));
    expect(suggestion).toBeDefined();
    await act(async () => suggestion!.click());
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Done")!.click());
    expect(save).toHaveBeenCalledWith([{ kind: "record", id: "db", anchor: "row:r1" }]);
    await act(async () => {
      root.render(<DatabaseRelationEditor {...props} allowAnchors={false} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(document.querySelector(".ne-menu")?.textContent).not.toContain("Task row");
    expect(document.querySelector(".ne-menu")?.textContent).toContain("Whole page");
  });
  it("excludes anchored items when selecting row subjects", async () => {
    search.mockResolvedValue([{ kind: "note", id: "n", title: "Whole note" }, { kind: "note", id: "n", title: "Section", anchor: "heading:a" }]);
    const invoke: Invoke = async <T,>() => null as T;
    await act(async () => {
      root.render(<DatabaseRelationEditor column={column} value={[]} invoke={invoke} workspaceId="w" allowAnchors={false} onSave={() => {}} onCancel={() => {}} onMove={() => {}} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(search).toHaveBeenCalledWith(invoke, "w", "", ["note"], 60);
    expect(document.querySelector(".ne-menu")?.textContent).toContain("Whole note");
    expect(document.querySelector(".ne-menu")?.textContent).not.toContain("Section");
  });
  it("includes workspace records through the existing title search", async () => {
    search.mockResolvedValue([]);
    const invoke: Invoke = async <T,>(command: string) => {
      if (command === "store_find") return { titles: [{ id: "p", title: "Workspace page" }] } as T;
      throw Error(command);
    };
    const save = vi.fn();
    await act(async () => {
      root.render(<DatabaseRelationEditor column={{ ...column, config: { kinds: ["record"] } }} value={[]} invoke={invoke} workspaceId="w" allowAnchors={false} onSave={save} onCancel={() => {}} onMove={() => {}} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const suggestion = [...document.querySelectorAll<HTMLButtonElement>(".ne-menu-item")].find(button => button.textContent?.includes("Workspace page"));
    expect(suggestion).toBeDefined();
    await act(async () => suggestion!.click());
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Done")!.click());
    expect(save).toHaveBeenCalledWith([{ kind: "record", id: "p" }]);
  });
});
