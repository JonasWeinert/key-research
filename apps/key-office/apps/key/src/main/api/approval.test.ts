import { describe, expect, it, vi } from "vitest";
import { fixture, grant } from "./testing";
import { ApiWriteApproval, externalSpec } from "./approval";
import { needsConfirmation } from "./dispatch";
import type { ActionSpec } from "../../shared/actions";
const spec = { name: "office.document.close", mutates: false } as ActionSpec;
const ran = (f: ReturnType<typeof fixture>, action: string) => (f.desktop.mock.calls as unknown as [string, { action?: string }][]).filter(([command, args]) => command === "actions_run" && args?.action === action).length;
describe("external write approval", () => {
  it("asks for destructive writes only, unless the grant pre-approves them", async () => {
    const confirm = vi.fn(async () => false); const f = fixture({ preapprovedDestructive: false }, { confirm });
    await f.api.run("client", "w1", "library.summary.get", { workspaceId: "w1" });
    await f.api.run("client", "w1", "ui.tab.close", { windowId: 1, tabId: "t1" }); expect(f.close).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
    await expect(f.api.run("client", "w1", "note.delete", { workspaceId: "w1", id: "n" })).rejects.toMatchObject({ code: "confirmation_required" });
    expect(confirm).toHaveBeenCalledTimes(1); expect(ran(f, "note.delete")).toBe(0);
    confirm.mockResolvedValue(true); await f.api.run("client", "w1", "note.delete", { workspaceId: "w1", id: "n" }); expect(ran(f, "note.delete")).toBe(1);
    const trusted = fixture({}, { confirm }); await trusted.api.run("client", "w1", "note.delete", { workspaceId: "w1", id: "n" });
    expect(confirm).toHaveBeenCalledTimes(2); expect(ran(trusted, "note.delete")).toBe(1);
  });
  it("always asks before a sealed OS service, and needs the os permission for any OS service", async () => {
    const confirm = vi.fn(async () => false), f = fixture({ preapprovedDestructive: true }, { confirm });
    await expect(f.api.run("client", "w1", "os.dialog.open", { windowId: 1 })).rejects.toMatchObject({ code: "confirmation_required" });
    expect(confirm).toHaveBeenCalledTimes(1);
    const client = { id: "c", name: "Agent", createdAt: "", grant: grant() };
    expect(needsConfirmation(client, { name: "os.drag.start" })).toBe(true);
    expect(needsConfirmation(client, { name: "os.share.show" })).toBe(false);
    const denied = fixture({ os: ["share"], openExternalUrl: false }, { confirm });
    await expect(denied.api.run("client", "w1", "os.dialog.open", { windowId: 1 })).rejects.toMatchObject({ code: "scope_denied", message: expect.stringContaining("os [dialogs]") });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect((await denied.api.list("client", "w1")).actions.filter(action => action.name.startsWith("os.")).map(action => action.name)).toEqual(["os.share.show"]);
    await expect(denied.api.run("client", "w1", "os.url.open", { windowId: 1, url: "https://example.org" })).rejects.toMatchObject({ code: "scope_denied", message: "This action needs the openExternalUrl permission" });
    // Links are their own permission (plugins.md §2.7), not an OS service, and never ask.
    const links = fixture({ os: [], openExternalUrl: true }, { confirm });
    expect((await links.api.list("client", "w1")).actions.filter(action => action.name.startsWith("os.")).map(action => action.name)).toEqual(["os.url.open"]);
    expect(needsConfirmation(client, { name: "os.url.open" })).toBe(false);
    await expect(denied.api.run("client", "w1", "os.file.reveal", { windowId: 1, path: "/etc/hosts" })).rejects.toMatchObject({ code: "scope_denied" });
    await expect(fixture({ fileRoots: [] }).api.run("client", "w1", "os.file.reveal", { windowId: 1, path: "/etc/hosts" })).rejects.toMatchObject({ status: 403 });
  });
  it("rechecks revocation and the grant after waiting for approval", async () => {
    const f = fixture({ preapprovedDestructive: false }, { confirm: async () => { f.revoke(); return true; } });
    await expect(f.api.run("client", "w1", "note.delete", { workspaceId: "w1", id: "n" })).rejects.toMatchObject({ status: 401 }); expect(ran(f, "note.delete")).toBe(0);
    const moved = fixture({ preapprovedDestructive: true }, { confirm: async () => { const windows = moved.windows(); windows[0].workspaceId = "w2"; moved.replaceWindows(windows); return true; } });
    await expect(moved.api.run("client", "w1", "os.dialog.open", { windowId: 1 })).rejects.toMatchObject({ status: 403 });
  });
  it("serializes and bounds native prompts, recovering from a failed dialog", async () => {
    let release!: (value: boolean) => void; const show = vi.fn(() => new Promise<boolean>(resolve => { release = resolve; })); const approval = new ApiWriteApproval(show);
    const client = { id: "c", name: "Agent", createdAt: "", grant: grant() };
    const requests = Array.from({ length: 8 }, () => approval.request(client, spec, "w1"));
    expect(await approval.request(client, spec, "w1")).toBe(false);
    for (let i = 0; i < 8; i++) { await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(i + 1)); release(true); expect(await requests[i]).toBe(true); }
    expect(await new ApiWriteApproval(async () => { throw Error("closed"); }).request(client, spec, "w1")).toBe(false);
  });
  it("corrects the two understated Office effects without changing parameter schemas", () => {
    expect(externalSpec(spec)).toEqual({ ...spec, mutates: true }); expect(externalSpec({ ...spec, name: "office.document.exportFor" }).mutates).toBe(true);
    const read = { ...spec, name: "office.document.info" }; expect(externalSpec(read)).toBe(read);
  });
});
