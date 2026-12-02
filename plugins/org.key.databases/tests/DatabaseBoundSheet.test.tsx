// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseBoundSheet } from "../ui/DatabaseBoundSheet";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { withDatabaseActions } from "../../../apps/key-office/apps/key/src/renderer/database-specimen-actions";
const notice = vi.hoisted(() => vi.fn());
vi.mock("../../../apps/key-office/apps/key/src/renderer/item-actions", () => ({ toast: notice }));
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../ui/DatabaseRelationEditor", () => ({ DatabaseRelationEditor: ({ onSave }: { onSave: (items: unknown[]) => void }) => <button onClick={() => onSave([{ kind: "source", id: "s" }])}>Choose</button> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("closes immediately and reports a failed bound-row write", async () => {
  let reject!: (reason: Error) => void;
  const pending = new Promise<void>((_, fail) => { reject = fail; });
  const close = vi.fn(); const save = vi.fn(() => pending); const invoke: Invoke = async <T,>() => null as T;
  await act(async () => root.render(<DatabaseBoundSheet invoke={withDatabaseActions(invoke)} workspaceId="w" onSave={save} onClose={close} />));
  await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Choose")!.click(); });
  expect(close).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledWith([{ kind: "source", id: "s" }]);
  await act(async () => { reject(new Error("failed")); });
  expect(notice).toHaveBeenCalledWith("Could not add these items. Try again.");
});
