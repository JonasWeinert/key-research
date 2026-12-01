import { describe, expect, it, vi } from "vitest";
import { ApiSettings, apiSettingsActions } from "../main/settings";
import { grant } from "../main/testing";
describe("local API Settings actions", () => {
  it("issues, configures and revokes through the package's person-only actions", async () => {
    const server = { status: () => ({ configuration: { enabled: false, port: 47616 }, listening: false }), configure: vi.fn() };
    const credentials = { list: vi.fn(async () => []), issue: vi.fn(async () => ({ client: { id: "c", name: "Agent", createdAt: "", grant: grant() }, token: "t" })), revoke: vi.fn() };
    const actions = apiSettingsActions(new ApiSettings(server, credentials));
    expect(Object.keys(actions).sort()).toEqual(["api.clients.activity", "api.clients.issue", "api.clients.revoke", "api.configure", "api.sessions.stop", "api.status"]);
    expect(await actions["api.status"]({ workspaceId: "w1" })).toMatchObject({ listening: false, clients: [] });
    expect(await actions["api.clients.issue"]({ workspaceId: "w1", name: "Agent", grant: grant() })).toMatchObject({ client: { id: "c" }, token: "t" });
    expect(credentials.issue).toHaveBeenCalledWith("Agent", grant());
    await actions["api.configure"]({ workspaceId: "w1", enabled: true, port: 47617 }); expect(server.configure).toHaveBeenCalledWith({ enabled: true, port: 47617 });
    expect(await actions["api.clients.revoke"]({ workspaceId: "w1", id: "client" })).toBeNull(); expect(credentials.revoke).toHaveBeenCalledWith("client");
    expect(await actions["api.clients.activity"]({ workspaceId: "w1", clientId: "client" })).toEqual([]);
    await expect(actions["api.sessions.stop"]({ workspaceId: "w1", id: "s" })).rejects.toThrow("Name the session");
  });
  it("does not enable a listener when credential state cannot be read", async () => {
    const configure = vi.fn(); const settings = new ApiSettings({ status: () => ({ configuration: { enabled: false, port: 47616 }, listening: false }), configure }, { list: async () => { throw Error("corrupt"); }, issue: vi.fn(), revoke: vi.fn() });
    await expect(settings.configure({ enabled: true, port: 47616 })).rejects.toThrow("corrupt"); expect(configure).not.toHaveBeenCalled();
    await expect(settings.revoke("" )).rejects.toThrow("Name");
  });
});
