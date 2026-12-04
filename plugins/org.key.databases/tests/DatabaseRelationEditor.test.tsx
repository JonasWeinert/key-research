// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseRelationEditor, relationSaveOrder } from "../ui/DatabaseRelationEditor";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
import { INBOX_ROUTES, typedHost } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";

vi.stubGlobal("React", React);
HTMLElement.prototype.scrollIntoView = () => {};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
const column = { id: "c", name: "Links", type: "relation", config: { kinds: ["note"] } };
const tick = () => new Promise(resolve => setTimeout(resolve, 80));
const titles = (list: { kind: string; id: string; title: string; anchor?: string; detail?: string }[]) => ({ titles: list, text: [], meaning: [], pending: false, semantic: false, counts: {}, all: list.length });
const rows = () => [...document.querySelectorAll<HTMLElement>(".key-link-picker-row")];
const row = (text: string) => rows().find(item => item.textContent?.includes(text));
const button = (text: string) => [...host.querySelectorAll("button")].find(item => item.textContent === text)!;
const key = (target: Element, init: KeyboardEventInit) => target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
const field = () => host.querySelector<HTMLInputElement>(".key-link-picker input")!;

async function render(props: Partial<React.ComponentProps<typeof DatabaseRelationEditor>> & { invoke: Invoke }) {
  const save = vi.fn(), cancel = vi.fn(), move = vi.fn();
  // Search everywhere runs through its typed action (legacy store_find is refused).
  await act(async () => {
    root.render(<DatabaseRelationEditor column={column} value={[]} workspaceId="w" onSave={save} onCancel={cancel} onMove={move} {...props} invoke={withDatabaseActions(typedHost(props.invoke, INBOX_ROUTES))} />);
  });
  // Effects run when act ends; the search answers after that.
  await act(async () => { await tick(); });
  return { save, cancel, move };
}

describe("relation editor on Key's search", () => {
  it("searches only the column's kinds, titles only, and saves what is chosen", async () => {
    const calls: Record<string, unknown>[] = [];
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_find") { calls.push(args!); return titles([{ kind: "note", id: "n1", title: "A note" }]) as T; }
      throw Error(command);
    };
    const { save } = await render({ invoke });
    expect(calls[0]).toMatchObject({ kinds: ["note"], titlesOnly: true, phase: "titles" });
    await act(async () => row("A note")!.click());
    await act(async () => button("Done").click());
    expect(save).toHaveBeenCalledWith([{ kind: "note", id: "n1" }]);
  });

  it("offers a target database's rows by their bound subject's current title", async () => {
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_database_suggestions") {
        expect(args?.databaseId).toBe("target");
        return { titleColumn: "title", window: { revision: 1, rows: [
          { id: "row", subject: null, cells: { title: "A row" } },
          { id: "bound", subject: { kind: "source", id: "s" }, cells: { title: "Old title" } },
        ], total: 2, groups: [], resolvedRefs: [{ kind: "source", id: "s", title: "Current title", exists: true }] } } as T;
      }
      throw Error(command);
    };
    const { save } = await render({ invoke, column: { ...column, config: { targetDatabase: "target", kinds: ["record"] } } });
    expect(host.textContent).toContain("Current title");
    expect(host.textContent).not.toContain("Old title");
    await act(async () => row("A row")!.click());
    await act(async () => button("Done").click());
    expect(save).toHaveBeenCalledWith([{ kind: "record", id: "target", anchor: "row:row" }]);
  });

  it("keeps row anchors when allowed and leaves anchored items out for subjects", async () => {
    const invoke: Invoke = async <T,>(command: string) => {
      if (command === "store_find") return titles([{ kind: "record", id: "db", title: "Task row", detail: "Tasks", anchor: "row:r1" }, { kind: "record", id: "page", title: "Whole page" }]) as T;
      throw Error(command);
    };
    const record = { ...column, config: { kinds: ["record"] } };
    const { save } = await render({ invoke, column: record });
    await act(async () => row("Task row")!.click());
    await act(async () => button("Done").click());
    expect(save).toHaveBeenCalledWith([{ kind: "record", id: "db", anchor: "row:r1" }]);
    await render({ invoke, column: record, allowAnchors: false });
    expect(row("Task row")).toBeUndefined();
    expect(row("Whole page")).toBeDefined();
  });

  // Bug: an existing link stored with `anchor: null` and the same item picked again (no
  // anchor) were compared with ===, so the cell saved the item twice.
  it("does not duplicate an existing link whose anchor is null", async () => {
    const invoke: Invoke = async <T,>(command: string) => {
      if (command === "store_find") return titles([{ kind: "note", id: "n1", title: "A note" }]) as T;
      throw Error(command);
    };
    const { save } = await render({ invoke, value: [{ kind: "note", id: "n1", anchor: null }], refs: [{ kind: "note", id: "n1", title: "A note", exists: true }] });
    expect(row("A note")!.getAttribute("aria-selected")).toBe("true");
    expect(relationSaveOrder([{ kind: "note", id: "n1", anchor: null }], [{ kind: "note", id: "n1" }], [])).toEqual([{ kind: "note", id: "n1" }]);
    await act(async () => button("Done").click());
    expect(save).toHaveBeenCalledWith([{ kind: "note", id: "n1" }]);
  });

  // Bug: picking an item that was already chosen did nothing; it now takes it out.
  it("toggles a chosen result off again", async () => {
    const invoke: Invoke = async <T,>(command: string) => {
      if (command === "store_find") return titles([{ kind: "note", id: "n1", title: "A note" }, { kind: "note", id: "n2", title: "Other" }]) as T;
      throw Error(command);
    };
    const { save } = await render({ invoke, value: [{ kind: "note", id: "n1" }] });
    await act(async () => row("A note")!.click());
    await act(async () => row("Other")!.click());
    await act(async () => button("Done").click());
    expect(save).toHaveBeenCalledWith([{ kind: "note", id: "n2" }]);
  });

  it("is keyboard first: arrows and return choose, backspace takes out, ⌘↩ saves, esc cancels, tab moves on", async () => {
    const invoke: Invoke = async <T,>(command: string) => {
      if (command === "store_find") return titles([{ kind: "note", id: "a", title: "Alpha" }, { kind: "note", id: "b", title: "Beta" }]) as T;
      throw Error(command);
    };
    const { save, cancel } = await render({ invoke });
    expect(document.activeElement).toBe(field());
    await act(async () => { key(field(), { key: "Enter" }); });
    await act(async () => { key(field(), { key: "ArrowDown" }); });
    await act(async () => { key(field(), { key: "Enter" }); });
    expect(host.querySelectorAll(".key-link-chip").length).toBe(2);
    await act(async () => { key(field(), { key: "Backspace" }); });
    expect(host.querySelectorAll(".key-link-chip").length).toBe(1);
    await act(async () => { key(field(), { key: "Enter", metaKey: true }); await tick(); });
    expect(save).toHaveBeenLastCalledWith([{ kind: "note", id: "a" }]);
    const tabbed = await render({ invoke });
    await act(async () => { key(field(), { key: "Tab", shiftKey: true }); await tick(); });
    expect(tabbed.move).toHaveBeenCalledWith(true);
    const again = await render({ invoke });
    await act(async () => { key(field(), { key: "Escape" }); });
    expect(again.cancel).toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("creates a new row in the target database from the query", async () => {
    const applied: unknown[] = [];
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_database_suggestions") return { titleColumn: "title", window: { revision: 1, rows: [], total: 0, groups: [], resolvedRefs: [] } } as T;
      if (command === "store_database_open") return { schema: { columns: [], titleColumn: "name", views: [] }, revision: 4, rowCount: 0 } as T;
      if (command === "store_database_rank_between") return "M" as T;
      if (command === "store_database_apply") { applied.push(args); return { revision: 5, rows: [], deletedRowIds: [], entry: null } as T; }
      throw Error(command);
    };
    const { save } = await render({ invoke, column: { ...column, config: { targetDatabase: "target" } } });
    await act(async () => { const input = field(); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; setter.call(input, "Fresh"); input.dispatchEvent(new Event("input", { bubbles: true })); await tick(); });
    await act(async () => { row("New row “Fresh”")!.click(); await tick(); });
    expect(applied[0]).toMatchObject({ databaseId: "target", baseRevision: 4, ops: [{ type: "addRow", rank: "M", cells: { name: "Fresh" } }] });
    await act(async () => { button("Done").click(); await tick(); });
    expect(save.mock.calls[0][0][0]).toMatchObject({ kind: "record", id: "target" });
  });

  it("retries a failed save without losing links fetched before the failure", async () => {
    const refs = Array.from({ length: 113 }, (_, i) => ({ kind: "note", id: `r${i}` }));
    const offsets: number[] = [];
    let fail = true;
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_find") return titles([]) as T;
      if (command !== "store_database_cell_refs") throw Error(command);
      const offset = Number(args?.offset);
      offsets.push(offset);
      if (offset === 108 && fail) { fail = false; throw Error("Unavailable"); }
      return { refs: refs.slice(offset, offset + 50), resolvedRefs: [], total: refs.length } as T;
    };
    const { save } = await render({ invoke, cell: { databaseId: "db", rowId: "row" }, value: { refs: refs.slice(0, 8), more: 105 } });
    // One page shown with "+105 more"; the save pages through the rest.
    await act(async () => button("+105 more").click());
    expect(offsets).toEqual([8]);
    expect(host.textContent).toContain("+55 more");
    // The save fetches the pages never shown; the last one fails, so nothing is saved.
    await act(async () => button("Done").click());
    expect(offsets).toEqual([8, 58, 108]);
    expect(save).not.toHaveBeenCalled();
    expect(host.textContent).toContain("+55 more");
    // Done again: the pages shown before the failure are kept, the unseen ones fetched afresh.
    await act(async () => button("Done").click());
    expect(offsets).toEqual([8, 58, 108, 58, 108]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(refs);
  });

  it("adds all that match, as the host decides, and saves them with Done in one step", async () => {
    const asked: Record<string, unknown>[] = [];
    const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
      if (command === "store_find") return titles(args?.text ? [{ kind: "note", id: "n1", title: "Malaria one" }, { kind: "note", id: "n2", title: "Malaria two" }] : []) as T;
      if (command === "store_database_link_matching") {
        asked.push(args!);
        // More than the picker lists: every match, decided by the host.
        const refs = [{ kind: "note", id: "n1" }, { kind: "note", id: "n2" }, { kind: "note", id: "n3" }];
        return { refs, resolvedRefs: refs.map((ref, i) => ({ ...ref, title: `Malaria ${i + 1}`, exists: true })), added: 3, capped: false, applied: null } as T;
      }
      throw Error(command);
    };
    const { save } = await render({ invoke, cell: { databaseId: "db", rowId: "r" }, value: [{ kind: "note", id: "n0" }], refs: [{ kind: "note", id: "n0", title: "Kept", exists: true }] });
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; set.call(field(), "malaria"); field().dispatchEvent(new Event("input", { bubbles: true })); await tick(); });
    const all = row("Add all that match “malaria”");
    expect(all).toBeTruthy();
    await act(async () => { all!.click(); await tick(); });
    expect(asked).toEqual([{ databaseId: "db", rowId: "r", columnId: "c", search: "malaria" }]);
    expect(field().value).toBe("");
    expect(host.textContent).toContain("Malaria 3");
    await act(async () => button("Done").click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith([{ kind: "note", id: "n0" }, { kind: "note", id: "n1" }, { kind: "note", id: "n2" }, { kind: "note", id: "n3" }]);
  });

  it("offers no add-all where there is no cell to add to", async () => {
    const invoke: Invoke = async <T,>(command: string) => {
      if (command === "store_find") return titles([{ kind: "note", id: "n1", title: "Malaria one" }, { kind: "note", id: "n2", title: "Malaria two" }]) as T;
      throw Error(command);
    };
    await render({ invoke });
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; set.call(field(), "malaria"); field().dispatchEvent(new Event("input", { bubbles: true })); await tick(); });
    expect(row("Malaria one")).toBeTruthy();
    expect(row("Add all that match")).toBeUndefined();
  });

  it("draws the kinds as overflow tabs that keep every kind reachable", async () => {
    const invoke: Invoke = async <T,>(command: string) => {
      if (command === "store_find") return titles([]) as T;
      throw Error(command);
    };
    await render({ invoke, column: { ...column, config: {} } });
    const tabs = [...host.querySelectorAll<HTMLElement>(".key-link-picker-kinds [role=tab]")];
    expect(tabs.map(tab => tab.textContent)).toEqual(["All", "Sources", "Notes", "Pages and rows", "Canvases", "Files", "People", "Journals", "Topics", "Tags", "Collections"]);
    expect(host.querySelector(".key-link-picker-kinds .kui-otabs-more")).toBeTruthy();
    await act(async () => tabs.at(-1)!.click());
    expect(host.querySelector(".key-link-picker-kinds [aria-selected=true]")?.textContent).toBe("Collections");
  });

  it("keeps links on pages it never loaded", () => {
    expect(relationSaveOrder([{ kind: "note", id: "a" }, { kind: "note", id: "b" }], [{ kind: "note", id: "b" }, { kind: "tag", id: "x" }], [{ kind: "note", id: "c" }]))
      .toEqual([{ kind: "note", id: "b" }, { kind: "note", id: "c" }, { kind: "tag", id: "x" }]);
  });
});
