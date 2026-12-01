import { expect, it, vi } from "vitest";
import { typedHost, FILE_ROUTES } from "../../../apps/key-office/apps/key/src/renderer/test-action-host";
import { runFile } from "../ui/run-controller";
it("settles saves before handing the Rust run session to its terminal", async () => {
  const calls: string[] = [];
  const invoke = vi.fn(async () => { calls.push("run"); return { session: 7, plan: { argv: ["python", "/file.py"], environment: { id: "venv", title: "venv" } } }; });
  const result = await runFile((typedHost(invoke, FILE_ROUTES), "workspace"), "file", async () => { calls.push("save"); }, () => { calls.push("terminal"); }, "venv");
  expect(calls).toEqual(["save", "run", "terminal"]); expect(result.session).toBe(7);
  expect(invoke).toHaveBeenCalledWith("file_run", { id: "file", environmentId: "venv" }, "workspace");
});
it("does not run after a failed save", async () => {
  const invoke = vi.fn();
  await expect(runFile((typedHost(invoke, FILE_ROUTES), "w"),"f",async () => { throw Error("conflict"); },() => {})).rejects.toThrow("conflict");
  expect(invoke).not.toHaveBeenCalled();
});
