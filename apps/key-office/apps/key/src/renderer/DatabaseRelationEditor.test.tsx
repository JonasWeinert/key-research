// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseRelationEditor } from "./DatabaseRelationEditor";
import type { Invoke } from "./library-api";
import { withDatabaseActions } from "./database-specimen-actions";
import { INBOX_ROUTES, typedHost } from "./test-action-host";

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
      root.render(<DatabaseRelationEditor column={column} value={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onCancel={() => {}} onMove={() => {}} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(search).toHaveBeenCalledWith(withDatabaseActions(invoke), "w", "", ["note"], 12);
    const suggestion = [...document.querySelectorAll<HTMLButtonElement>(".ne-menu-item")].find(button => button.textContent?.includes("A note"));
    expect(suggestion).toBeDefined();
    await act(async () => suggestion!.click());
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Done")!.click());
    expect(save).toHaveBeenCalledWith([{ kind: "note", id: "n1" }]);
  });
  it("offers row anchors from a configured target database", async () => {
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_database_suggestions") {
        expect(args?.databaseId).toBe("target");
        expect(args?.search).toBe("");
        return { titleColumn: "title", window: { revision: 1, rows: [{ id: "row", rank: "A", subject: null, cells: { title: "A row" }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }], total: 1, groups: [], resolvedRefs: [] } } as T;
      }
      throw new Error(command);
    };
    const save = vi.fn();
    await act(async () => {
      root.render(<DatabaseRelationEditor column={{ ...column, config: { targetDatabase: "target", kinds: ["record"] } }} value={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onCancel={() => {}} onMove={() => {}} />);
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
      if (command === "store_database_suggestions") return { titleColumn: "title", window: { revision: 1, rows: [{ id: "row", subject: { kind: "source", id: "s" }, cells: { title: "Old title" } }], total: 1, groups: [], resolvedRefs: [{ kind: "source", id: "s", title: "Current title", exists: true }] } } as T;
      throw Error(command);
    };
    await act(async () => {
      root.render(<DatabaseRelationEditor column={{ ...column, config: { targetDatabase: "target" } }} value={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={() => {}} onCancel={() => {}} onMove={() => {}} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(document.querySelector(".ne-menu")?.textContent).toContain("Current title");
    expect(document.querySelector(".ne-menu")?.textContent).not.toContain("Old title");
  });
  it("preserves row anchors from title search and excludes them for subjects", async () => {
    search.mockResolvedValue([]);
    // Search everywhere through its typed action (legacy store_find refused unless B1_LEGACY).
    const invoke: Invoke = typedHost(async <T,>(command: string) => {
      if (command === "store_find") return { titles: [{ id: "db", title: "Task row", detail: "Tasks", anchor: "row:r1" }, { id: "page", title: "Whole page" }] } as T;
      throw Error(command);
    }, INBOX_ROUTES);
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
      root.render(<DatabaseRelationEditor column={column} value={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" allowAnchors={false} onSave={() => {}} onCancel={() => {}} onMove={() => {}} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(search).toHaveBeenCalledWith(withDatabaseActions(invoke), "w", "", ["note"], 60);
    expect(document.querySelector(".ne-menu")?.textContent).toContain("Whole note");
    expect(document.querySelector(".ne-menu")?.textContent).not.toContain("Section");
  });
  it("includes workspace records through the existing title search", async () => {
    search.mockResolvedValue([]);
    // Search everywhere through its typed action (legacy store_find refused unless B1_LEGACY).
    const invoke: Invoke = typedHost(async <T,>(command: string) => {
      if (command === "store_find") return { titles: [{ id: "p", title: "Workspace page" }] } as T;
      throw Error(command);
    }, INBOX_ROUTES);
    const save = vi.fn();
    await act(async () => {
      root.render(<DatabaseRelationEditor column={{ ...column, config: { kinds: ["record"] } }} value={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" allowAnchors={false} onSave={save} onCancel={() => {}} onMove={() => {}} />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    const suggestion = [...document.querySelectorAll<HTMLButtonElement>(".ne-menu-item")].find(button => button.textContent?.includes("Workspace page"));
    expect(suggestion).toBeDefined();
    await act(async () => suggestion!.click());
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Done")!.click());
    expect(save).toHaveBeenCalledWith([{ kind: "record", id: "p" }]);
  });
});

it("pages selected refs and saves removals while preserving unread refs", async () => {
  search.mockResolvedValue([]);
  const refs = Array.from({ length: 63 }, (_, i) => ({ kind: "note", id: `r${i}` }));
  const offsets: number[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command !== "store_database_cell_refs") throw Error(command);
    expect(args).toEqual({ databaseId: "db", rowId: "row", columnId: "c", offset: expect.any(Number), limit: 50 });
    const offset = Number(args?.offset); offsets.push(offset);
    return { refs: refs.slice(offset, offset + 50), resolvedRefs: refs.slice(offset, offset + 50).map(ref => ({ ...ref, title: `Label ${ref.id}`, exists: true })), total: refs.length } as T;
  };
  const save = vi.fn();
  await act(async () => root.render(<DatabaseRelationEditor cell={{ databaseId: "db", rowId: "row" }} column={column} value={{ refs: refs.slice(0, 8), more: 55 }} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onCancel={() => {}} onMove={() => {}} />));
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "+55 more")!.click());
  expect(host.textContent).toContain("Label r8");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove Label r8"]')!.click());
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Done")!.click());
  expect(offsets).toEqual([8, 58]);
  expect(save).toHaveBeenCalledWith(refs.filter(ref => ref.id !== "r8"));
});

it("retries a failed save without losing refs fetched before the failure", async () => {
  search.mockResolvedValue([]);
  const refs = Array.from({ length: 63 }, (_, i) => ({ kind: "note", id: `r${i}` }));
  const offsets: number[] = [];
  let fail = true;
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command !== "store_database_cell_refs") throw Error(command);
    const offset = Number(args?.offset); offsets.push(offset);
    if (offset === 58 && fail) { fail = false; throw Error("Unavailable"); }
    return { refs: refs.slice(offset, offset + 50), resolvedRefs: [], total: 63 } as T;
  };
  const save = vi.fn();
  await act(async () => root.render(<DatabaseRelationEditor cell={{ databaseId: "db", rowId: "row" }} column={column} value={{ refs: refs.slice(0, 8), more: 55 }} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onCancel={() => {}} onMove={() => {}} />));
  const done = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Done")!;
  await act(async () => done().click());
  expect(save).not.toHaveBeenCalled();
  await act(async () => done().click());
  expect(offsets).toEqual([8, 58, 8, 58]);
  expect(save).toHaveBeenCalledWith(refs);
});

it("keeps stored order and avoids duplicates when adding an unread selection", async () => {
  search.mockResolvedValue([{ kind: "note", id: "r10", title: "Linked later" }, { kind: "note", id: "new", title: "New note" }]);
  const refs = Array.from({ length: 12 }, (_, i) => ({ kind: "note", id: `r${i}` }));
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command === "store_database_cell_refs") return { refs: refs.slice(Number(args?.offset)), resolvedRefs: [], total: 12 } as T;
    throw Error(command);
  };
  const save = vi.fn();
  await act(async () => { root.render(<DatabaseRelationEditor cell={{ databaseId: "db", rowId: "row" }} column={column} value={{ refs: refs.slice(0, 8), more: 4 }} invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onCancel={() => {}} onMove={() => {}} />); await new Promise(resolve => setTimeout(resolve, 0)); });
  const select = (title: string) => [...document.querySelectorAll<HTMLButtonElement>(".ne-menu-item")].find(button => button.textContent?.includes(title))!;
  await act(async () => select("Linked later").click());
  await act(async () => select("New note").click());
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Done")!.click());
  expect(save).toHaveBeenCalledWith([...refs, { kind: "note", id: "new" }]);
});
