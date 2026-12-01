import { describe, expect, it, vi } from "vitest";
import { fixture } from "../main/testing";
describe("external action authorization", () => {
  it("uses real B1 discovery and invocation with explicit workspace routing", async () => {
    const { api, desktop, desktopCatalogue } = fixture();
    expect((await api.list("client", "w1")).actions.slice(0, desktopCatalogue.actions.length)).toEqual(desktopCatalogue.actions);
    expect(await api.run("client", "w1", "library.summary.get", { workspaceId: "w1" })).toEqual({ ok: true, result: { total: 7 } });
    expect(desktop).toHaveBeenLastCalledWith("actions_run", { action: "library.summary.get", params: { workspaceId: "w1" } }, "w1");
  });
  it("refuses write, workspace, action and aggregate scopes without dispatch", async () => {
    const { api, desktop } = fixture({ readOnly: true, preapprovedDestructive: false, workspaceIds: ["w1"], actionNames: ["library.summary.get", "library.source.update"] });
    await expect(api.run("client", "w1", "library.source.update", { workspaceId: "w1", ids: ["s"], edit: { patch: { title: "x" } } })).rejects.toMatchObject({ status: 403 });
    await expect(api.run("client", "w1", "library.summary.get", { workspaceId: "w2" })).rejects.toMatchObject({ status: 403 });
    await expect(api.run("client", "w1", "library.source.get", { workspaceId: "w1", id: "s" })).rejects.toMatchObject({ status: 403 });
    await expect(api.list("client", "w2")).rejects.toMatchObject({ status: 403 });
    await expect(api.list("client", "all")).rejects.toMatchObject({ status: 400 });
    expect(desktop.mock.calls.every(([command]) => command === "actions_list")).toBe(true);
  });
  it("routes only the named live window and filters scoped context without focus lookup", async () => {
    const { api, activate, windows, replaceWindows } = fixture({ workspaceIds: ["w1"] });
    const context = await api.run("client", "w1", "ui.context", {});
    expect(context).toMatchObject({ ok: true, result: { windows: [{ windowId: 1 }] } });
    if (context.ok) expect((context.result as { windows: unknown[] }).windows).toHaveLength(1);
    await api.run("client", "w1", "ui.tab.activate", { windowId: 1, tabId: "t1" }); expect(activate).toHaveBeenCalledWith("t1");
    await expect(api.run("client", "w1", "ui.tab.activate", { windowId: 2, tabId: "t2" })).rejects.toMatchObject({ status: 403 });
    const mixed = windows(); mixed[0].tabs[0].views.push({ viewId: "v2", workspaceId: "w2", kind: "note", title: "Private" }); replaceWindows(mixed);
    await expect(api.run("client", "w1", "ui.tab.activate", { windowId: 1, tabId: "t1" })).rejects.toMatchObject({ status: 403 });
    expect(activate).toHaveBeenCalledTimes(1);
  });
  it("retains original closed-input, stale-window and unknown-action failures", async () => {
    const { api, service } = fixture();
    for (const [name, input] of [["ui.tab.activate", { windowId: 1, tabId: "t1", extra: true }], ["ui.tab.close", { windowId: 99, tabId: "t1" }], ["library.missing", { workspaceId: "w1" }], ["ui.context", []]] as const) expect(await api.run("client", "w1", name, input)).toEqual(await service.reply(name, input as never));
  });
  it("refuses renderer context when its window moves workspaces during the read", async () => {
    const f = fixture({ workspaceIds: ["w1"] });
    const original = f.service.reply.bind(f.service);
    vi.spyOn(f.service, "reply").mockImplementation(async (name, params, options) => {
      if (name === "ui.context" && params.windowId === 1) {
        const windows = f.windows(); windows[0].workspaceId = "w2";
        windows[0].tabs[0].views[0].workspaceId = "w2"; f.replaceWindows(windows);
        return { ok: true, result: { windows, renderer: { focus: { label: "Private renderer text" }, views: [] } } };
      }
      return original(name, params, options);
    });
    await expect(f.api.run("client", "w1", "ui.context", { windowId: 1 })).rejects.toMatchObject({ status: 403, code: "scope_denied" });
  });
  it("rechecks revocation after catalogue discovery", async () => {
    const { api, credentials, revoke, desktop } = fixture();
    credentials.current.mockImplementationOnce(async () => { revoke(); return { id: "client", name: "old", createdAt: "", grant: { readOnly: false, preapprovedDestructive: true, workspaceIds: null, actionNames: null, os: [], openExternalUrl: false, fileRoots: [] } }; });
    await expect(api.run("client", "w1", "library.summary.get", { workspaceId: "w1" })).rejects.toMatchObject({ status: 401 });
    expect(desktop.mock.calls.every(([command]) => command === "actions_list")).toBe(true);
  });
});
