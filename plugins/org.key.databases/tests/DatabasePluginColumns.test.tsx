// @vitest-environment jsdom
// Plugins' column types (the shell's `columnTypes` point): listed in the column type menu,
// drawn and edited in cells by the plugin's binding, quiet read-only text while it is off.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatabaseCell } from "../ui/DatabaseCell";
import { DatabaseColumnTypeMenu } from "../ui/DatabaseColumnTypeMenu";
import { cellEditable, displayCell } from "../ui/database-cell-model";
import { pluginFieldColumn, pluginFieldText } from "../ui/database-plugin-fields";
import { columnTypeFor, columnTypes, contributeColumnType, pluginColumnConfig, pluginCellText, type ColumnEditorContext } from "../../../apps/key-office/apps/key/src/renderer/contributions/column-types";
import type { DatabaseColumn, DatabaseRow } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", () => ({ itemIcon: () => "note", openItemAt: vi.fn(), toast: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
const undo: (() => void)[] = [];
afterEach(async () => {
  await act(async () => root.render(null));
  undo.splice(0).forEach((fn) => fn());
  document.querySelectorAll(".key-db-cell-popup").forEach((el) => el.remove());
});

const PLUGIN = "com.example.replications";
const type = { plugin: PLUGIN, id: "replication", title: "Replication", icon: "check", value: { type: "object", properties: { state: { type: "string" }, score: { type: "number" } } }, sortPath: "$.score" };
const column: DatabaseColumn = { id: "c", name: "Replication", type: "plugin", config: pluginColumnConfig(type) };
const row: DatabaseRow = { id: "r", rank: "A", subject: null, cells: { c: { state: "ok", score: 3 } }, revision: 1, createdAt: 0, updatedAt: 0 };
const invoke: Invoke = async <T,>() => null as T;

async function renderCell() {
  const commit = vi.fn(async () => {}), back = vi.fn();
  await act(async () => root.render(<DatabaseCell column={column} row={row} position={{ row: 0, column: 0 }} refs={[]} invoke={withDatabaseActions(invoke)} workspaceId="w" databaseId="db" onSelect={() => {}} onMove={() => {}} onReturn={back} onCommit={commit} />));
  return { commit, back };
}

describe("plugin column types", () => {
  it("keys contributions by plugin and type and finds the binding a column's config names", () => {
    expect(columnTypeFor(column.config)).toBeUndefined();
    undo.push(contributeColumnType(PLUGIN, type, { cell: () => null }));
    expect(columnTypes.all().map((c) => c.owner)).toEqual([PLUGIN]);
    expect(columnTypeFor(column.config)?.data.title).toBe("Replication");
    expect(columnTypeFor({ plugin: PLUGIN, type: "other" })).toBeUndefined();
    expect(pluginColumnConfig(type)).toEqual({ plugin: PLUGIN, type: "replication", title: "Replication", value: type.value, sortPath: "$.score" });
    expect(pluginCellText({ state: "ok", score: 3 }, column.config)).toBe("3");
    expect(pluginCellText({ a: 1 }, {})).toBe('{"a":1}');
    expect(displayCell(column, row)).toBe("3");
  });

  it("lists contributed types after Key's own and creates a plugin column from one", async () => {
    undo.push(contributeColumnType(PLUGIN, type, { cell: () => null }));
    const choose = vi.fn();
    await act(async () => root.render(<DatabaseColumnTypeMenu x={10} y={10} onChoose={choose} onClose={() => {}} />));
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.querySelector(".kx-menu-heading")?.textContent).toBe("Plugins");
    const items = [...menu.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent?.trim());
    expect(items.at(-1)).toBe("Replication");
    expect(items.indexOf("Text")).toBeLessThan(items.indexOf("Replication"));
    await act(async () => { ([...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].at(-1))!.click(); });
    expect(choose).toHaveBeenCalledWith("plugin", pluginColumnConfig(type));
  });

  it("shows no Plugins heading when no plugin contributes a type", async () => {
    await act(async () => root.render(<DatabaseColumnTypeMenu x={10} y={10} onChoose={() => {}} onClose={() => {}} />));
    expect(document.querySelector('[role="menu"] .kx-menu-heading')).toBeNull();
  });

  it("draws a cell with the plugin's binding and commits through its editor", async () => {
    let editor: ColumnEditorContext | undefined;
    undo.push(contributeColumnType(PLUGIN, type, {
      cell: (cx) => <b data-testid="cell">{`${(cx.value as { state: string }).state} in ${cx.databaseId}/${cx.rowId}/${cx.columnId}`}</b>,
      editor: (cx) => { editor = cx; return <button data-testid="editor" onClick={() => cx.commit({ state: "failed", score: 1 })}>Fail</button>; },
    }));
    const { commit, back } = await renderCell();
    expect(host.querySelector('[data-testid="cell"]')?.textContent).toBe("ok in db/r/c");
    const cell = host.querySelector<HTMLElement>(".key-db-plugin-cell")!;
    expect(cell.getAttribute("aria-label")).toBe("Replication: 3");
    await act(async () => { cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(editor?.value).toEqual({ state: "ok", score: 3 });
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="editor"]')!.click(); });
    expect(commit).toHaveBeenCalledWith({ state: "failed", score: 1 });
    expect(back).toHaveBeenCalled();
    expect(document.querySelector('[data-testid="editor"]')).toBeNull();
  });

  it("cancels the editor with Escape without writing", async () => {
    undo.push(contributeColumnType(PLUGIN, type, { cell: () => "cell", editor: (cx) => <input data-testid="field" onChange={() => {}} value="" onFocus={() => {}} aria-label="v" data-cancel={String(!!cx.cancel)} /> }));
    const { commit } = await renderCell();
    await act(async () => { host.querySelector(".key-db-plugin-cell")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    const field = document.querySelector('[data-testid="field"]')!;
    await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.querySelector('[data-testid="field"]')).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("keeps the value as quiet read-only text while the plugin is off", async () => {
    const { commit } = await renderCell();
    const cell = host.querySelector<HTMLElement>(".key-db-plugin-cell")!;
    expect(cell.textContent).toBe("3");
    expect(cell.title).toBe("Replication is turned off");
    expect(cell.hasAttribute("data-plugin-off")).toBe(true);
    expect(cell.getAttribute("aria-label")).toBe("Replication: 3, read only");
    await act(async () => { cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(document.querySelector(".key-db-plugin-editor")).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it("is read-only when the plugin binds a cell but no editor", async () => {
    undo.push(contributeColumnType(PLUGIN, type, { cell: () => "drawn" }));
    await renderCell();
    expect(host.querySelector(".key-db-plugin-cell")?.getAttribute("aria-label")).toBe("Replication: 3, read only");
  });

  it("lists plugins' queryable fields and shows a plugin field column read-only", async () => {
    const field = { key: `${PLUGIN}#score`, plugin: PLUGIN, field: "score", label: "Replication score", type: "number" };
    const chooseField = vi.fn();
    await act(async () => root.render(<DatabaseColumnTypeMenu x={10} y={10} onChoose={() => {}} onChoosePluginField={chooseField} pluginFields={async () => [field]} onClose={() => {}} />));
    const menu = document.querySelector('[role="menu"]')!;
    expect([...menu.querySelectorAll(".kx-menu-heading")].map((h) => h.textContent)).toEqual(["Plugin fields"]);
    await act(async () => { ([...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].at(-1))!.click(); });
    expect(chooseField).toHaveBeenCalledWith(field);
    expect(pluginFieldColumn("p", field)).toEqual({ id: "p", name: "Replication score", type: "pluginField", config: { key: `${PLUGIN}#score` } });
    const shown: DatabaseColumn = pluginFieldColumn("p", field);
    const subjectRow: DatabaseRow = { ...row, subject: { kind: "source", id: "s1" }, cells: { p: ["a", "b"] } };
    expect(displayCell(shown, subjectRow)).toBe("a, b");
    expect(cellEditable(shown, subjectRow)).toBe(false);
    expect(pluginFieldText(true)).toBe("Checked");
    expect(pluginFieldText(4)).toBe("4");
  });
});
