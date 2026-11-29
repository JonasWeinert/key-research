// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseView } from "./DatabaseView";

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
});
