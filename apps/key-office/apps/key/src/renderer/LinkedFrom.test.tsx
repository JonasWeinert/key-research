// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import LinkedFrom, { groupBacklinks } from "./LinkedFrom";
import type { Link } from "../../../../../../plugins/org.key.library/ui/item-links";
import type { Invoke } from "./library-api";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
const action = vi.fn();
// Typed link reads reach the same fixture host as the component's invoke (item-links.ts).
let current: Invoke = async () => { throw Error("No host"); };
(window as unknown as { key: unknown }).key = { on: () => () => {}, tabAction: action, actionWindowId: () => 7, action: (name: string, params: Record<string, unknown>) => { if (name.startsWith("ui.")) return action(name, params); const { workspaceId, ...args } = params; return current(name === "link.get" ? "store_links" : name, args, workspaceId as string); } };
afterEach(async () => { await act(async () => root.render(null)); action.mockReset(); });
const link = (id: number, anchor: string): Link => ({ id, from: { kind: "record", id: "db", anchor, title: "Table", anchorLabel: anchor.slice(4), exists: true }, to: { kind: "note", id: "n", title: "Note", exists: true }, label: null, context: null, broken: false, createdAt: 0 });
it("groups mentions by database row and opens the selected row anchor", async () => {
  const links = [link(1, "row:a"), link(2, "row:b"), link(3, "row:a")];
  expect(groupBacklinks(links).map(group => group.links.length)).toEqual([2, 1]);
  const invoke: Invoke = async <T,>(command: string) => { if (command === "store_links") return { backlinks: links, outgoing: [] } as T; throw new Error(command); };
  current = invoke;
  await act(async () => { root.render(<LinkedFrom invoke={invoke} workspaceId="w" item={{ kind: "note", id: "n" }} />); await new Promise(resolve => setTimeout(resolve, 0)); });
  const buttons = host.querySelectorAll<HTMLButtonElement>("button");
  expect(buttons).toHaveLength(2);
  expect(buttons[1].textContent).toContain("b");
  await act(async () => buttons[1].click());
  expect(action).toHaveBeenCalledWith("ui.tab.open", { windowId: 7, workspaceId: "w", target: expect.objectContaining({ section: "record", record: { id: "db" }, reveal: "row:b" }) });
});
