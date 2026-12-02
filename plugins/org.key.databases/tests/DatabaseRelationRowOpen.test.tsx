// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseRelationChips } from "../ui/DatabaseRelationChips";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
const action = vi.fn();
(window as unknown as { key: unknown }).key = { tabAction: action, action, actionWindowId: () => 7 };
afterEach(async () => { await act(async () => root.render(null)); action.mockReset(); });
it("opens a relation chip for a database row with its row anchor", async () => {
  const invoke: Invoke = async <T,>() => null as T;
  const ref = { kind: "record", id: "table", anchor: "row:row-42" };
  await act(async () => root.render(<DatabaseRelationChips invoke={withDatabaseActions(invoke)} workspaceId="w" value={[ref]} refs={[{ ...ref, title: "Table", anchorLabel: "Target row", exists: true }]} />));
  expect(host.textContent).toContain("Target row");
  await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
  // The database fixture's action wrapper forwards an (absent) transport-options argument.
  expect(action.mock.calls.map(call => call.slice(0, 2))).toEqual([["ui.tab.open", { windowId: 7, workspaceId: "w", target: { section: "record", record: { id: "table" }, reveal: "row:row-42" } }]]);
});
