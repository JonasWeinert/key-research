// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import FillSheet, { FillReview, type Recipe, type RunSummary } from "../ui/FillSheet";
import { FillCellMark, FillCellsProvider, useSourceFillCells } from "../ui/fill-cells";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { onLibraryChanged } from "../../../apps/key-office/apps/key/src/renderer/library-nav";
import { useFillStatus } from "../ui/fill-status";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const workspaceId = "fill-workspace", runId = "run-proof";
const recipe: Recipe = { id: "recipe-proof", name: "Rule proof", description: "Local test", property: "Flag", shape: "boolean", options: [], method: "rule", task: "custom", instruction: "", inputs: [], sections: [], rule: { kind: "formula", formula: "false", pattern: "", input: "abstract" }, auto: false, refill: false, onChange: "mark", dailyTokens: 250000 };
const summary: RunSummary = { id: runId, recipe, status: "done", sample: false, total: 1, done: 1, tokensIn: 0, tokensOut: 0, counts: { proposed: 1 }, undoable: true };
const passages = [{ id: "P1", label: "Abstract", text: "Proof" }];
const detail = { run: summary, items: [{ sourceId: "source-proof", title: "Proof source", status: "proposed", value: true, current: null, evidence: [{ passage: "P1", quote: "Proof", verified: true }], passages: null }] };
const marks = { cells: { "source-proof": { stale: true, edited: true, recipe: recipe.id } }, recipes: [{ id: recipe.id, name: recipe.name, property: "Flag", stale: 2, ids: ["source-proof", "second"] }] };
const cell = { sourceId: "source-proof", property: "Flag", recipe, recipeId: recipe.id, method: "ai", value: true, current: false, userValue: false, edited: true, stale: "inputs", filledAt: 1, evidence: detail.items[0].evidence, passages, history: [] };
const routes: Record<string,string> = {
  "fill.driver.start": "fill_start", "fill.driver.pause": "fill_pause", "fill.driver.resume": "fill_resume", "fill.driver.cancel": "fill_cancel", "fill.driver.active": "fill_active",
  "fill.recipe.list": "store_fill_recipes", "fill.recipe.starters": "store_fill_starters", "fill.recipe.save": "store_fill_recipe_save", "fill.recipe.export": "store_fill_recipe_export", "fill.recipe.import": "store_fill_recipe_import", "fill.estimate": "store_fill_estimate",
  "fill.run.get": "store_fill_run", "fill.run.review": "store_fill_review", "fill.run.undo": "store_fill_run_undo", "fill.run.passages": "store_fill_run_passages",
  "fill.marks": "store_fill_marks", "fill.sourceCells": "store_fill_source_cells", "fill.cell.get": "store_fill_cell", "fill.cell.keep": "store_fill_cell_keep", "fill.cell.useAnswer": "store_fill_cell_use_answer", "fill.againIds": "store_fill_again_ids",
  "library.property.list": "workspace_attributes", "library.collection.list": "store_collections",
};
function host() {
  const calls: { command: string; args: Record<string,unknown>; workspace?: string }[] = [];
  const replies: Record<string, unknown | ((args: Record<string,unknown>) => unknown)> = {
    store_fill_run: detail, store_fill_review: { accepted: 1 }, store_fill_run_undo: { reopened: 1 }, store_fill_run_passages: passages,
    store_fill_recipes: [recipe], store_fill_starters: [], workspace_attributes: [], store_collections: [{ id: "collection-proof", name: "Proof collection" }], ai_status: { configured: true },
    store_fill_recipe_save: (args: Record<string,unknown>) => args.recipe, store_fill_recipe_export: { text: "shared recipe" }, store_fill_recipe_import: { ...recipe, id: "imported", name: "Imported proof" },
    store_fill_estimate: { eligible: 2, sources: 2, skipped: 0, inputTokens: 20, outputTokens: 10, perSourceTokens: 10, sentCharacters: {} },
    store_fill_marks: { ...marks, cells: { "source-proof": { Flag: marks.cells["source-proof"] } } }, store_fill_source_cells: { Flag: marks.cells["source-proof"] }, store_fill_cell: cell, store_fill_cell_keep: { entry: {} }, store_fill_cell_use_answer: { entry: {} }, store_fill_again_ids: ["second", "source-proof"],
    ai_estimate_cost: { cost: 0.1 }, fill_start: summary, fill_active: [],
  };
  const listeners = new Map<string,Set<(value: unknown)=>void>>();
  const dispatch: Invoke = async <T,>(command: string,args: Record<string,unknown> = {},workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace });
    if (!(command in replies)) throw Error(`Unexpected fill call ${command}`);
    const reply = replies[command]; return (typeof reply === "function" ? await reply(args) : structuredClone(reply)) as T;
  };
  // Both desktop primitives and main's provider driver must use the catalogue.
  const invoke: Invoke = (command, args, workspace) => {
    if (Object.values(routes).includes(command)) throw Error(`Legacy fill control call ${command}`);
    return dispatch(command, args, workspace);
  };
  (window as unknown as { key: unknown }).key = {
    invoke, on: (event: string, callback: (value: unknown)=>void) => { if (!listeners.has(event)) listeners.set(event,new Set()); listeners.get(event)!.add(callback); return () => listeners.get(event)?.delete(callback); },
    action: <T,>(name: string,params: Record<string,unknown>): Promise<T> => { expect(params.workspaceId).toBe(workspaceId); if (!routes[name]) throw Error(`Unexpected fill action ${name}`); const { workspaceId: workspace, ...args } = params; return dispatch<T>(routes[name],args,workspace as string); },
  };
  return { invoke, calls, replies, emit: (event: string,value: unknown) => listeners.get(event)?.forEach(fn => fn(value)) };
}
let container: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] }); Object.defineProperty(window,"matchMedia",{ configurable:true,value:()=>({ matches: true, addEventListener(){},removeEventListener(){} }) });
  Object.defineProperty(navigator,"clipboard",{ configurable:true,value:{ writeText:vi.fn().mockResolvedValue(undefined) } });
  container=document.createElement("div"); document.body.append(container); root=createRoot(container);
});
afterEach(async()=>{ await act(async()=>root.unmount()); container.remove(); vi.useRealTimers(); });
async function render(view:React.ReactNode){ await act(async()=>root.render(view)); }
async function click(text:string,scope:ParentNode=document.body){ const button=[...scope.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent?.trim()===text||b.getAttribute("aria-label")===text); expect(button,`button ${text}`).toBeDefined(); await act(async()=>button!.click()); }
async function input(selector:string,value:string){ const el=document.querySelector<HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement>(selector)!; expect(el,selector).toBeTruthy(); const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype; await act(async()=>{ Object.getOwnPropertyDescriptor(proto,"value")!.set!.call(el,value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement?"change":"input",{ bubbles:true })); }); }
async function step(index:number){ await act(async()=>container.querySelectorAll<HTMLButtonElement>("ol.kx-fill-steps button")[index].click()); }
const callsFor=(fixture:ReturnType<typeof host>,command:string)=>fixture.calls.filter(c=>c.command===command);
const sheet=(fixture:ReturnType<typeof host>)=><FillSheet invoke={fixture.invoke} workspaceId={workspaceId} targets={["second","source-proof"]} onClose={()=>{}} onSaved={()=>{}}/>;
const mark=(fixture:ReturnType<typeof host>)=><FillCellsProvider invoke={fixture.invoke} workspaceId={workspaceId}><FillCellMark sourceId="source-proof" property="Flag" mark={marks.cells["source-proof"]}/></FillCellsProvider>;
async function pick(){await act(async()=>container.querySelector<HTMLButtonElement>('button[data-recipe="Rule proof"]')!.click());}

it("accepts all and undoes the explicit run while preserving reloads and local notifications",async()=>{
  const fixture=host(),onSaved=vi.fn(),changed=vi.fn(),off=onLibraryChanged(changed);
  try {
    await render(<FillReview invoke={fixture.invoke} workspaceId={workspaceId} runId={runId} onSaved={onSaved}/>);
    expect(fixture.calls[0]).toEqual({ command:"store_fill_run",args:{runId,limit:500,passages:false},workspace:workspaceId });
    await click("Accept all (1)"); expect(callsFor(fixture,"store_fill_review")[0].args).toEqual({runId,all:true}); expect(container.querySelector('[role="status"]')?.textContent).toBe("Saved 1 value");
    await click("Undo run"); expect(callsFor(fixture,"store_fill_run_undo")[0].args).toEqual({runId}); expect(container.querySelector('[role="status"]')?.textContent).toContain("1 value back to review");
    expect(onSaved).toHaveBeenCalledTimes(2); expect(changed).toHaveBeenCalledTimes(2); expect(callsFor(fixture,"store_fill_run")).toHaveLength(3);
    expect(fixture.calls.every(c=>c.workspace===workspaceId)).toBe(true);
  } finally {off();}
});
it("loads evidence lazily, preserves a false edit and keeps review failures retryable",async()=>{
  const fixture=host(),onSaved=vi.fn(); await render(<FillReview invoke={fixture.invoke} workspaceId={workspaceId} runId={runId} onSaved={onSaved}/>);
  expect(callsFor(fixture,"store_fill_run_passages")).toHaveLength(0); await click("Evidence"); expect(callsFor(fixture,"store_fill_run_passages")[0].args).toEqual({runId,sourceId:"source-proof"}); expect(container.textContent).toContain("found in Abstract"); await click("Hide evidence"); await click("Evidence"); expect(callsFor(fixture,"store_fill_run_passages")).toHaveLength(1);
  await click("Edit"); await input('input[aria-label="Edit the value for Proof source"]',"false"); await act(async()=>document.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})));
  expect(callsFor(fixture,"store_fill_review")[0].args).toEqual({runId,edits:{"source-proof":false}});
  fixture.replies.store_fill_review=()=>{throw Error("Changed elsewhere");}; await click("Reject"); expect(container.querySelector('[role="status"]')?.textContent).toBe("Changed elsewhere"); expect(onSaved).toHaveBeenCalledTimes(1);
  fixture.replies.store_fill_review={rejected:1}; await click("Reject"); expect(callsFor(fixture,"store_fill_review").at(-1)?.args).toEqual({runId,reject:["source-proof"]}); expect(onSaved).toHaveBeenCalledTimes(2);
});
it("keeps gallery sharing, import, scope estimates and saved recipe configuration",async()=>{
  const fixture=host(); await render(sheet(fixture)); await pick(); await click("Copy recipe"); expect(navigator.clipboard.writeText).toHaveBeenCalledWith("shared recipe");
  expect(callsFor(fixture,"store_fill_recipe_export")[0].args.recipe).toEqual(expect.objectContaining({id:recipe.id,rule:recipe.rule,auto:false}));
  await click("Paste a recipe…"); await input('textarea[aria-label="Recipe to import"]',"original shared text"); await click("Import"); expect(callsFor(fixture,"store_fill_recipe_import")[0].args).toEqual({text:"original shared text"}); expect(container.textContent).toContain("Imported “Imported proof”");
  await pick(); await step(4); expect(callsFor(fixture,"store_fill_estimate").at(-1)?.args).toEqual({recipe:expect.objectContaining({id:recipe.id,rule:recipe.rule}),ids:["second","source-proof"]});
  await input('select[aria-label="Run on"]',"collection:collection-proof"); expect(callsFor(fixture,"store_fill_estimate").at(-1)?.args).toEqual({recipe:expect.any(Object),collectionId:"collection-proof"});
  await click("Save changes"); expect(callsFor(fixture,"store_fill_recipe_save").at(-1)?.args.recipe).toEqual(expect.objectContaining({id:recipe.id,refill:false,onChange:"mark",dailyTokens:250000})); expect(callsFor(fixture,"fill_start")).toHaveLength(0);
});
it("suppresses an old scope estimate after the scope changes",async()=>{
  const fixture=host(); let resolveOld!:(value:unknown)=>void; fixture.replies.store_fill_estimate=()=>new Promise(resolve=>{resolveOld=resolve;});
  await render(sheet(fixture)); await pick(); await step(4);
  fixture.replies.store_fill_estimate={eligible:7,sources:7,skipped:0,inputTokens:0,outputTokens:0,sentCharacters:{}}; await input('select[aria-label="Run on"]',"library"); expect(container.textContent).toContain("7 sources");
  await act(async()=>resolveOld({eligible:99,sources:99,skipped:0,inputTokens:0,outputTokens:0,sentCharacters:{}})); expect(container.textContent).not.toContain("99 sources"); expect(callsFor(fixture,"store_fill_estimate").at(-1)?.args.all).toBe(true);
});
it("debounces marks, reloads source provenance and removes event subscriptions",async()=>{
  const fixture=host(); function Source(){ const value=useSourceFillCells("source-proof"); return <output>{JSON.stringify(value)}</output>; }
  await render(<FillCellsProvider invoke={fixture.invoke} workspaceId={workspaceId}><Source/></FillCellsProvider>); expect(callsFor(fixture,"store_fill_marks")).toHaveLength(0);
  await act(async()=>vi.advanceTimersByTime(250)); expect(callsFor(fixture,"store_fill_marks")).toHaveLength(1); expect(container.textContent).toContain('"edited":true');
  await act(async()=>{fixture.emit("library-changed",{});fixture.emit("library-changed",{});vi.advanceTimersByTime(249);}); expect(callsFor(fixture,"store_fill_marks")).toHaveLength(1);
  await act(async()=>vi.advanceTimersByTime(1)); expect(callsFor(fixture,"store_fill_marks")).toHaveLength(2); expect(callsFor(fixture,"store_fill_source_cells").every(c=>c.args.id==="source-proof"&&c.workspace===workspaceId)).toBe(true);
  await render(null); await act(async()=>{fixture.emit("library-changed",{});vi.advanceTimersByTime(300);}); expect(callsFor(fixture,"store_fill_marks")).toHaveLength(2);
});
it("keeps cell errors recoverable and sends keep/use-answer to explicit source and property",async()=>{
  const fixture=host(); await render(mark(fixture)); await click("Edited: Flag"); expect(document.querySelector('[aria-label="Your value"]')).toBeTruthy(); expect(callsFor(fixture,"store_fill_cell")[0].args).toEqual({id:"source-proof",property:"Flag"});
  fixture.replies.store_fill_cell_keep=()=>{throw Error("Cell changed");}; await click("Keep mine"); expect(document.querySelector('.kx-fill-cell-message')?.textContent).toBe("Cell changed");
  fixture.replies.store_fill_cell_keep={entry:{}}; await click("Keep mine"); expect(document.querySelector('.kx-fill-cell-message')?.textContent).toBe("Kept your value"); await click("Use AI answer again"); expect(callsFor(fixture,"store_fill_cell_use_answer")[0]).toEqual({command:"store_fill_cell_use_answer",args:{id:"source-proof",property:"Flag"},workspace:workspaceId});
});
it("estimates stale cells before refill and keeps cancellation write-free",async()=>{
  const fixture=host(),started=vi.fn(); window.addEventListener("key:fill-run-started",started);
  try {
    await render(mark(fixture)); await act(async()=>vi.advanceTimersByTime(250)); await click("Edited: Flag"); await click("All 2 out of date…"); expect(callsFor(fixture,"store_fill_again_ids")[0].args).toEqual({recipeId:recipe.id}); expect(callsFor(fixture,"store_fill_estimate")[0].args).toEqual({recipe,ids:["second","source-proof"],again:true}); expect(callsFor(fixture,"fill_start")).toHaveLength(0);
    await click("Cancel",document.querySelector('.kx-fill-cell-again')!); expect(callsFor(fixture,"fill_start")).toHaveLength(0); await click("Fill again"); await click("Fill again",document.querySelector('.kx-fill-cell-again')!);
    expect(callsFor(fixture,"fill_start")[0]).toEqual({command:"fill_start",args:{recipe,ids:["source-proof"],again:true},workspace:workspaceId}); expect(started).toHaveBeenCalledOnce();
  } finally {window.removeEventListener("key:fill-run-started",started);}
});
it("retains provider pause/resume/cancel and run polling with exact workspace ownership",async()=>{
  const fixture=host(); let status="running";
  fixture.replies.store_fill_run=()=>({...detail,run:{...summary,status}});
  for(const [command,next] of [["fill_pause","paused"],["fill_resume","running"],["fill_cancel","cancelled"]]) fixture.replies[command]=()=>{status=next;return {...summary,status};};
  await render(<FillReview invoke={fixture.invoke} workspaceId={workspaceId} runId={runId} onSaved={()=>{}}/>);
  await click("Pause"); expect(container.querySelector('[data-status="paused"]')).toBeTruthy(); await click("Resume"); await click("Cancel");
  for(const command of ["fill_pause","fill_resume","fill_cancel"]) expect(callsFor(fixture,command)[0]).toEqual({command,args:{runId},workspace:workspaceId});
  const count=callsFor(fixture,"store_fill_run").length;
  await act(async()=>fixture.emit("fill-progress",{run:{id:"another-run"}})); expect(callsFor(fixture,"store_fill_run")).toHaveLength(count);
  await act(async()=>fixture.emit("fill-progress",{run:{id:runId}})); expect(callsFor(fixture,"store_fill_run")).toHaveLength(count+1);
  await act(async()=>vi.advanceTimersByTime(1500)); expect(callsFor(fixture,"store_fill_run")).toHaveLength(count+2);
  await render(null); await act(async()=>{fixture.emit("fill-progress",{run:{id:runId}});vi.advanceTimersByTime(1500);}); expect(callsFor(fixture,"store_fill_run")).toHaveLength(count+2);
});

it("starts sample and full runs with the same scope and leaves rejected starts retryable", async () => {
  const fixture = host();
  await render(sheet(fixture)); await pick(); await step(3); await click("Test on 3 sources");
  expect(callsFor(fixture, "fill_start")[0].args).toEqual({ recipe: expect.objectContaining({ id: recipe.id }), sample: true, ids: [], all: true });
  expect(callsFor(fixture, "store_fill_recipe_save")).toHaveLength(0);
  await step(4); await input('select[aria-label="Run on"]', "collection:collection-proof");
  fixture.replies.fill_start = () => { throw Error("Driver unavailable"); };
  await click("Fill 2 sources");
  expect(container.textContent).toContain("Driver unavailable");
  expect(container.querySelector('[data-modal-view="fill-review"]')).toBeNull();
  fixture.replies.fill_start = summary;
  await click("Fill 2 sources");
  expect(callsFor(fixture, "fill_start").at(-1)?.args).toEqual({ recipe: expect.objectContaining({ id: recipe.id }), sample: false, collectionId: "collection-proof" });
  expect(container.querySelector('[data-modal-view="fill-review"]')).toBeTruthy();
  expect(fixture.calls.every(c => c.workspace === workspaceId)).toBe(true);
});

it("keeps initial status discovery, event filters, review refresh and subscription cleanup", async () => {
  const fixture = host();
  fixture.replies.fill_active = [{ ...summary, status: "running", done: 0, total: 2 }];
  function Status({ workspace = workspaceId }: { workspace?: string }) { return <output>{JSON.stringify(useFillStatus(fixture.invoke, workspace))}</output>; }
  await render(<Status />);
  expect(callsFor(fixture, "fill_active")[0]).toEqual({ command: "fill_active", args: {}, workspace: workspaceId });
  expect(container.textContent).toContain("Filling Flag 0/2");
  await act(async () => {
    fixture.emit("fill-progress", { workspaceId: "other", run: { ...summary, status: "paused" } });
    fixture.emit("fill-progress", { workspaceId, run: { ...summary, status: "paused", sample: true } });
  });
  expect(container.textContent).toContain("Filling Flag 0/2");
  await act(async () => fixture.emit("fill-progress", { workspaceId, run: { ...summary, status: "paused" } }));
  expect(container.textContent).toContain("Flag: paused");
  await act(async () => { fixture.emit("library-changed", {}); vi.advanceTimersByTime(300); });
  expect(callsFor(fixture, "store_fill_run").at(-1)).toEqual({ command: "store_fill_run", args: { runId, limit: 1 }, workspace: workspaceId });
  expect(container.textContent).toContain("1 proposal to review");
  fixture.replies.store_fill_run = () => { throw Error("Run deleted"); };
  await act(async () => { fixture.emit("library-changed", {}); vi.advanceTimersByTime(300); });
  expect(container.textContent).toBe("{}");
  await act(async () => fixture.emit("fill-progress", { workspaceId, auto: { capped: [{ recipeId: recipe.id, property: "Flag", waiting: 2 }] } }));
  expect(container.textContent).toContain("Flag: daily limit reached");
  const count = fixture.calls.length;
  await render(null);
  await act(async () => { fixture.emit("fill-progress", { workspaceId, run: summary }); fixture.emit("library-changed", {}); vi.advanceTimersByTime(400); });
  expect(fixture.calls).toHaveLength(count);
});
