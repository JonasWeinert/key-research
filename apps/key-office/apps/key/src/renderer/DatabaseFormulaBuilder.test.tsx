// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import FormulaBuilder from "./FormulaBuilder";
import type { Invoke } from "./library-api";
import { withDatabaseActions } from "./database-specimen-actions";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("checks database formulas with database fields and never previews source data", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_formula_catalog") return { fields: [{ name: "Source year", type: "number", group: "publication", kind: "field" }], properties: [], functions: [], templates: [], blocks: [], operators: [] } as T;
    if (command === "ai_status") return { configured: false } as T;
    if (command === "store_database_formula_preview") return { rows: [] } as T;
    if (command === "store_database_formula_check") return { ok: false, error: { message: "Unknown field", from: 0, to: 3 }, fields: [{ id: "c", name: "Effort", type: "number" }] } as T;
    throw Error(command);
  };
  (window as unknown as { key: unknown }).key = { action: <T,>(name: string, params: Record<string, unknown>) => {
    expect(name).toBe("database.formula.catalog"); expect(params).toEqual({ workspaceId: "w" }); return invoke<T>("store_formula_catalog", {}, "w");
  } };
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  await act(async () => { root.render(<FormulaBuilder invoke={withDatabaseActions(invoke)} workspaceId="w" formula="bad" database={{ id: "db", columnId: "formula", columns: [{ id: "c", name: "Effort", type: "number", config: {} }] }} onDone={vi.fn()} onCancel={vi.fn()} />); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 180)); });
  expect(host.querySelector('[data-ref="Effort"]')).not.toBeNull();
  expect(host.querySelector('[data-ref="Source year"]')).toBeNull();
  expect(calls.find(call => call.command === "store_database_formula_check")?.args).toEqual({ databaseId: "db", columnId: "formula", formula: "bad" });
  expect(host.textContent).toContain("Unknown field");
  expect((Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Use formula") as HTMLButtonElement).disabled).toBe(true);
  expect(calls.some(call => call.command === "store_formula_preview" || call.command === "store_formula_analyze")).toBe(false);
  await act(async () => root.unmount()); host.remove();
});


it("shows database blocks and row previews and treats an absent result type as text", async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const invoke: Invoke = async <T,>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    if (command === "store_formula_catalog") return { fields: [], properties: [], functions: [], templates: [], blocks: [], operators: [] } as T;
    if (command === "ai_status") return { configured: false } as T;
    if (command === "store_database_formula_check") return { ok: true, fields: [], blocks: { t: "field", name: "Title" } } as T;
    if (command === "store_database_formula_preview") return { rows: [{ id: "r", title: "A row", value: "Hello", type: "text" }] } as T;
    throw Error(command);
  };
  (window as unknown as { key: unknown }).key = { action: <T,>(name: string, params: Record<string, unknown>) => {
    expect(name).toBe("database.formula.catalog"); expect(params).toEqual({ workspaceId: "w" }); return invoke<T>("store_formula_catalog", {}, "w");
  } };
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host); const done = vi.fn();
  await act(async () => { root.render(<FormulaBuilder invoke={withDatabaseActions(invoke)} workspaceId="w" formula="{Title}" database={{ id: "db", columns: [{ id: "title", name: "Title", type: "title", config: {} }] }} onDone={done} onCancel={vi.fn()} />); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 180)); });
  expect(calls.find(call => call.command === "store_database_formula_preview")?.args).toEqual({ databaseId: "db", formula: "{Title}", limit: 6 });
  expect(host.querySelector('[aria-label="Preview"]')?.textContent).toContain("A row");
  expect(host.textContent).toContain("Hello");
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Blocks")!.click(); });
  expect(host.querySelector('[aria-label="Formula blocks"]')?.textContent).toContain("Title");
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Use formula")!.click(); });
  expect(done).toHaveBeenCalledWith("{Title}", expect.any(String), "text");
  await act(async () => root.unmount()); host.remove();
});
