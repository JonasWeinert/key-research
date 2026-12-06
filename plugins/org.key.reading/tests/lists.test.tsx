// @vitest-environment jsdom
// Reading lists and the Progress column (roadmap L3), in the renderer: the library's Progress
// column (pages seen of the page count, sortable), the Reading lists view (a tab per list, the
// list in its order, Alt+↑/↓ and Move up/down as the keyboard's drag, Sort presets) and the item
// menu's Add to reading list…. The lists are the plugin's Rust actions, faked here.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

const shown = vi.hoisted(() => ({ menus: [] as { entries: ({ label: string; run: () => unknown } | "-")[] }[] }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-ui", async (original) => ({
  ...(await original<object>()),
  showMenu: (request: { entries: ({ label: string; run: () => unknown } | "-")[] }) => shown.menus.push(request),
}));

import { ReadingListsView } from "../ui/lists-ui";
import { moved, progressText, resetLists } from "../ui/lists-model";
import { ProgressCell } from "../ui/progress-cell";
import { SOURCE_SORTS, progressPercent, useSourceColumns } from "../../org.key.library/ui/library-columns";
import { contributedMenu, runEntry } from "../../../apps/key-office/apps/key/src/renderer/contributions/menus";
import { itemWhenContext, type ItemMenuContext } from "../../../apps/key-office/apps/key/src/renderer/item-menu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const workspaceId = "w1";
const invoke = (async () => null) as unknown as Invoke;
type Item = { id: string; title: string };
const sources: Record<string, Item & { year: number; pagesRead: number; pageCount: number }> = {
  a: { id: "a", title: "Alpha", year: 2001, pagesRead: 4, pageCount: 10 },
  b: { id: "b", title: "Beta", year: 2020, pagesRead: 0, pageCount: 8 },
  c: { id: "c", title: "Gamma", year: 2010, pagesRead: 2, pageCount: 2 },
};
let lists: { id: string; name: string; items: string[] }[];
const calls: { name: string; params: Record<string, unknown> }[] = [];
const view = (id: string) => {
  const list = lists.find((l) => l.id === id)!;
  return {
    id,
    name: list.name,
    items: list.items.map((s) => ({ ...sources[s], creators: [{ family: s.toUpperCase() }], status: "unread", progress: sources[s].pagesRead / sources[s].pageCount, citations: 0, addedAt: 0 })),
  };
};

let root: Root, container: HTMLDivElement;
beforeAll(async () => {
  (window as unknown as { key: unknown }).key = { on: () => () => {}, actionWindowId: () => 1, action: async () => null };
  await import("../../../apps/key-office/apps/key/src/renderer/plugin-index");
});
beforeEach(() => {
  lists = [
    { id: "l1", name: "Thesis", items: ["a", "b", "c"] },
    { id: "l2", name: "Weekend", items: ["c"] },
  ];
  calls.length = 0;
  shown.menus.length = 0;
  resetLists();
  (window as unknown as { key: unknown }).key = {
    on: () => () => {},
    actionWindowId: () => 1,
    action: async (name: string, params: Record<string, unknown>) => {
      calls.push(structuredClone({ name, params }));
      expect(params.workspaceId).toBe(workspaceId);
      const id = params.id as string;
      switch (name) {
        case "reading.list.list":
          return { lists: lists.map((l) => ({ id: l.id, name: l.name, count: l.items.length })) };
        case "reading.list.get":
          return view(id);
        case "reading.list.reorder": {
          const list = lists.find((l) => l.id === id)!;
          if (params.items) list.items = params.items as string[];
          if (params.preset === "year") list.items.sort((x, y) => sources[y].year - sources[x].year);
          return view(id);
        }
        case "reading.list.add": {
          const list = lists.find((l) => l.id === id)!;
          const fresh = (params.items as string[]).filter((s) => !list.items.includes(s));
          list.items.push(...fresh);
          return { added: fresh.length, list: view(id) };
        }
        case "reading.list.remove": {
          const list = lists.find((l) => l.id === id)!;
          list.items = list.items.filter((s) => !(params.items as string[]).includes(s));
          return { removed: 1, list: view(id) };
        }
        default:
          return null;
      }
    },
  };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
const order = () => [...container.querySelectorAll('[role="option"] .kx-rlist-title')].map((e) => e.textContent);
const key = (el: Element, init: KeyboardEventInit) => act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));
const button = (name: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === name || b.textContent?.trim() === name)!;

it("shows reading progress as pages seen of the page count, and sorts by it", async () => {
  expect(progressText(4, 10)).toBe("4 of 10 pages · 40%");
  expect(progressText(12, 10)).toBe("10 of 10 pages · 100%");
  expect(progressText(3, null)).toBe("");
  expect(progressPercent({ pagesRead: 1, pageCount: 4 })).toBe("25%");
  expect(SOURCE_SORTS).toContainEqual(["progress", "Reading progress"]);
  await act(async () => root.render(<ProgressCell pagesRead={4} pageCount={10} />));
  expect(container.textContent).toBe("40%");
  expect(container.querySelector('[aria-label="Reading progress: 4 of 10 pages · 40%"]')).not.toBeNull();
  await act(async () => root.render(<ProgressCell pagesRead={4} pageCount={null} />));
  expect(container.textContent).toBe("");

  function Cell() {
    const columns = useSourceColumns({ definitions: [], collections: [], onCommit: () => {}, onEditProperty: () => {} });
    const column = columns.find((c) => c.id === "progress")!;
    return (
      <div data-sort={column.sortField} data-hidden={String(column.hidden)}>
        {column.render({ id: "a", title: "A", pagesRead: 3, pageCount: 4 } as never)}
      </div>
    );
  }
  await act(async () => root.render(<Cell />));
  const cell = container.querySelector("[data-sort]")!;
  expect(cell.getAttribute("data-sort")).toBe("progress");
  expect(cell.getAttribute("data-hidden")).toBe("true");
  expect(cell.textContent).toBe("75%");
  expect(moved(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
});

it("shows each list in its own order and reorders it from the keyboard", async () => {
  const opened: string[] = [];
  await act(async () => root.render(<ReadingListsView invoke={invoke} workspaceId={workspaceId} onOpen={(id) => opened.push(id)} />));
  await settle();
  await settle();
  const tabs = [...container.querySelectorAll('[role="tab"]')];
  expect(tabs.map((t) => t.textContent)).toEqual(["Thesis3", "Weekend1"]);
  expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  expect(order()).toEqual(["Alpha", "Beta", "Gamma"]);
  const listbox = container.querySelector('[role="listbox"]')!;
  expect(listbox.getAttribute("aria-label")).toBe("Thesis, in reading order");
  expect(container.querySelector('[role="option"]')?.getAttribute("aria-posinset")).toBe("1");
  expect(container.querySelector(".kx-rlist-progress")?.textContent).toBe("40%");

  // ↓ selects Beta; Alt+↑ moves it to the top and saves the whole order.
  await key(listbox, { key: "ArrowDown" });
  expect(listbox.getAttribute("aria-activedescendant")).toBe("kx-rlist-l1-1");
  await key(listbox, { key: "ArrowUp", altKey: true });
  await settle();
  expect(order()).toEqual(["Beta", "Alpha", "Gamma"]);
  expect(calls.find((c) => c.name === "reading.list.reorder")?.params).toEqual({ workspaceId, id: "l1", items: ["b", "a", "c"] });
  expect(listbox.getAttribute("aria-activedescendant")).toBe("kx-rlist-l1-0");

  // The buttons do the same for the selected source.
  await act(async () => button("Move down").click());
  await settle();
  expect(order()).toEqual(["Alpha", "Beta", "Gamma"]);
  expect(button("Move up").disabled).toBe(false);

  // Enter opens it.
  await key(listbox, { key: "Enter" });
  expect(opened).toEqual(["b"]);

  // A sort preset reorders the list once, in Rust.
  await act(async () => button("Sort list").click());
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === "Year")!.click());
  await settle();
  expect(calls.filter((c) => c.name === "reading.list.reorder").at(-1)?.params).toEqual({ workspaceId, id: "l1", preset: "year" });
  expect(order()).toEqual(["Beta", "Gamma", "Alpha"]);

  // The other list keeps its own order.
  await act(async () => (tabs[1] as HTMLButtonElement).click());
  await settle();
  expect(order()).toEqual(["Gamma"]);
});

it("offers Add to reading list… on sources, with each list and New list…", async () => {
  const cx: ItemMenuContext = { items: [{ item: { kind: "source", id: "b" }, title: "Beta" }], workspaceId, invoke };
  const entry = contributedMenu("item/context", itemWhenContext(cx)).find((e) => e.data.action === "reading-list-add");
  expect(entry?.data.title).toBe("Add to reading list…");
  expect(contributedMenu("item/context", itemWhenContext({ ...cx, items: [{ item: { kind: "note", id: "n" }, title: "N" }] })).some((e) => e.data.action === "reading-list-add")).toBe(false);
  await act(async () => void (await runEntry(entry!, cx)));
  const menu = shown.menus.at(-1)!;
  expect(menu.entries.map((e) => (e === "-" ? "-" : e.label))).toEqual(["Thesis", "Weekend", "-", "New list…"]);
  await act(async () => void (await (menu.entries[1] as { run: () => unknown }).run()));
  await settle();
  expect(calls.find((c) => c.name === "reading.list.add")?.params).toEqual({ workspaceId, id: "l2", items: ["b"] });
  expect(lists[1].items).toEqual(["c", "b"]);
});
