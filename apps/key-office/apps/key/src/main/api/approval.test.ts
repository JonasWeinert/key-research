import { describe, expect, it, vi } from "vitest";
import { fixture, grant } from "./testing";
import { ApiWriteApproval, externalSpec } from "./approval";
import type { ActionSpec } from "../../shared/actions";
const spec = { name: "office.document.close", mutates: false } as ActionSpec;
describe("external write approval", () => {
  it("requires explicit approval for writes and never asks for reads or pre-approved writes", async () => {
    const confirm = vi.fn(async () => false); const f = fixture({ preapprovedWrites: false }, { confirm });
    await f.api.run("client", "w1", "library.summary.get", { workspaceId: "w1" }); expect(confirm).not.toHaveBeenCalled();
    await expect(f.api.run("client", "w1", "ui.tab.close", { windowId: 1, tabId: "t1" })).rejects.toMatchObject({ code: "confirmation_required" }); expect(f.close).not.toHaveBeenCalled();
    confirm.mockResolvedValue(true); await f.api.run("client", "w1", "ui.tab.close", { windowId: 1, tabId: "t1" }); expect(f.close).toHaveBeenCalledTimes(1);
    const trusted = fixture({}, { confirm }); await trusted.api.run("client", "w1", "ui.tab.close", { windowId: 1, tabId: "t1" }); expect(confirm).toHaveBeenCalledTimes(2);
  });
  it("rechecks revocation and live window ownership after waiting for approval", async () => {
    const f = fixture({ preapprovedWrites: false }, { confirm: async () => { f.revoke(); return true; } });
    await expect(f.api.run("client", "w1", "ui.tab.close", { windowId: 1, tabId: "t1" })).rejects.toMatchObject({ status: 401 }); expect(f.close).not.toHaveBeenCalled();
    const moved = fixture({ preapprovedWrites: false }, { confirm: async () => { const windows = moved.windows(); windows[0].workspaceId = "w2"; moved.replaceWindows(windows); return true; } });
    await expect(moved.api.run("client", "w1", "ui.tab.close", { windowId: 1, tabId: "t1" })).rejects.toMatchObject({ status: 403 }); expect(moved.close).not.toHaveBeenCalled();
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
