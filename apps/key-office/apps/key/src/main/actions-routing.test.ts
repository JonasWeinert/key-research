import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RendererActionRouter, registerRendererActionReplies, rendererActionTarget, type RendererActionRequest, type RendererActionTarget } from "./actions-routing";
import type { BrowserWindow, IpcMain } from "electron";

function target(windowId: number) {
  let alive = true;
  const listeners = new Set<() => void>(), requests: RendererActionRequest[] = [];
  const port: RendererActionTarget = { windowId, alive: () => alive, send: request => { requests.push(request); }, onClosed: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
  return { port, requests, listeners, close: () => { alive = false; [...listeners].forEach(listener => listener()); } };
}
describe("renderer action routing", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("routes explicitly and correlates concurrent out-of-order results without focus lookups", async () => {
    const first = target(1), second = target(2), resolver = vi.fn((id: number) => id === 1 ? first.port : second.port);
    const router = new RendererActionRouter(resolver);
    const params = { windowId: 2, tabId: "b", anchor: { page: 3 } };
    const one = router.run("ui.tab.open", { windowId: 1, itemId: "a" });
    const two = router.run("ui.reader.reveal", params); params.anchor.page = 99;
    expect(second.requests[0].params.anchor).toEqual({ page: 3 });
    expect(resolver.mock.calls).toEqual([[1], [2]]);
    expect(router.receive(1, second.requests[0].requestId, { ok: true, result: "wrong sender" })).toBe(false);
    router.receive(2, second.requests[0].requestId, { ok: true, result: { page: 3 } });
    router.receive(1, first.requests[0].requestId, { ok: true, result: { tabId: "a" } });
    expect(await two).toEqual({ page: 3 }); expect(await one).toEqual({ tabId: "a" });
    expect(router.pendingCount).toBe(0); expect(first.listeners.size + second.listeners.size).toBe(0);
    expect(router.receive(1, first.requests[0].requestId, { ok: true, result: "stale" })).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects closed and nonexistent targets and never silently redirects to another window", async () => {
    const first = target(1), router = new RendererActionRouter(id => id === 1 ? first.port : undefined);
    await expect(router.run("ui.tab.open", { windowId: 2 })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    const pending = router.run("ui.tab.open", { windowId: 1 });
    const assertion = expect(pending).rejects.toMatchObject({ failure: { code: "target_unavailable", message: "The specified window closed" } });
    first.close(); await assertion;
    await expect(router.run("ui.tab.open", { windowId: 1 })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    expect(router.pendingCount).toBe(0); expect(first.listeners.size).toBe(0);
  });
  it("bounds pending work and releases timers/listeners on timeout and disposal", async () => {
    const first = target(1), router = new RendererActionRouter(() => first.port, 50, 1);
    const pending = router.run("ui.tab.open", { windowId: 1 });
    const assertion = expect(pending).rejects.toMatchObject({ failure: { message: "Renderer action timed out" } });
    await expect(router.run("ui.tab.open", { windowId: 1 })).rejects.toMatchObject({ failure: { message: "Too many pending renderer actions" } });
    await vi.advanceTimersByTimeAsync(50); await assertion;
    const next = router.run("ui.tab.open", { windowId: 1 });
    const stopped = expect(next).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    router.dispose(); await stopped;
    await expect(router.run("ui.tab.open", { windowId: 1 })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    expect(vi.getTimerCount()).toBe(0); expect(first.listeners.size).toBe(0);
  });
  it("cleans up send failures, closure during subscription and malformed responses", async () => {
    const first = target(1); first.port.send = () => { throw Error("Destroyed contents"); };
    const router = new RendererActionRouter(() => first.port);
    await expect(router.run("ui.tab.open", { windowId: 1 })).rejects.toThrow("Destroyed contents");
    expect(first.listeners.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
    const stop = vi.fn(); first.port.onClosed = listener => { listener(); return stop; };
    await expect(router.run("ui.tab.open", { windowId: 1 })).rejects.toThrow("closed"); expect(stop).toHaveBeenCalledOnce();
    const second = target(2), other = new RendererActionRouter(() => second.port);
    const pending = other.run("ui.tab.open", { windowId: 2 });
    const assertion = expect(pending).rejects.toMatchObject({ failure: { code: "execution_failed" } });
    other.receive(2, second.requests[0].requestId, { ok: false, error: { action: "different.action", code: "invalid_params", message: "wrong action" } });
    await assertion; expect(other.pendingCount).toBe(0);
  });
  it("preserves structured renderer errors and rejects implicit/non-JSON parameters", async () => {
    const first = target(1), router = new RendererActionRouter(() => first.port);
    for (const windowId of [undefined, 0, -1, 1.5, "1"]) await expect(router.run("ui.tab.open", { windowId })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
    await expect(router.run("ui.tab.open", { windowId: 1, callback: () => {} })).rejects.toMatchObject({ failure: { code: "invalid_params" } });
    const pending = router.run("ui.tab.open", { windowId: 1 });
    const failure = { action: "ui.tab.open", code: "invalid_params", message: "itemId is required" };
    const assertion = expect(pending).rejects.toMatchObject({ failure });
    router.receive(1, first.requests[0].requestId, { ok: false, error: failure }); await assertion;
  });
  it("uses actual Electron adapter event names and authorizes reply ownership at the IPC boundary", async () => {
    const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() });
    const window = Object.assign(new EventEmitter(), { id: 2, webContents: contents, isDestroyed: () => false });
    const port = rendererActionTarget(window as unknown as BrowserWindow);
    const router = new RendererActionRouter(() => port);
    const ipc = new EventEmitter();
    const remove = registerRendererActionReplies(ipc as unknown as Pick<IpcMain, "on" | "removeListener">, router, sender => sender === 20 ? 2 : undefined);
    const pending = router.run("ui.tab.open", { windowId: 2, itemId: "a" });
    const [channel, request] = contents.send.mock.calls[0]; expect(channel).toBe("key:action-request");
    ipc.emit("key:action-result", { sender: { id: 99 } }, request.requestId, { ok: true, result: "spoof" });
    expect(router.pendingCount).toBe(1);
    ipc.emit("key:action-result", { sender: { id: 20 } }, request.requestId, { ok: true, result: { tabId: "a" } });
    expect(await pending).toEqual({ tabId: "a" });
    expect(contents.listenerCount("destroyed") + contents.listenerCount("render-process-gone") + window.listenerCount("closed")).toBe(0);
    remove(); expect(ipc.listenerCount("key:action-result")).toBe(0);
    const gone = router.run("ui.tab.open", { windowId: 2 });
    const assertion = expect(gone).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
    contents.emit("render-process-gone"); await assertion;
  });
});
