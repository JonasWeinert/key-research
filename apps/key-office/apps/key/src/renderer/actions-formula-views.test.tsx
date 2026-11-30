// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import FormulaBuilder, { type Analysis } from "./FormulaBuilder";
import { formulaEvaluator } from "./formula";
import type { Invoke } from "./library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root;
const workspaceId = "formula-workspace";
const analysis = (name = "Score"): Analysis => ({ ok: true, highlights: [], resultType: "number", warnings: [], blocks: { t: "field", name } });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function host() {
  const calls: { command: string; args: Record<string, unknown>; workspace?: string }[] = [];
  const actions: { name: string; params: Record<string, unknown> }[] = [];
  const replies: Record<string, unknown | ((args: Record<string, unknown>) => unknown)> = {
    ai_status: { configured: false },
    store_formula_catalog: { fields: [{ name: "Year", type: "number", group: "publication", kind: "field" }], properties: [{ name: "Score", type: "number", group: "properties", kind: "property" }], functions: [], templates: [], blocks: [], operators: [] },
    store_formula_analyze: analysis(), store_formula_preview: { rows: [{ id: "a", title: "Current sample", value: 3, type: "number" }] }, store_formula_print: { formula: "{Year}" }, store_formula_evaluate: { value: false, text: "false", type: "boolean" },
  };
  const dispatch: Invoke = async <T,>(command: string, args: Record<string, unknown> = {}, workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace }); if (!(command in replies)) throw Error(`Unexpected formula call ${command}`);
    const reply = replies[command]; return (typeof reply === "function" ? await reply(args) : structuredClone(reply)) as T;
  };
  const invoke: Invoke = <T,>(command: string, args?: Record<string, unknown>, workspace?: string): Promise<T> => {
    if (command !== "ai_status") throw Error(`Legacy formula call ${command}`);
    return dispatch<T>(command, args, workspace);
  };
  (window as unknown as { key: unknown }).key = { invoke, action: <T,>(name: string, params: Record<string, unknown>): Promise<T> => {
    actions.push(structuredClone({ name, params })); expect(params.workspaceId).toBe(workspaceId);
    const routes: Record<string, string> = { "database.formula.catalog": "store_formula_catalog", "database.formula.analyze": "store_formula_analyze", "database.formula.preview": "store_formula_preview", "database.formula.format": "store_formula_print", "database.formula.evaluate": "store_formula_evaluate" };
    if (!routes[name]) throw Error(`Unexpected formula action ${name}`);
    const { workspaceId: workspace, ...args } = params; return dispatch<T>(routes[name], args, workspace as string);
  } };
  return { invoke, calls, actions, replies };
}
beforeEach(() => { vi.useFakeTimers(); container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });
async function advance(ms = 130) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
async function click(label: string) { const b = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label); expect(b, label).toBeDefined(); await act(async () => b!.click()); }
async function builder(fixture: ReturnType<typeof host>, extra: Partial<Parameters<typeof FormulaBuilder>[0]> = {}) {
  const done = vi.fn(), cancel = vi.fn(); await act(async () => root.render(<FormulaBuilder invoke={fixture.invoke} workspaceId={workspaceId} formula="{Score}" name="Draft" sampleIds={["b", "a", "b", "c", "d", "e", "ignored"]} onDone={done} onCancel={cancel} {...extra} />));
  return { done, cancel };
}

it("evaluates explicit ids or scalar properties without losing false, zero or null", async () => {
  const fixture = host(); const evaluate = formulaEvaluator(fixture.invoke, workspaceId, { properties: { Flag: false, Score: 0, Empty: null, Label: "", nested: { ignored: true }, list: [1] } });
  expect(await evaluate("{Flag}")).toEqual({ value: false, text: "false", type: "boolean" });
  expect(fixture.calls.at(-1)).toEqual({ command: "store_formula_evaluate", args: { formula: "{Flag}", id: null, properties: { Flag: false, Score: 0, Empty: null, Label: "" } }, workspace: workspaceId });
  await formulaEvaluator(fixture.invoke, workspaceId, { id: "source-a", properties: { Score: 9 } })("{Score}");
  expect(fixture.calls.at(-1)?.args).toEqual({ formula: "{Score}", id: "source-a", properties: null });
  fixture.replies.store_formula_evaluate = () => { throw Error("Evaluation refused"); };
  expect(await evaluate("1")).toEqual({ error: "Evaluation refused" });
});
it("debounces named analysis and ordered preview samples and returns the chosen formula", async () => {
  const fixture = host(), callbacks = await builder(fixture); expect(fixture.calls.some(c => c.command === "store_formula_analyze")).toBe(false);
  await advance(119); expect(fixture.calls.some(c => c.command === "store_formula_analyze")).toBe(false); await advance(1);
  expect(fixture.calls.find(c => c.command === "store_formula_analyze")?.args).toEqual({ formula: "{Score}", name: "Draft" });
  expect(fixture.calls.find(c => c.command === "store_formula_preview")?.args).toEqual({ formula: "{Score}", ids: ["b", "a", "b", "c", "d", "e"], limit: 6 });
  expect(container.querySelector('[aria-label="Preview"]')?.textContent).toContain("Current sample"); await click("Use formula"); expect(callbacks.done).toHaveBeenCalledWith("{Score}", expect.any(String), "number");
  await click("Cancel"); expect(callbacks.cancel).toHaveBeenCalledOnce(); expect(fixture.calls.every(c => c.workspace === workspaceId)).toBe(true);
});
it("ignores stale analysis and preview replies after the formula changes", async () => {
  const fixture = host(), oldAnalysis = deferred<Analysis>(), oldPreview = deferred<{ rows: { id: string; title: string }[] }>();
  fixture.replies.store_formula_analyze = (args: Record<string, unknown>) => args.formula === "{Score}" ? oldAnalysis.promise : analysis("Year");
  fixture.replies.store_formula_preview = (args: Record<string, unknown>) => args.formula === "{Score}" ? oldPreview.promise : { rows: [{ id: "new", title: "New sample", value: 2024, type: "number" }] };
  await builder(fixture); await advance(); await click("Text");
  const area = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Formula text"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "{Year}"); area.dispatchEvent(new Event("input", { bubbles: true })); }); await advance();
  await act(async () => { oldAnalysis.resolve({ ...analysis(), ok: false }); oldPreview.resolve({ rows: [{ id: "old", title: "Stale sample" }] }); });
  expect(container.querySelector('[aria-label="Preview"]')?.textContent).toContain("New sample"); expect(container.textContent).not.toContain("Stale sample");
  expect([...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Use formula")?.disabled).toBe(false);
});
it("prints explicit block edits and keeps analysis failures visible without saving", async () => {
  const fixture = host(); await builder(fixture); await advance();
  const field = container.querySelector<HTMLSelectElement>('select[aria-label="Field"]')!;
  await act(async () => { field.value = "Year"; field.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(fixture.calls.find(c => c.command === "store_formula_print")?.args).toEqual({ blocks: { t: "field", name: "Year" } });
  fixture.replies.store_formula_analyze = () => { throw Error("Check failed"); }; await advance();
  expect(container.textContent).toContain("Check failed"); expect([...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Use formula")?.disabled).toBe(true);
  expect(fixture.calls.every(c => c.command.startsWith("store_formula_") || c.command === "ai_status")).toBe(true);
});
