import { EventEmitter } from "node:events";
import type { IpcRenderer } from "electron";
import { expect, it, vi } from "vitest";
import { rendererActionBridge } from "./actions";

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
