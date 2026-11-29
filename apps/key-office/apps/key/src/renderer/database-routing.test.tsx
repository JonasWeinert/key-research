// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import WorkspaceContent from "./WorkspaceContent";

vi.mock("./UserDatabasePage", () => ({ default: () => <p>Table database route</p> }));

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
  const element = document.createElement("div");
  document.body.appendChild(element);
  const root = createRoot(element);
  await act(async () => { root.render(<WorkspaceContent viewId="view" spec={{ section: "record", workspaceId: "workspace", record: original }} visible tabs={tabs} />); });
  const title = element.querySelector<HTMLInputElement>('input[aria-label="Page title"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "Research");
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { [...element.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Add icon"))!.click(); });
  await act(async () => { [...element.querySelectorAll<HTMLButtonElement>("button")].find(button => button.getAttribute("aria-label") === "Icon 📚")!.click(); });
  await act(async () => { element.querySelector<HTMLButtonElement>('[data-save-record]')!.click(); });
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ title: "Research", expectedRevision: 1, properties: { table: true, extra: "preserved", appearance: { icon: "📚" } } });
  expect((writes[0].properties as Record<string, unknown>).view).toBeUndefined();
  await act(async () => root.unmount());
  element.remove();
});
