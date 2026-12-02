// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("./GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children, GlobalDialog: ({ children }: { children: React.ReactNode }) => children }));
import { PropertySheet, type PropertyDefinition, usePropertyDefinitions } from "./PropertySheets";
import { RecordProperties } from "../../../../../../plugins/org.key.databases/ui/RecordProperties";
import { specimenSources } from "./action-specimen-model";
import type { Invoke } from "./library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement, root: Root;
const workspaceId = "property-workspace", targets = specimenSources.slice(0, 2);
function host(definitions: PropertyDefinition[] = []) {
  const calls: { command: string; args: Record<string, unknown>; workspace?: string }[] = [];
  const actions: { name: string; params: Record<string, unknown> }[] = [];
  const replies: Record<string, unknown | ((args: Record<string, unknown>) => unknown)> = {
    workspace_attributes: definitions, workspace_save_attribute: null, workspace_rename_attribute: { attribute: {} }, store_rename_property_option: 2, store_edit: { affected: 2, entry: null },
  };
  const dispatch: Invoke = async <T,>(command: string, args: Record<string, unknown> = {}, workspace?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspace });
    if (!(command in replies)) throw Error(`Unexpected property call ${command}`);
    const reply = replies[command]; return (typeof reply === "function" ? await reply(args) : structuredClone(reply)) as T;
  };
  const invoke: Invoke = <T,>(command: string, args?: Record<string, unknown>, workspace?: string): Promise<T> => {
    throw Error(`Legacy property control call ${command}`);
  };
  const listeners = new Set<(payload: { workspaceId: string }) => void>();
  (window as unknown as { key: unknown }).key = {
    invoke, on: (_event: string, callback: (payload: { workspaceId: string }) => void) => { listeners.add(callback); return () => listeners.delete(callback); },
    action: <T,>(name: string, params: Record<string, unknown>): Promise<T> => {
      actions.push(structuredClone({ name, params })); expect(params.workspaceId).toBe(workspaceId);
      const routes: Record<string, string> = { "library.property.list": "workspace_attributes", "library.property.save": "workspace_save_attribute", "library.property.rename": "workspace_rename_attribute", "library.property.option.rename": "store_rename_property_option", "library.source.update": "store_edit" };
      if (!routes[name]) throw Error(`Unexpected property action ${name}`);
      const { workspaceId: workspace, ...args } = params; return dispatch<T>(routes[name], args, workspace as string);
    },
  };
  return { invoke, calls, actions, replies, emit: (workspace: string) => listeners.forEach(fn => fn({ workspaceId: workspace })) };
}
beforeEach(() => {
  vi.useFakeTimers(); Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });
async function render(view: React.ReactNode) { await act(async () => { root.render(view); }); }
async function click(label: string) {
  const found = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  expect(found, `button ${label}`).toBeDefined(); await act(async () => found!.click());
}
async function input(selector: string, value: string) {
  const el = container.querySelector<HTMLInputElement>(selector)!; expect(el, selector).toBeTruthy();
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })); });
}
function sheet(fixture: ReturnType<typeof host>, state: Parameters<typeof PropertySheet>[0]["state"]) {
  const callbacks = { onSaved: vi.fn(), onClose: vi.fn(), onCreated: vi.fn() };
  return { view: <PropertySheet invoke={fixture.invoke} workspaceId={workspaceId} definitions={[]} state={state} {...callbacks} />, ...callbacks };
}

it("creates a checkbox with an explicit false batch value on selected ids", async () => {
  const fixture = host(), view = sheet(fixture, { mode: "new", targets }); await render(view.view);
  await input('input[placeholder="Reading status"]', "Reviewed"); await click("Checkbox"); await click("Create property");
  expect(fixture.calls).toEqual([
    { command: "workspace_save_attribute", args: { name: "Reviewed", config: { type: "boolean" } }, workspace: workspaceId },
    { command: "store_edit", args: { ids: targets.map(t => t.id), edit: { patch: { properties: { Reviewed: false } } }, label: null }, workspace: workspaceId },
  ]);
  expect(view.onCreated).toHaveBeenCalledWith("Reviewed"); expect(view.onSaved).toHaveBeenCalledOnce(); expect(view.onClose).toHaveBeenCalledOnce();
});
it("renames the property and edited option before saving its definition", async () => {
  const fixture = host(), definition: PropertyDefinition = { name: "Status", type: "select", options: ["Later"] };
  const view = sheet(fixture, { mode: "edit", definition, targets, applyValue: false }); await render(view.view);
  await input('input[placeholder="Reading status"]', "Reading status"); await click("Remove option Later"); await input('input[aria-label="New option"]', "Read"); await click("Add"); await click("Save property");
  expect(fixture.calls.map(c => [c.command, c.args])).toEqual([
    ["workspace_rename_attribute", { name: "Status", newName: "Reading status" }],
    ["store_rename_property_option", { name: "Reading status", from: "Later", to: "Read" }],
    ["workspace_save_attribute", { name: "Reading status", config: { type: "select", options: ["Read"] } }],
  ]);
  expect(fixture.calls.every(c => c.workspace === workspaceId)).toBe(true); expect(view.onCreated).not.toHaveBeenCalled(); expect(view.onSaved).toHaveBeenCalledOnce();
});
it("keeps cancellation write-free and leaves a rejected save open for retry", async () => {
  const fixture = host(), view = sheet(fixture, { mode: "new", targets: [] }); await render(view.view);
  await click("Cancel"); expect(fixture.calls).toEqual([]); expect(view.onClose).toHaveBeenCalledOnce(); view.onClose.mockClear();
  fixture.replies.workspace_save_attribute = () => { throw Error("Definition changed elsewhere"); };
  await input('input[placeholder="Reading status"]', "Stage"); await click("Create property");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Definition changed elsewhere"); expect(view.onClose).not.toHaveBeenCalled(); expect(view.onSaved).not.toHaveBeenCalled();
  fixture.replies.workspace_save_attribute = null; await click("Create property"); expect(view.onSaved).toHaveBeenCalledOnce();
});
it("reloads definitions only for its named workspace and cleans up the listener", async () => {
  const fixture = host([{ name: "Status", type: "text" }]);
  await render(<RecordProperties invoke={fixture.invoke} workspaceId={workspaceId} value={{}} onChange={() => {}} />); expect(container.textContent).toContain("Status");
  await act(async () => fixture.emit("another-workspace")); expect(fixture.calls).toHaveLength(1);
  fixture.replies.workspace_attributes = [{ name: "Priority", type: "number" }]; await act(async () => fixture.emit(workspaceId)); expect(container.textContent).toContain("Priority"); expect(container.textContent).not.toContain("Status");
  await render(null); await act(async () => fixture.emit(workspaceId)); expect(fixture.calls).toHaveLength(2);
});
it("retains freshly loaded configuration when saving a record definition without assigning values", async () => {
  const fixture = host([{ name: "Priority", type: "number" }]), onChange = vi.fn();
  await render(<RecordProperties invoke={fixture.invoke} workspaceId={workspaceId} value={{ Priority: 2 }} onChange={onChange} />); await click("Priority");
  fixture.replies.workspace_attributes = [{ name: "Priority", type: "number", custom: { retained: false }, display: "badge" }]; await click("Save property");
  expect(fixture.calls.at(-1)).toEqual({ command: "workspace_save_attribute", args: { name: "Priority", config: { type: "number", custom: { retained: false }, display: "badge" } }, workspace: workspaceId }); expect(onChange).not.toHaveBeenCalled();
});
it("keeps failed definition reads empty and supports explicit reload in the shared hook", async () => {
  const fixture = host(); fixture.replies.workspace_attributes = () => { throw Error("Read failed"); };
  function Hook() { const { definitions, reload } = usePropertyDefinitions(fixture.invoke, workspaceId); return <><span>{definitions.map(d => d.name).join(",")}</span><button onClick={reload}>Reload</button></>; }
  await render(<Hook />); expect(container.querySelector("span")?.textContent).toBe(""); fixture.replies.workspace_attributes = [{ name: "Recovered", type: "text" }]; await click("Reload"); expect(container.querySelector("span")?.textContent).toBe("Recovered");
});
