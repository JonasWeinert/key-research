// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import RunControl, { useFileRunner } from "../ui/RunControl";
import type { Invoke } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import { typedHost, FILE_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; });
const plan = { supported: true, plan: { environment: { id: "venv", title: "Project .venv" }, argv: ["python", "script.py"] }, environments: [{ id: "venv", title: "Project .venv" }, { id: "system", title: "System Python" }], refreshing: false };
async function mount(invoke: Invoke, flush = async () => {}, onRun = vi.fn()) {
  typedHost(invoke, FILE_ROUTES); const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  function View() { const runner = useFileRunner("workspace", "file", flush, onRun); return <RunControl runner={runner}/>; }
  await act(async () => root.render(<React.StrictMode><View/></React.StrictMode>));
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  return { host, root, onRun };
}
it("shows the remembered environment, runs the chosen argv through Rust after saves, and refreshes", async () => {
  const calls: string[] = [], invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === "file_run_plan") return plan;
    if (command === "file_run") { calls.push("run:" + args.environmentId); return { session: 7, plan: plan.plan }; }
  });
  const { host, onRun } = await mount(invoke as Invoke, async () => { calls.push("save"); });
  const select = host.querySelector("select")!; expect(select.value).toBe("venv");
  await act(async () => { select.value = "system"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Run file"]')!.click());
  expect(calls).toEqual(["save", "run:system"]); expect(onRun).toHaveBeenCalledWith({ session: 7, plan: plan.plan });
  await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === "Refresh environments")!.click());
  expect(invoke).toHaveBeenCalledWith("file_run_plan", { id: "file", refresh: true }, "workspace");
});
it("reports save conflicts without launching and lets a stale remembered environment be replaced", async () => {
  const invoke = vi.fn(async (_command: string) => ({ ...plan, plan: null, error: "The selected environment is unavailable; choose again" }));
  const { host } = await mount(invoke as Invoke, async () => { throw Error("changed in another app"); });
  expect(host.querySelector("select")?.value).toBe("venv");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Run file"]')!.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("changed in another app");
  expect(invoke.mock.calls.every(call => call[0] === "file_run_plan")).toBe(true);
});
it("closes a late run session when the file view was removed", async () => {
  let resolve!: (run: unknown) => void; const pending = new Promise(r => { resolve = r; });
  const invoke = vi.fn(async (command: string) => command === "file_run_plan" ? plan : command === "file_run" ? pending : undefined);
  const { host, onRun } = await mount(invoke as Invoke);
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Run file"]')!.click());
  await cleanup?.(); cleanup = undefined;
  await act(async () => { resolve({ session: 9, plan: plan.plan }); await pending; });
  expect(onRun).not.toHaveBeenCalled(); expect(invoke).toHaveBeenCalledWith("file_terminal_close", { session: 9 }, "workspace");
});
