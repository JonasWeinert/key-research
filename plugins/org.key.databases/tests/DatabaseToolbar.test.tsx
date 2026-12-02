// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { UserDatabaseToolbar } from "../ui/DatabaseToolbar";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

vi.mock("../../../apps/key-office/apps/key/src/renderer/DatabaseView", () => ({
  DatabaseColumnMenu: () => <button>Columns</button>,
  DatabaseGroupMenu: () => <button>Group</button>,
  DatabaseSortMenu: () => <button>Sort</button>,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("only offers controls that affect the current layout", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  const render = async (layout: "table" | "list" | "grid") => act(async () => root.render(
    <UserDatabaseToolbar columns={[]} storedColumns={[]} viewState={{ layout, columns: [], sorts: [] }}
      filter={null} operators={{}} invoke={withDatabaseActions(vi.fn())} workspaceId="test" search=""
      onSearch={() => {}} onViewChange={() => {}} onFilter={() => {}} onAddFromLibrary={() => {}} />
  ));
  await render("table");
  expect(host.textContent).toContain("Columns"); expect(host.textContent).toContain("Group");
  await render("list");
  expect(host.textContent).not.toContain("Columns"); expect(host.textContent).toContain("Group");
  await render("grid");
  expect(host.textContent).not.toContain("Columns"); expect(host.textContent).not.toContain("Group");
  await act(async () => root.unmount()); host.remove();
});
