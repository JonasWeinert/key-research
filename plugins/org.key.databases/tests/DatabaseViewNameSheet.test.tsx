// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { DatabaseViewNameSheet } from "../ui/DatabaseViewNameSheet";
vi.mock("../../../apps/key-office/apps/key/src/renderer/GlobalDrawer", () => ({ GlobalDrawer: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div"); document.body.appendChild(host); const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); });
it("trims and saves a view name", async () => {
  const save = vi.fn(async () => {}), close = vi.fn();
  await act(async () => root.render(<DatabaseViewNameSheet title="Add view" initial="  Research  " onSave={save} onClose={close} />));
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(save).toHaveBeenCalledWith("Research", "table");
  expect(close).toHaveBeenCalled();
});
it("closes before the save finishes", async () => {
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const close = vi.fn();
  await act(async () => root.render(<DatabaseViewNameSheet title="Add view" initial="Research" onSave={() => pending} onClose={close} />));
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(close).toHaveBeenCalledOnce();
  await act(async () => finish());
});

it.each(["table", "board", "list", "gallery", "calendar", "timeline"] as const)("creates the chosen %s layout", async layout => {
  const save = vi.fn(async () => {});
  await act(async () => root.render(<DatabaseViewNameSheet title="Add view" initial="Research" onSave={save} onClose={() => {}} />));
  const choice = [...host.querySelectorAll<HTMLButtonElement>("fieldset button")].find(button => button.textContent?.toLowerCase() === layout)!;
  expect(choice.querySelector("svg")).not.toBeNull();
  await act(async () => { choice.click(); });
  expect(choice.getAttribute("aria-pressed")).toBe("true");
  await act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(save).toHaveBeenCalledWith("Research", layout);
});
