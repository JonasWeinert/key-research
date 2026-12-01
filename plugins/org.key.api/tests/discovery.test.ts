import { describe, expect, it, vi } from "vitest";
import { ActionCatalogueService, type ActionHosts } from "../../../apps/key-office/apps/key/src/main/actions";
import { ExternalActions } from "../main/dispatch";
import { fixture, grant } from "../main/testing";
import { uiActionSpecs } from "../../../apps/key-office/apps/key/src/shared/actions-ui";
describe("reserved metadata discovery", () => {
  it("runs known library and UI calls without discovering or starting unavailable Office engines", async () => {
    const f = fixture(), office = { list: vi.fn(async () => { throw Error("Office unavailable"); }), run: vi.fn() };
    const service = new ActionCatalogueService({ desktop: f.desktop as ActionHosts["desktop"], office, ui: { list: uiActionSpecs, run: (name, params) => f.service.run(name, params) } });
    const api = new ExternalActions({ catalogue: service, credentials: { current: async () => ({ id: "c", name: "Agent", createdAt: "", grant: grant() }) } });
    expect(await api.run("c", "w1", "library.summary.get", { workspaceId: "w1" })).toMatchObject({ ok: true });
    expect(await api.run("c", "w1", "ui.context", {})).toMatchObject({ ok: true });
    expect(await api.run("c", "w1", "library.missing", { workspaceId: "w1" })).toMatchObject({ ok: false, error: { code: "unknown_action" } });
    expect(office.list).not.toHaveBeenCalled(); expect(office.run).not.toHaveBeenCalled();
    const spec = await service.describe("library.summary.get", "w1"); spec!.params.type = "changed"; expect((await service.describe("library.summary.get", "w1"))?.params.type).toBe("object");
  });
  it("discovers main metadata through its reserved export without desktop or Office discovery", async () => {
    const spec = { ...(await fixture().service.list("w1")).actions[0], name: "workspace.get", target: "main" as const };
    const office = { list: vi.fn(), run: vi.fn() }, desktop = vi.fn();
    const main = { handles: () => true, list: vi.fn(async () => [spec]), run: vi.fn() };
    const service = new ActionCatalogueService({ desktop, office, main });
    expect(await service.describe("workspace.get", "w1")).toEqual(spec); expect(main.list).toHaveBeenCalledWith("w1"); expect(office.list).not.toHaveBeenCalled(); expect(desktop).not.toHaveBeenCalled();
  });
});
