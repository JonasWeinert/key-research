import { describe, expect, it, vi } from "vitest";
import type { IpcMain } from "electron";
import { ApiSettings, registerApiSettingsIpc } from "../main/settings";
import { grant } from "../main/testing";
describe("local API Settings IPC", () => {
  it("authorizes every operation before issuing secrets or altering server settings", async () => {
    const server = { status: () => ({ configuration: { enabled: false, port: 47616 }, listening: false }), configure: vi.fn() };
    const credentials = { list: vi.fn(async () => []), issue: vi.fn(), revoke: vi.fn() };
    const handlers = new Map<string, (...args: any[]) => unknown>();
    const ipc = { handle: (name: string, handler: (...args: any[]) => unknown) => handlers.set(name, handler), removeHandler: (name: string) => handlers.delete(name) } as unknown as Pick<IpcMain, "handle" | "removeHandler">;
    const dispose = registerApiSettingsIpc(ipc, new ApiSettings(server, credentials), sender => { if (sender !== 7) throw Error("Only a workspace shell can manage API clients"); });
    for (const handler of handlers.values()) expect(() => handler({ sender: { id: 9 } }, "untrusted", grant())).toThrow("Only a workspace shell");
    expect(credentials.issue).not.toHaveBeenCalled(); expect(credentials.revoke).not.toHaveBeenCalled(); expect(server.configure).not.toHaveBeenCalled();
    await handlers.get("key:local-api-status")!({ sender: { id: 7 } });
    await handlers.get("key:local-api-issue")!({ sender: { id: 7 } }, "Agent", grant()); expect(credentials.issue).toHaveBeenCalledWith("Agent", grant());
    await handlers.get("key:local-api-configure")!({ sender: { id: 7 } }, { enabled: true, port: 47617 }); expect(server.configure).toHaveBeenCalledWith({ enabled: true, port: 47617 });
    await handlers.get("key:local-api-revoke")!({ sender: { id: 7 } }, "client"); expect(credentials.revoke).toHaveBeenCalledWith("client");
    dispose(); expect(handlers.size).toBe(0);
  });
  it("does not enable a listener when credential state cannot be read", async () => {
    const configure = vi.fn(); const settings = new ApiSettings({ status: () => ({ configuration: { enabled: false, port: 47616 }, listening: false }), configure }, { list: async () => { throw Error("corrupt"); }, issue: vi.fn(), revoke: vi.fn() });
    await expect(settings.configure({ enabled: true, port: 47616 })).rejects.toThrow("corrupt"); expect(configure).not.toHaveBeenCalled();
    await expect(settings.revoke("" )).rejects.toThrow("Name");
  });
});
