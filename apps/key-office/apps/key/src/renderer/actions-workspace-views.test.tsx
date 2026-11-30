// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("./GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: React.ReactNode }) => children }));
import WorkspaceSettings from "./WorkspaceSettings";
import { createActionSpecimenHost, specimenInfo, specimenSettings } from "./action-specimen-model";
import { WORKSPACE_COLORS, WORKSPACE_ICONS } from "./WorkspaceSwitcher";
import { workspaceSettings, type WorkspaceSettingsState } from "./workspace-settings-api";
import type { Invoke } from "./library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const workspace = { id: "workspace-two", name: "Research", root: "/fixture/Research", icon: "", color: "" };
const routes: Record<string, string> = {
  "workspace.rename": "workspace_rename", "workspace.appearance.set": "workspace_set_appearance",
  "library.settings.get": "store_workspace_settings", "library.settings.update": "store_workspace_settings",
  "library.analysis.options": "store_analysis_options", "library.index.control": "store_index_control",
};
function fixture() {
  const base = createActionSpecimenHost();
  const state: WorkspaceSettingsState = { own: { citationStyle: null, citationLocale: null, lookups: null, findPdfOnAdd: null, addFromSource: null }, app: { citationStyle: "apa", citationLocale: "en-US", lookups: true }, effective: { citationStyle: "apa", citationLocale: "en-US", lookups: true, findPdfOnAdd: true, addFromSource: "ask", battery: "low" } };
  const calls: { command: string; args: any; workspaceId?: string }[] = [];
  const fail = new Set<string>();
  const dispatch: Invoke = async <T,>(command: string, args: Record<string, unknown> = {}, workspaceId?: string): Promise<T> => {
    calls.push({ command, args: structuredClone(args), workspaceId });
    if (fail.has(command)) throw Error(`Rejected ${command}`);
    if (command === "store_workspace_settings") {
      if (args.patch) {
        const patch = args.patch as Record<string, unknown>;
        Object.assign(state.own, patch);
        for (const [key, value] of Object.entries(patch)) (state.effective as unknown as Record<string, unknown>)[key] = value ?? (state.app as unknown as Record<string, unknown>)[key];
      }
      return structuredClone(state) as T;
    }
    if (command === "workspace_rename" || command === "workspace_set_appearance") return { ...workspace, ...args } as T;
    if (command === "store_analysis_options") return { layoutModel: true, outdated: args.reanalyzeOutdated ? 0 : 2 } as T;
    if (command === "store_index_control") return (args.action === "retry_failed" ? 2 : true) as T;
    if (command === "store_merge_suggestions") return [] as T;
    return base.invoke<T>(command, args, workspaceId);
  };
  const invoke: Invoke = (command, args, ws) => {
    if (Object.values(routes).includes(command)) throw Error(`Legacy workspace control call ${command}`);
    return dispatch(command, args, ws);
  };
  const key = { ...base.key, invoke, action: <T,>(name: string, params: Record<string, unknown>): Promise<T> => {
    if (!routes[name]) return base.key.action<T>(name, params);
    const { workspaceId, ...args } = params;
    expect(workspaceId).toBe(workspace.id);
    return dispatch<T>(routes[name], args, workspaceId as string);
  } };
  (window as unknown as { key: unknown }).key = key;
  const changed = vi.fn();
  const view = (section: "workspace" | "indexing" = "workspace") => <WorkspaceSettings section={section} onSection={() => {}} workspaceId={workspace.id} onWorkspace={() => {}} invoke={invoke} workspaces={[{ id: "other", name: "Other", root: "/fixture/Other" }, workspace]} settings={specimenSettings} info={specimenInfo} onSettings={() => {}} onClose={() => {}} onWorkspacesChanged={changed} onRemoved={() => {}} />;
  return { invoke, calls, fail, state, changed, view };
}
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); });
async function render(view: React.ReactNode) { await act(async () => root.render(view)); }
async function click(label: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
  expect(button, label).toBeDefined(); await act(async () => button!.click());
}
async function input(label: string, value: string) {
  const el = container.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`)!;
  expect(el, label).toBeTruthy();
  await act(async () => { Object.getOwnPropertyDescriptor(el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
}

it("keeps trimmed rename/no-op/error behavior and appearance ownership through the real controls", async () => {
  const f = fixture(); await render(f.view());
  const name = container.querySelector<HTMLInputElement>('[aria-label="Workspace name"]')!;
  await act(async () => name.focus()); await input("Workspace name", "  Doctoral thesis  "); await act(async () => name.blur());
  expect(f.calls.find(c => c.command === "workspace_rename")).toEqual({ command: "workspace_rename", args: { name: "Doctoral thesis" }, workspaceId: workspace.id });
  expect(f.changed).toHaveBeenCalledOnce();
  await act(async () => name.focus()); await input("Workspace name", " "); await act(async () => name.blur());
  expect(name.value).toBe("Research"); expect(f.calls.filter(c => c.command === "workspace_rename")).toHaveLength(1);
  await click(WORKSPACE_ICONS[1]); await click(WORKSPACE_COLORS[1]);
  expect(f.calls.filter(c => c.command === "workspace_set_appearance")).toEqual([
    { command: "workspace_set_appearance", args: { icon: WORKSPACE_ICONS[1], color: WORKSPACE_COLORS[0] }, workspaceId: workspace.id },
    { command: "workspace_set_appearance", args: { icon: WORKSPACE_ICONS[0], color: WORKSPACE_COLORS[1] }, workspaceId: workspace.id },
  ]);
  f.fail.add("workspace_rename"); await act(async () => name.focus()); await input("Workspace name", "Rejected"); await act(async () => name.blur());
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Rejected workspace_rename"); expect(f.changed).toHaveBeenCalledTimes(3);
});

it("preserves settings helper reads, empty patches, false values, reset nulls and workspace scope", async () => {
  const f = fixture();
  expect(await workspaceSettings(f.invoke, workspace.id)).toEqual(f.state);
  await workspaceSettings(f.invoke, workspace.id, {});
  const updated = await workspaceSettings(f.invoke, workspace.id, { citationStyle: null, lookups: false, findPdfOnAdd: false });
  expect(updated.effective.lookups).toBe(false); expect(updated.effective.citationStyle).toBe("apa");
  expect(f.calls).toEqual([
    { command: "store_workspace_settings", args: {}, workspaceId: workspace.id },
    { command: "store_workspace_settings", args: { patch: {} }, workspaceId: workspace.id },
    { command: "store_workspace_settings", args: { patch: { citationStyle: null, lookups: false, findPdfOnAdd: false } }, workspaceId: workspace.id },
  ]);
});

it("keeps optimistic adding-source preferences and failed-write feedback", async () => {
  const f = fixture(); await render(f.view());
  const label = "Where sources added from another source go";
  await input(label, "origin");
  expect(f.calls.at(-1)).toEqual({ command: "store_workspace_settings", args: { patch: { addFromSource: "origin" } }, workspaceId: workspace.id });
  f.fail.add("store_workspace_settings"); await input(label, "library");
  expect(container.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)?.value).toBe("library");
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Rejected store_workspace_settings");
});

it("retains indexing preferences, pause and reanalysis controls without changing the host scope", async () => {
  const f = fixture(); await render(f.view("indexing"));
  expect(container.textContent).toContain("2 PDFs use an older analysis");
  await act(async () => container.querySelector<HTMLInputElement>('[aria-label="Pause indexing"]')!.click());
  await input("Indexing on battery", "never");
  await click("Analyse");
  expect(f.calls.filter(c => c.command === "store_analysis_options")).toEqual([
    { command: "store_analysis_options", args: {}, workspaceId: workspace.id },
    { command: "store_analysis_options", args: { reanalyzeOutdated: true }, workspaceId: workspace.id },
  ]);
  expect(f.calls.find(c => c.command === "store_index_control")).toEqual({ command: "store_index_control", args: { action: "pause" }, workspaceId: workspace.id });
  expect(f.calls.find(c => (c.args.patch as any)?.battery)).toEqual({ command: "store_workspace_settings", args: { patch: { battery: "never" } }, workspaceId: workspace.id });
  expect(container.textContent).toContain("Every PDF is up to date"); expect(container.textContent).toContain("Queued 2 PDFs for analysis.");
});
