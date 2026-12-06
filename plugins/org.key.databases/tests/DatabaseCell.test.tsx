// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseCell } from "../ui/DatabaseCell";
import type { DatabaseColumn, DatabaseRow } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

const { open, toast } = vi.hoisted(() => ({ open: vi.fn(), toast: vi.fn() }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", () => ({ itemIcon: () => "note", openItemAt: open, toast }));
vi.mock("../ui/DatabaseRelationEditor", () => ({ DatabaseRelationEditor: ({ onSave }: { onSave: (v: unknown) => void }) => <button onClick={() => onSave([{ kind: "note", id: "n" }])}>Pick note</button> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
const row: DatabaseRow = { id: "r", rank: "A", subject: null, cells: {}, revision: 1, createdAt: 0, updatedAt: 0 };
const column = (type: string, config: unknown = {}): DatabaseColumn => ({ id: "c", name: "Field", type, config });
const invoke: Invoke = async <T,>() => null as T;
const keyboard = (target: Element, key: string, options: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...options }));
const setInput = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
async function render(type: string, value: unknown = null, config: unknown = {}, subject: DatabaseRow["subject"] = null) {
  const commit = vi.fn(async () => {}), move = vi.fn(), back = vi.fn();
  await act(async () => root.render(<DatabaseCell column={column(type, config)} row={{ ...row, subject, cells: { c: value } }} position={{ row: 0, column: 0 }} refs={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" onSelect={() => {}} onMove={move} onReturn={back} onCommit={commit} />));
  return { commit, move, back };
}

describe("database cells", () => {
  it("renders percent-checked rollups as read-only progress, including empty totals", async () => {
    const result = await render("rollup", { done: 2, total: 4 }, { fn: "percentChecked" });
    expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("50");
    expect(host.textContent).toContain("2 / 4");
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    expect(result.commit).not.toHaveBeenCalled();
    await render("rollup", { done: 0, total: 0 }, { fn: "percentChecked" });
    expect(host.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("0");
    expect(host.textContent).toContain("0 / 0");
  });
  it("indents a newly inserted empty title on Tab while preserving ordinary editor navigation", async () => {
    const indent = vi.fn(), move = vi.fn(), commit = vi.fn(async () => {});
    const renderNew = async () => {
      await act(async () => root.render(<DatabaseCell column={column("title")} row={row} position={{ row: 0, column: 0 }} refs={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" editOnMount onSelect={() => {}} onMove={move} onReturn={() => {}} onCommit={commit} onIndent={indent} />));
    };
    await renderNew();
    await act(async () => { keyboard(host.querySelector("input")!, "Tab"); });
    expect(indent).toHaveBeenCalledWith(false);
    expect(commit).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
    await act(async () => root.render(null));
    await renderNew();
    await act(async () => { const input = host.querySelector("input")!; setInput(input, "Task"); keyboard(input, "Tab"); });
    expect(commit).toHaveBeenCalledWith("Task");
    expect(move).toHaveBeenCalledWith("Tab", false);
    expect(indent).toHaveBeenCalledTimes(1);
  });
  it("starts on typing, commits text, cancels with Escape and moves with arrows", async () => {
    const { commit, move, back } = await render("text", "old");
    await act(async () => { keyboard(host.querySelector("button")!, "x"); });
    const input = host.querySelector("input")!;
    expect(input.value).toBe("x");
    await act(async () => { setInput(input, "new"); keyboard(input, "Enter"); });
    expect(commit).toHaveBeenCalledWith("new");
    expect(back).toHaveBeenCalled();
    await act(async () => { keyboard(host.querySelector("button")!, "ArrowRight"); });
    expect(move).toHaveBeenCalledWith("ArrowRight", false);
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    await act(async () => { keyboard(host.querySelector("input")!, "Escape"); });
    expect(commit).toHaveBeenCalledTimes(1);
  });
  it("commits typed numbers, checkboxes, select and multi-select values", async () => {
    let result = await render("number", 1);
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    await act(async () => { const input = host.querySelector("input")!; setInput(input, "2.5"); keyboard(input, "Tab"); });
    expect(result.commit).toHaveBeenCalledWith(2.5);
    expect(result.move).toHaveBeenCalledWith("Tab", false);
    result = await render("checkbox", false);
    await act(async () => { host.querySelector("button")!.click(); });
    expect(result.commit).toHaveBeenCalledWith(true);
    const config = { options: [{ id: "a", name: "Ready" }, { id: "b", name: "Done" }] };
    result = await render("select", null, config);
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    await act(async () => { document.body.querySelector<HTMLButtonElement>('[role="option"]')!.click(); });
    expect(result.commit).toHaveBeenCalledWith("a");
    result = await render("multiSelect", [], config);
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    await act(async () => { document.body.querySelector<HTMLButtonElement>('.key-db-cell-popup [role="option"]')!.click(); });
    await act(async () => { [...document.body.querySelectorAll<HTMLButtonElement>(".key-db-cell-popup button")].find(button => button.textContent === "Done" && button.getAttribute("role") !== "option")!.click(); });
    expect(result.commit).toHaveBeenCalledWith(["a"]);
  });
  it("uses a notice for invalid input and failed saves without exposing host errors", async () => {
    toast.mockClear();
    const commit = vi.fn().mockRejectedValue(new Error("internal database failure"));
    await act(async () => root.render(<DatabaseCell column={column("number")} row={row} position={{ row: 0, column: 0 }} refs={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" onSelect={() => {}} onMove={() => {}} onReturn={() => {}} onCommit={commit} />));
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    await act(async () => { const input = host.querySelector("input")!; setInput(input, "bad"); keyboard(input, "Enter"); });
    expect(toast).toHaveBeenCalledWith("Enter a valid number.");
    expect(commit).not.toHaveBeenCalled();
    await act(async () => { const input = host.querySelector("input")!; setInput(input, "2"); keyboard(input, "Enter"); });
    expect(toast).toHaveBeenCalledWith("Could not save this cell. Try again.");
    expect(host.textContent).not.toContain("internal database failure");
  });
  it("shows coloured options and creates an option from the filtered popover", async () => {
    const create = vi.fn(async () => {});
    const config = { options: [{ id: "a", name: "Ready", color: "green" }] };
    await act(async () => root.render(<DatabaseCell column={column("select", config)} row={{ ...row, cells: { c: "a" } }} position={{ row: 0, column: 0 }} refs={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" onSelect={() => {}} onMove={() => {}} onReturn={() => {}} onCommit={async () => {}} onCreateOption={create} />));
    expect(host.querySelector('.key-db-option-pill[data-color="green"]')?.textContent).toBe("Ready");
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Find Field option"]')!;
    await act(async () => { setInput(input, "Waiting"); });
    expect(document.body.querySelector('[role="option"]')).toBeNull();
    await act(async () => { [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Create “Waiting”")!.click(); });
    expect(create).toHaveBeenCalledWith("Waiting", ["a"]);
  });
  it("offers the relation editor and leaves lookup and bound titles read-only", async () => {
    let result = await render("relation", []);
    await act(async () => { keyboard(host.querySelector('[role="gridcell"]')!, "Enter"); });
    await act(async () => { [...document.body.querySelectorAll("button")].find(button => button.textContent === "Pick note")!.click(); });
    expect(result.commit).toHaveBeenCalledWith([{ kind: "note", id: "n" }]);
    result = await render("lookup", "Result");
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    expect(host.querySelector("input")).toBeNull();
    result = await render("title", "unused", {}, { kind: "note", id: "bound" });
    await act(async () => { keyboard(host.querySelector('[role="gridcell"]')!, "Enter"); });
    expect(host.querySelector("input")).toBeNull();
    expect(result.commit).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith({ kind: "note", id: "bound" }, "tab", undefined, "w", withDatabaseActions(invoke));
  });
  it("preserves a date-time offset when changing the date with the picker", async () => {
    const { commit } = await render("date", "2024-02-01T14:30:00+02:00");
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    await act(async () => {
      const picker = document.querySelector<HTMLInputElement>('input[aria-label="Field date picker"]')!;
      setInput(picker, "2024-02-10");
    });
    await act(async () => { keyboard(document.querySelector<HTMLInputElement>('input[aria-label="Edit Field"]')!, "Enter"); });
    expect(commit).toHaveBeenCalledWith("2024-02-10T14:30:00+02:00");
  });
  it("shows safe URL values as links and never links unsafe schemes", async () => {
    await render("url", "https://example.org/path");
    expect(host.querySelector<HTMLAnchorElement>("a")?.href).toBe("https://example.org/path");
    expect(host.querySelector<HTMLButtonElement>('button[aria-label="Edit Field"]')).not.toBeNull();
    await render("url", "javascript:alert(1)");
    expect(host.querySelector("a")).toBeNull();
    expect(host.textContent).toContain("javascript:alert(1)");
  });
  it("commits date ranges and URL values and leaves timestamps read-only", async () => {
    let result = await render("date", { start: "2024-01-01", end: "2024-01-02" });
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    await act(async () => {
      const inputs = document.querySelectorAll<HTMLInputElement>(".key-db-date-editor input");
      setInput(inputs[1], "2024-01-03");
      keyboard(inputs[1], "Enter");
    });
    expect(result.commit).toHaveBeenCalledWith({ start: "2024-01-01", end: "2024-01-03" });
    result = await render("url", "https://example.org");
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    await act(async () => { const input = host.querySelector("input")!; setInput(input, " "); keyboard(input, "Enter"); });
    expect(result.commit).toHaveBeenCalledWith(null);
    result = await render("createdAt", null);
    expect(host.querySelector("button")!.title).toBe(new Date(row.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    expect(host.querySelector("input")).toBeNull();
    expect(result.commit).not.toHaveBeenCalled();
  });
});

describe("F4b: text selected in a text cell", () => {
  it("draws the shared text/selection menu and runs an entry with the cell's selection", async () => {
    const { contributeMenu } = await import("../../../apps/key-office/apps/key/src/renderer/contributions/menus");
    const run = vi.fn();
    const off = contributeMenu("org.key.search", { menu: "text/selection", action: "test.look", title: "Look up", when: "text.surface == 'database'" }, { run, shortcut: false });
    await render("text", "working memory");
    await act(async () => { keyboard(host.querySelector("button")!, "Enter"); });
    const input = host.querySelector("input")!;
    expect(document.querySelector(".key-db-selection-menu")).toBeNull();
    await act(async () => { input.focus(); input.setSelectionRange(0, 7); input.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowLeft", shiftKey: true, bubbles: true })); });
    const look = [...document.querySelectorAll<HTMLButtonElement>(".key-db-selection-menu button")].find(b => b.textContent === "Look up")!;
    expect(look).toBeTruthy();
    await act(async () => { look.click(); });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ text: "working", surface: "database", workspaceId: "w" }));
    off();
  });
});
