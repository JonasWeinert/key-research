// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseFilterChips } from "../ui/DatabaseFilterChips";
import type { DatabaseFilter } from "../../../apps/key-office/apps/key/src/renderer/database-client";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("edits and removes a nested condition without changing its sibling", async () => {
  const first: DatabaseFilter = { kind: "condition", column: "a", op: "is", value: "One" };
  const second: DatabaseFilter = { kind: "condition", column: "b", op: "contains", value: "Old" };
  const filter: DatabaseFilter = { kind: "any", filters: [first, { kind: "not", filter: second }] };
  const change = vi.fn(); const invoke: Invoke = async <T,>() => null as T;
  await act(async () => root.render(<DatabaseFilterChips filter={filter} columns={[{ id: "a", name: "Name", type: "text", config: {} }, { id: "b", name: "Topic", type: "text", config: {} }]} operators={{ text: ["is", "contains"] }} invoke={withDatabaseActions(invoke)} workspaceId="w" onChange={change} />));
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Edit filter Topic contains Old"]')!.click(); });
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Filter value"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "New"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Apply")!.click(); });
  expect(change).toHaveBeenLastCalledWith({ kind: "any", filters: [first, { kind: "not", filter: { ...second, value: "New" } }] });
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Remove filter Topic contains Old"]')!.click(); });
  expect(change).toHaveBeenLastCalledWith({ kind: "any", filters: [first] });
});
