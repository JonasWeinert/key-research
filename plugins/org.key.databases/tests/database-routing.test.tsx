// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import * as React from "react";
import { expect, it, vi } from "vitest";
import WorkspaceContent from "../../../apps/key-office/apps/key/src/renderer/WorkspaceContent";
// Record pages are the databases and library plugins' views.
import "../ui/index";
import "../../org.key.library/ui/index";
import { TEST_WINDOW_ID, viaTabAction } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";

vi.mock("../ui/UserDatabasePage", () => ({ default: () => <p>Table database route</p> }));


function installRecordActions() {
  const key = (window as unknown as { key: { invoke: (command: string, args: Record<string, unknown>, workspaceId?: string) => Promise<unknown>; action?: unknown; actionWindowId?: () => number; tabAction: (verb: string, payload: Record<string, unknown>) => unknown } }).key;
  key.actionWindowId = () => TEST_WINDOW_ID;
  const dispatch = key.invoke;
  const routes: Record<string, string> = { "library.project.list": "workspace_projects", "library.record.save": "workspace_save_record" };
  key.action = async (name: string, params: Record<string, unknown>) => {
    if (name.startsWith("ui.")) return viaTabAction(key.tabAction, name, params);
    if (name === "library.property.list") return [];
    if (!routes[name]) throw Error(`Unexpected record action ${name}`);
    const { workspaceId, ...args } = params;
    expect(workspaceId).toBe("workspace");
    return dispatch(routes[name], args, workspaceId as string);
  };
  key.invoke = (command, args, workspaceId) => {
    if (Object.values(routes).includes(command)) throw Error(`Legacy record call ${command}`);
    return dispatch(command, args, workspaceId);
  };
}

const tabs = { tabs: [], activeTabId: "", activeViewId: "view" };
const record = (properties: Record<string, unknown>) => ({ id: "db", kind: "database", title: "Example", body: "", revision: 1, properties });

it("routes marked tables and retains the legacy saved-view page", () => {
  vi.stubGlobal("React", React);
  (window as unknown as { key: unknown }).key = { on: () => () => {}, invoke: async () => null };
  const render = (properties: Record<string, unknown>) => renderToStaticMarkup(
    <WorkspaceContent viewId="view" spec={{ section: "record", workspaceId: "workspace", record: record(properties) }} visible={true} tabs={tabs} />,
  );
  const table = render({ table: true });
  expect(table).toContain("Table database route");
  expect(table).toContain("key-database-record-page");
  expect(table).toContain("Page title");
  expect(table).toContain("Add icon");
  expect(table).not.toContain("data-save-record");
  expect(render({ table: true, sourceType: "legacy" })).toContain("Table database route");
  const legacy = render({ view: {} });
  expect(legacy).toContain("A saved database is a filtered view of workspace items");
  expect(legacy).not.toContain("Table database route");
});

it("saves a table record's title and icon through the shared record header", async () => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const writes: Record<string, unknown>[] = [];
  const original = record({ table: true, extra: "preserved" });
  (window as unknown as { key: unknown }).key = {
    on: () => () => {}, workspaces: async () => [], tabAction: async () => {},
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command === "workspace_projects") return [];
      if (command === "workspace_save_record") { writes.push(args); return { ...original, title: args.title, properties: args.properties, revision: 2 }; }
      throw new Error(command);
    },
  };
  installRecordActions();
  const element = document.createElement("div");
  document.body.appendChild(element);
  const root = createRoot(element);
  await act(async () => { root.render(<WorkspaceContent viewId="view" spec={{ section: "record", workspaceId: "workspace", record: original }} visible tabs={tabs} />); });
  // The header's save waits for typing to pause; time passes only when the test says, so a busy
  // machine cannot let it fire between the title and the icon.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const title = element.querySelector<HTMLInputElement>('input[aria-label="Page title"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Research");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { [...element.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Add icon"))!.click(); });
  await act(async () => { [...element.querySelectorAll<HTMLButtonElement>("button")].find(button => button.getAttribute("aria-label") === "Icon 📚")!.click(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(400); });
  vi.useRealTimers();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ title: "Research", expectedRevision: 1, properties: { table: true, extra: "preserved", appearance: { icon: "📚" } } });
  expect((writes[0].properties as Record<string, unknown>).view).toBeUndefined();
  await act(async () => root.unmount());
  element.remove();
}, 30_000);

it("saves edits made while an earlier table header save is in flight", async () => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const original = record({ table: true });
  const writes: Record<string, unknown>[] = [];
  const actions: { name: string; payload: Record<string, unknown> }[] = [];
  let finishFirst!: (value: unknown) => void;
  (window as unknown as { key: unknown }).key = {
    on: () => () => {}, workspaces: async () => [], tabAction: async (name: string, payload: Record<string, unknown>) => { actions.push({ name, payload }); },
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command === "workspace_projects") return [];
      if (command === "workspace_save_record") {
        writes.push(args);
        if (writes.length === 1) return new Promise(resolve => { finishFirst = resolve; });
        return { ...original, title: args.title, properties: args.properties, revision: 3 };
      }
      throw new Error(command);
    },
  };
  installRecordActions();
  const element = document.createElement("div"); document.body.appendChild(element);
  const root = createRoot(element);
  await act(async () => { root.render(<WorkspaceContent viewId="view" spec={{ section: "record", workspaceId: "workspace", record: original }} visible tabs={tabs} />); });
  const input = element.querySelector<HTMLInputElement>('input[aria-label="Page title"]')!;
  const change = (value: string) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(async () => { change("First"); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(writes).toHaveLength(1);
  await act(async () => { change("Second"); });
  await act(async () => { finishFirst({ ...original, title: "First", revision: 2 }); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ title: "Second", expectedRevision: 2 });
  expect(actions).toContainEqual({ name: "content-state", payload: { viewId: "view", dirty: true, title: "Second", recordId: "db" } });
  expect(input.value).toBe("Second");
  await act(async () => root.unmount()); element.remove();
});
