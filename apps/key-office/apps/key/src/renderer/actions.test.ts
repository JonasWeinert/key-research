// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { RendererActions, installRendererActions, type RendererActionBridge } from "./actions";
import { RendererActionRouter } from "../main/actions-routing";
import type { RendererActionRequest, UiSelection } from "../shared/actions-ui";

function transport() {
  let listener: ((request: RendererActionRequest) => void) | undefined;
  const bridge: RendererActionBridge = {
    onActionRequest: callback => { listener = callback; return () => { listener = undefined; }; },
    actionResult: vi.fn(),
  };
  return { bridge, send: (request: RendererActionRequest) => listener?.(request), listening: () => !!listener };
}
describe("renderer action execution", () => {
  it("reads real focus and per-view selection as independent context snapshots", () => {
    const actions = new RendererActions(document), host = document.createElement("div");
    host.dataset.contentView = 'view-"quoted'; host.innerHTML = '<input aria-label="Source title">'; document.body.append(host); host.querySelector("input")!.focus();
    const ids = ["s1"], off = actions.register('view-"quoted', { workspaceId: "w", visible: () => true, selection: () => ({ kind: "source", ids }), setSelection: selected => ({ kind: "source", ids: selected }) });
    const context = actions.context(); expect(context.focus).toEqual({ viewId: 'view-"quoted', role: "input", label: "Source title" });
    expect(context.views[0]).toEqual({ viewId: 'view-"quoted', workspaceId: "w", visible: true, selection: { kind: "source", ids: ["s1"] }, capabilities: ["selection"] });
    context.views[0].selection!.ids.push("mutated"); expect(ids).toEqual(["s1"]);
    off(); host.remove(); expect(actions.context().views).toEqual([]);
  });
  it("selects and reveals only the named visible adapter, with no fallback to focused state", async () => {
    const actions = new RendererActions(document), one = vi.fn((ids: string[]) => ({ kind: "source", ids })), two = vi.fn((ids: string[]) => ({ kind: "source", ids })), reveal = vi.fn(() => true);
    const stop = actions.register("one", { workspaceId: "w", visible: () => true, setSelection: one });
    actions.register("two", { workspaceId: "w", visible: () => true, setSelection: two, reveal });
    expect(await actions.run("ui.selection.set", { windowId: 1, viewId: "two", ids: ["b", "a"] })).toEqual({ kind: "source", ids: ["b", "a"] });
    expect(one).not.toHaveBeenCalled(); expect(two).toHaveBeenCalledOnce();
    expect(await actions.run("ui.reveal", { windowId: 1, viewId: "two", anchor: { kind: "text", text: "quote" } })).toEqual({ found: true });
    expect(reveal).toHaveBeenCalledWith({ kind: "text", text: "quote" });
    expect(() => actions.register("two", { workspaceId: "w", visible: () => true })).toThrow(/already registered/);
    stop(); await expect(actions.run("ui.selection.set", { windowId: 1, viewId: "one", ids: [] })).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  });
  it("rejects hidden/unmounted/unsupported views and reports malformed inputs or execution failures", async () => {
    const actions = new RendererActions(document), select = vi.fn();
    actions.register("hidden", { workspaceId: "w", visible: () => false, setSelection: select });
    actions.register("plain", { workspaceId: "w", visible: () => true });
    actions.register("broken", { workspaceId: "w", visible: () => true, reveal: () => { throw Error("Engine stopped"); } });
    for (const viewId of ["hidden", "plain", "gone"]) expect(await actions.reply("ui.selection.set", { windowId: 1, viewId, ids: ["s"] })).toMatchObject({ ok: false, error: { code: "target_unavailable" } });
    expect(select).not.toHaveBeenCalled();
    expect(await actions.reply("ui.selection.set", { viewId: "plain", ids: [] })).toMatchObject({ ok: false, error: { code: "invalid_params" } });
    expect(await actions.reply("ui.reveal", { windowId: 1, viewId: "broken", anchor: { kind: "text", text: "quote" } })).toEqual({ ok: false, error: { action: "ui.reveal", code: "execution_failed", message: "Engine stopped" } });
  });
  it("correlates concurrent requests through the actual main router, including structured failures", async () => {
    const port = transport(), actions = new RendererActions(document);
    const resolvers: ((result: UiSelection) => void)[] = [];
    actions.register("view", { workspaceId: "w", visible: () => true, setSelection: () => new Promise(resolve => resolvers.push(resolve)) });
    const router = new RendererActionRouter(windowId => windowId === 2 ? { windowId: 2, alive: () => true, send: port.send, onClosed: () => () => {} } : undefined);
    vi.mocked(port.bridge.actionResult).mockImplementation((id, reply) => { router.receive(2, id, reply); });
    const stop = installRendererActions(port.bridge, actions);
    const first = router.run("ui.selection.set", { windowId: 2, viewId: "view", ids: ["a"] }), second = router.run("ui.selection.set", { windowId: 2, viewId: "view", ids: ["b"] });
    resolvers[1]({ kind: "source", ids: ["b"] }); expect(await second).toEqual({ kind: "source", ids: ["b"] });
    resolvers[0]({ kind: "source", ids: ["a"] }); expect(await first).toEqual({ kind: "source", ids: ["a"] });
    await expect(router.run("ui.selection.set", { windowId: 2, viewId: "missing", ids: [] })).rejects.toMatchObject({ failure: { action: "ui.selection.set", code: "target_unavailable" } });
    expect(router.pendingCount).toBe(0); stop(); router.dispose();
  });
  it("deduplicates request ids, releases subscriptions and suppresses late replies after disposal", async () => {
    const actions = new RendererActions(document), port = transport();
    let resolve!: (selection: UiSelection) => void;
    const select = vi.fn(() => new Promise<UiSelection>(done => { resolve = done; }));
    actions.register("view", { workspaceId: "w", visible: () => true, setSelection: select });
    const stop = installRendererActions(port.bridge, actions), request = { requestId: "r", action: "ui.selection.set", params: { windowId: 1, viewId: "view", ids: [] } };
    port.send(request); port.send(request); expect(select).toHaveBeenCalledOnce();
    stop(); expect(port.listening()).toBe(false); resolve({ kind: "source", ids: [] }); await Promise.resolve(); await Promise.resolve();
    expect(port.bridge.actionResult).not.toHaveBeenCalled();
    const next = installRendererActions(port.bridge, actions); port.send({ requestId: "next", action: "ui.context", params: { windowId: 1 } });
    await vi.waitFor(() => expect(port.bridge.actionResult).toHaveBeenCalledWith("next", expect.objectContaining({ ok: true })));
    port.send({ requestId: "next", action: "ui.context", params: { windowId: 1 } }); await Promise.resolve();
    expect(port.bridge.actionResult).toHaveBeenCalledTimes(1); next();
  });
  it("bounds in-flight work in the renderer and frees capacity after completion", async () => {
    const actions = new RendererActions(document), port = transport();
    const resolvers: ((selection: UiSelection) => void)[] = [];
    actions.register("view", { workspaceId: "w", visible: () => true, setSelection: () => new Promise(resolve => resolvers.push(resolve)) });
    const stop = installRendererActions(port.bridge, actions);
    for (let i = 0; i < 129; i++) port.send({ requestId: String(i), action: "ui.selection.set", params: { windowId: 1, viewId: "view", ids: [] } });
    expect(resolvers).toHaveLength(128);
    expect(port.bridge.actionResult).toHaveBeenCalledWith("128", { ok: false, error: { action: "ui.selection.set", code: "target_unavailable", message: "Too many pending renderer actions" } });
    resolvers.forEach(resolve => resolve({ kind: "source", ids: [] }));
    await vi.waitFor(() => expect(port.bridge.actionResult).toHaveBeenCalledTimes(129));
    port.send({ requestId: "next", action: "ui.context", params: { windowId: 1 } });
    await vi.waitFor(() => expect(port.bridge.actionResult).toHaveBeenCalledTimes(130)); stop();
  });
});
