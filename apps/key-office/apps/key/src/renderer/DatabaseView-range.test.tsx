// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseView } from "./DatabaseView";
import { rangeGroupKey } from "./database-range-model";

const virtual = vi.hoisted(() => ({ indices: [0, 1], count: 0 }));
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => {
    virtual.count = count;
    return {
      getVirtualItems: () => virtual.indices.map(index => ({ index, key: index, start: index * 34 })),
      getTotalSize: () => count * 34,
      scrollToIndex: () => {}, measure: () => {},
    };
  },
}));
class Observer { observe() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", Observer);
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });

const state = { layout: "table" as const, columns: [], sorts: [] };
const props = {
  rowId: (row: { id: string }) => row.id,
  state, onChange: () => {},
  columns: [{ id: "title", label: "Title", width: 160, render: (row: { id: string }) => row.id }],
  label: "Rows", isSelected: () => false, isFocused: () => false,
  onPointer: () => {}, onOpen: () => {}, renderListRow: () => null, renderCard: () => null,
};

describe("range-backed database view", () => {
  it("virtualizes a host-sized view without materializing missing rows", async () => {
    const requested: number[] = [];
    const range = { total: 50_000, rowAt: (index: number) => { requested.push(index); return index === 45_000 ? { id: "loaded row" } : undefined; } };
    const onRange = vi.fn();
    virtual.indices = [45_000, 45_001];
    await act(async () => root.render(<DatabaseView {...props} rows={[]} range={range} onRange={onRange} />));
    expect(virtual.count).toBe(50_000);
    expect(requested).toEqual([45_000, 45_001]);
    expect(host.textContent).toContain("loaded row");
    expect(onRange).toHaveBeenLastCalledWith(45_000, 45_001);
  });
  it("keeps array-backed views working", async () => {
    virtual.indices = [0, 1];
    await act(async () => root.render(<DatabaseView {...props} rows={[{ id: "a" }, { id: "b" }]} />));
    expect(virtual.count).toBe(2);
    expect(host.textContent).toContain("a");
    expect(host.textContent).toContain("b");
  });
  it("keeps column controls visible for an empty host-backed table", async () => {
    virtual.indices = [];
    await act(async () => root.render(<DatabaseView {...props} rows={[]} range={{ total: 0, rowAt: () => undefined }} empty={<p>No rows</p>} />));
    expect(host.textContent).toContain("No rows");
    expect(host.querySelector('[role="columnheader"]')).not.toBeNull();
  });
  it("places host-provided group headers without materializing rows", async () => {
    virtual.indices = [0, 1, 2, 3];
    const onRange = vi.fn();
    const groups = [{ value: "Ready", count: 2, offset: 0 }, { value: "Done", count: 1, offset: 2 }];
    await act(async () => root.render(<DatabaseView {...props} rows={[]} range={{ total: 3, groups, rowAt: index => ({ id: `row-${index}` }) }} onRange={onRange} />));
    expect(virtual.count).toBe(5);
    expect(host.textContent).toContain("Ready");
    expect(host.textContent).toContain("Done");
    expect(host.textContent).toContain("row-1");
    expect(onRange).toHaveBeenLastCalledWith(0, 2);
  });
  it("collapses group rows, reports disjoint ranges, and toggles accessible headers", async () => {
    const groups = [{ value: "First", count: 1, offset: 0 }, { value: "Hidden", count: 49_998, offset: 1 }, { value: "Last", count: 1, offset: 49_999 }];
    const onRanges = vi.fn();
    const toggle = vi.fn();
    virtual.indices = [0, 1, 2, 3, 4];
    await act(async () => root.render(<DatabaseView {...props} rows={[]} range={{ total: 50_000, groups, collapsedGroups: new Set([rangeGroupKey("Hidden")]), onToggleGroup: toggle, rowAt: index => ({ id: `row-${index}` }) }} onRanges={onRanges} />));
    expect(virtual.count).toBe(5);
    expect(onRanges).toHaveBeenLastCalledWith([{ offset: 0, count: 1 }, { offset: 49_999, count: 1 }]);
    const button = [...host.querySelectorAll("button")].find(element => element.textContent?.includes("Hidden"));
    expect(button?.getAttribute("aria-expanded")).toBe("false");
    expect(button?.textContent).toContain("49998");
    await act(async () => button?.click());
    expect(toggle).toHaveBeenCalledWith(groups[1]);
  });
  it("keeps list rows virtual and attaches selection and context interactions", async () => {
    virtual.indices = [0, 1];
    const pointer = vi.fn(), menu = vi.fn(), open = vi.fn(), onRange = vi.fn();
    await act(async () => root.render(<DatabaseView {...props} state={{ ...state, layout: "list" }} rows={[]}
      range={{ total: 50_000, rowAt: index => ({ id: `row-${index}` }) }} managedListRows
      onPointer={pointer} onRowContextMenu={menu} onOpen={open} onRange={onRange}
      renderListRow={row => <span>{row.id}</span>} tableFooter={<button>New</button>} />));
    const row = host.querySelector('[role="option"]')!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(pointer.mock.calls[0][0]).toEqual({ id: "row-0" });
    expect(menu.mock.calls[0][0]).toEqual({ id: "row-0" });
    expect(open.mock.calls[0][0]).toEqual({ id: "row-0" });
    expect(onRange).toHaveBeenLastCalledWith(0, 1);
    expect(host.textContent).toContain("New");
  });
  it("virtualizes gallery cards by grid row and applies card dimensions", async () => {
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(520);
    try {
      virtual.indices = [0, 1];
      const onRange = vi.fn();
      await act(async () => root.render(<DatabaseView {...props} state={{ ...state, layout: "grid" }} rows={[]}
        range={{ total: 50_000, rowAt: index => ({ id: `row-${index}` }) }}
        cardSize={{ minWidth: 220, height: 200 }} renderCard={row => row.id} onRange={onRange} />));
      expect(virtual.count).toBe(25_000);
      expect(onRange).toHaveBeenLastCalledWith(0, 3);
      expect(host.querySelectorAll('.kx-db-card')).toHaveLength(4);
      expect((host.querySelector('.kx-db-grid-row') as HTMLElement).style.height).toBe("180px");
    } finally { width.mockRestore(); }
  });

});
