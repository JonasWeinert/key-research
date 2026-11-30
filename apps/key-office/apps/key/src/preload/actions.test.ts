import { EventEmitter } from "node:events";
import type { IpcRenderer } from "electron";
import { expect, it, vi } from "vitest";
import { actionCaller, rendererActionBridge } from "./actions";

it("subscribes/replies only on the real action channels and removes the exact listener", () => {
  const ipc = Object.assign(new EventEmitter(), { send: vi.fn() });
  const bridge = rendererActionBridge(ipc as unknown as IpcRenderer), listener = vi.fn();
  const stop = bridge.onActionRequest(listener), request = { requestId: "r", action: "ui.context", params: { windowId: 2 } };
  ipc.emit("key:action-request", { sender: "private Electron event" }, request);
  expect(listener).toHaveBeenCalledWith(request);
  bridge.actionResult("r", { ok: true, result: { views: [] } });
  expect(ipc.send).toHaveBeenCalledWith("key:action-result", "r", { ok: true, result: { views: [] } });
  stop(); expect(ipc.listenerCount("key:action-request")).toBe(0);
  ipc.emit("key:action-request", {}, request); expect(listener).toHaveBeenCalledOnce();
});

it("captures gesture and forwards transport separately while retaining structured errors", async () => {
  const invoke = vi.fn(async () => ({ ok: true, result: ["unchanged"] }));
  let active = true;
  const run = actionCaller({ invoke }, () => active);
  const params = { workspaceId: "one" }, options = { supersede: "library:list", background: false };
  expect(await run("library.summary.get", params, options)).toEqual(["unchanged"]);
  expect(invoke).toHaveBeenLastCalledWith("key:action", "library.summary.get", params, { ...options, gesture: true });
  expect(options).toEqual({ supersede: "library:list", background: false });
  active = false;
  await run("library.summary.get", params);
  expect(invoke).toHaveBeenLastCalledWith("key:action", "library.summary.get", params, undefined);
  invoke.mockResolvedValueOnce({ ok: false, error: { action: "library.summary.get", code: "execution_failed", message: "Disk failure" } } as never);
  await expect(run("library.summary.get", params)).rejects.toMatchObject({ failure: { action: "library.summary.get", message: "Disk failure" } });
});
