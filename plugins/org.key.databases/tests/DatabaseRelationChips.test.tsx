// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseRelationChips } from "../ui/DatabaseRelationChips";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
const open = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", () => ({ itemIcon: () => "note", openItemAt: open }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); open.mockReset(); });
it("renders resolved titles and icons, opens existing refs, and marks missing ones", async () => {
  const invoke: Invoke = async <T,>() => null as T;
  await act(async () => root.render(<DatabaseRelationChips invoke={withDatabaseActions(invoke)} workspaceId="w" value={[{ kind: "note", id: "n" }, { kind: "source", id: "missing" }]} refs={[{ kind: "note", id: "n", title: "My note", exists: true }, { kind: "source", id: "missing", title: "Old source", exists: false }]} />));
  const buttons = host.querySelectorAll<HTMLButtonElement>("button");
  expect(buttons[0].textContent).toContain("My note");
  expect(buttons[0].querySelector("svg")).not.toBeNull();
  await act(async () => buttons[0].click());
  expect(open).toHaveBeenCalledWith({ kind: "note", id: "n" }, "tab", "My note", "w", withDatabaseActions(invoke));
  expect(buttons[1].textContent).toContain("Missing");
  expect(buttons[1].disabled).toBe(true);
  await act(async () => buttons[1].click());
  expect(open).toHaveBeenCalledTimes(1);
});

it("shows the omitted sub-item count and opens its paging control", async () => {
  const more = vi.fn();
  const refs = [{ kind: "record", id: "db", anchor: "row:c" }];
  await act(async () => root.render(<DatabaseRelationChips value={{ refs, more: 19992 }} refs={[]} invoke={withDatabaseActions(async <T,>() => null as T)} workspaceId="w" onMore={more} />));
  const button = [...host.querySelectorAll("button")].find(button => button.textContent === "+19992 more");
  expect(button).toBeDefined();
  await act(async () => button!.click());
  expect(more).toHaveBeenCalledOnce();
});
