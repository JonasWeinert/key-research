// @vitest-environment jsdom
// Real database controls before and after their migration to library.database actions.
// B1_DATABASE_BEFORE=1 runs them on the legacy store_database_* path; otherwise legacy
// database commands are refused and every call must be a schema-valid typed action.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import UserDatabasePage from "../ui/UserDatabasePage";
import FormulaBuilder from "../../../apps/key-office/apps/key/src/renderer/FormulaBuilder";
import { createTableDatabase } from "../ui/database-record-model";
import { withDatabaseActions, type ActionCall } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";

vi.mock("@tanstack/react-virtual", () => ({ useVirtualizer: () => ({
  getVirtualItems: () => [{ index: 0, key: 0, start: 0 }, { index: 1, key: 1, start: 34 }],
  getTotalSize: () => 68, scrollToIndex: () => {}, measure: () => {},
}) }));
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const before = process.env.B1_DATABASE_BEFORE === "1";
const host = document.createElement("div"); document.body.appendChild(host);
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });

type Call = { command: string; args?: Record<string, unknown>; workspaceId?: string };
// Other catalogue actions these controls use, served by the same host.
const others: Record<string, string> = { "database.formula.catalog": "store_formula_catalog", "library.project.setMembership": "workspace_set_project_membership" };
let base: Invoke = async () => { throw Error("No host"); };
(window as unknown as { key: unknown }).key = { action: (name: string, { workspaceId, ...args }: Record<string, unknown>) => base(others[name] ?? name, args, workspaceId as string) };
function served(invoke: Invoke, actions: ActionCall[]): Invoke {
  base = invoke;
  return before ? invoke : withDatabaseActions(invoke, actions);
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

it("reads a table's window, edits a cell and adds a row through one typed path", async () => {
  const calls: Call[] = [], actions: ActionCall[] = [];
  let revision = 3;
  const rows = [0, 1].map(i => ({ id: `r${i}`, rank: `${"BD"[i]}`, subject: null, cells: { title: `Row ${i}`, text: "old" }, revision: 1, createdAt: 0, updatedAt: 0, parentId: null, depth: 0, childCount: 0, childDone: 0, context: false }));
  const invoke = served(async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
    calls.push({ command, args, workspaceId });
    if (command === "store_database_operators") return { title: ["is", "contains"], text: ["is", "contains"] } as T;
    if (command === "store_database_open") return { revision, rowCount: rows.length, schema: { columns: [{ id: "title", name: "Title", type: "title", config: {} }, { id: "text", name: "Text", type: "text", config: {} }], titleColumn: "title", views: [] } } as T;
    if (command === "store_database_window") return { revision, rows: rows.slice(args!.offset as number, (args!.offset as number) + (args!.limit as number)), groups: [], total: rows.length, resolvedRefs: [] } as T;
    if (command === "store_database_rank_between") return "M" as T;
    if (command === "store_database_apply") { revision++; return { revision, rows: [], deletedRowIds: [], entry: { seq: revision, kind: "database", label: "Edit", count: 1, createdAt: 0, ids: [], undone: false } } as T; }
    throw Error(command);
  }, actions);
  await act(async () => {
    root.render(<UserDatabasePage record={{ id: "db", kind: "database", title: "Table", body: "", revision: 1, properties: { table: true } }} workspaceId="w" invoke={invoke} on={() => () => {}} visible />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(host.textContent).toContain("Row 0");
  expect(host.textContent).toContain("Row 1");
  const open = calls.find(call => call.command === "store_database_open");
  expect(open).toEqual({ command: "store_database_open", args: { databaseId: "db" }, workspaceId: "w" });
  const window = calls.find(call => call.command === "store_database_window")!;
  expect(window.workspaceId).toBe("w");
  expect(window.args).toMatchObject({ databaseId: "db", offset: 0, $priority: "foreground", view: expect.objectContaining({ sorts: [], search: "" }) });
  // Edit the second cell of the first row with the keyboard.
  const cell = host.querySelector<HTMLButtonElement>('[data-db-row="0"][data-db-column="1"]')!;
  await act(async () => { cell.focus(); cell.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true })); });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Edit Text"]')!;
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  await settle();
  const edit = calls.find(call => call.command === "store_database_apply")!;
  expect(edit).toEqual({ command: "store_database_apply", args: { databaseId: "db", baseRevision: 3, ops: [{ type: "setCell", rowId: "r0", columnId: "text", value: "n" }] }, workspaceId: "w" });
  if (!before) {
    const names = new Set(actions.map(call => call.name));
    for (const name of ["database.open", "database.window", "database.operators", "database.apply"]) expect(names, name).toContain(name);
    expect(actions.find(call => call.name === "database.window")!.options).toEqual({ priority: "foreground" });
    expect(actions.find(call => call.name === "database.apply")!.params).toEqual({ workspaceId: "w", databaseId: "db", baseRevision: 3, ops: [{ type: "setCell", rowId: "r0", columnId: "text", value: "n" }] });
    // Every database call took the catalogue: one typed call per host command.
    expect(actions.length).toBe(calls.filter(call => call.command.startsWith("store_database_")).length);
  }
});

it("checks and previews a database formula with explicit database ids", async () => {
  const calls: Call[] = [], actions: ActionCall[] = [];
  const invoke = served(async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
    calls.push({ command, args, workspaceId });
    if (command === "store_formula_catalog") return { fields: [], properties: [], functions: [], templates: [], blocks: [], operators: [] } as T;
    if (command === "ai_status") return { configured: false } as T;
    if (command === "store_database_formula_check") return { ok: true, resultType: "number", fields: [], blocks: { t: "field", name: "Effort" } } as T;
    if (command === "store_database_formula_preview") return { rows: [{ id: "r", title: "A row", value: 3, type: "number" }] } as T;
    throw Error(command);
  }, actions);
  await act(async () => { root.render(<FormulaBuilder invoke={invoke} workspaceId="w" formula="{Effort}" database={{ id: "db", columnId: "f", columns: [{ id: "c", name: "Effort", type: "number", config: {} }] }} onDone={vi.fn()} onCancel={vi.fn()} sampleIds={["r", "s"]} />); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 180)); });
  expect(calls.find(call => call.command === "store_database_formula_check")).toEqual({ command: "store_database_formula_check", args: { databaseId: "db", formula: "{Effort}", columnId: "f" }, workspaceId: "w" });
  expect(calls.find(call => call.command === "store_database_formula_preview")).toEqual({ command: "store_database_formula_preview", args: { databaseId: "db", formula: "{Effort}", rowIds: ["r", "s"], limit: 6 }, workspaceId: "w" });
  expect(host.querySelector('[aria-label="Preview"]')?.textContent).toContain("A row");
  if (!before) expect(actions.map(call => call.name).sort()).toEqual(["database.formula.check", "database.formula.previewRows"]);
});

it("creates a table database before adding it to a project", async () => {
  const calls: Call[] = [], actions: ActionCall[] = [];
  const invoke = served(async <T,>(command: string, args?: Record<string, unknown>, workspaceId?: string) => {
    calls.push({ command, args, workspaceId });
    if (command === "store_database_create") return { id: "db", kind: "database", properties: { table: true } } as T;
    if (command === "workspace_set_project_membership") return null as T;
    throw Error(command);
  }, actions);
  expect((await (before ? (createTableDatabase as unknown as (...args: unknown[]) => ReturnType<typeof createTableDatabase>)(invoke, "workspace", "project") : createTableDatabase("workspace", "project"))).id).toBe("db");
  expect(calls).toEqual([
    { command: "store_database_create", args: { title: "Untitled database" }, workspaceId: "workspace" },
    { command: "workspace_set_project_membership", args: { projectId: "project", recordId: "db", present: true }, workspaceId: "workspace" },
  ]);
  if (!before) expect(actions).toEqual([{ name: "database.create", params: { workspaceId: "workspace", title: "Untitled database" } }]);
});

it("refuses legacy database commands and schema-invalid typed calls in the test host", async () => {
  if (before) return;
  const invoke = withDatabaseActions<Invoke>(async <T,>() => null as T);
  await expect(invoke("store_database_open", { databaseId: "db" }, "w")).rejects.toThrow(/refused/);
  const action = (window as unknown as { key: { action: (name: string, params: Record<string, unknown>) => Promise<unknown> } }).key.action;
  await expect(action("database.open", { workspaceId: "w", databaseId: "db", extra: 1 })).rejects.toThrow(/extra: not allowed/);
  await expect(action("database.apply", { workspaceId: "w", databaseId: "db", baseRevision: 1, ops: [{ type: "rename" }] })).rejects.toThrow(/allowed shapes/);
  await expect(action("database.open", { workspaceId: "all", databaseId: "db" })).rejects.toThrow(/not allowed/);
});
