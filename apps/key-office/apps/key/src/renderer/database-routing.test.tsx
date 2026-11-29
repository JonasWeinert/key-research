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
  expect(render({ table: true })).toContain("Table database route");
  expect(render({ table: true, sourceType: "legacy" })).toContain("Table database route");
  const legacy = render({ view: {} });
  expect(legacy).toContain("A saved database is a filtered view of workspace items");
  expect(legacy).not.toContain("Table database route");
});
