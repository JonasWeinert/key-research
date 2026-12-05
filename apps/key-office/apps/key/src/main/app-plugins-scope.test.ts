// App-scoped package actions (manifest `scope: "app"`, plugin-packages.md §2): main reads the fact,
// not the shape of the parameters, to decide whether a main-side action names a workspace.
import { describe, expect, it } from "vitest";
import { MainPlugins, PACKAGE_MAIN_SPECS } from "./app-plugins";

const scope = (name: string) => PACKAGE_MAIN_SPECS.find((s) => s.name === name)?.scope;
const takesWorkspace = (name: string) => "workspaceId" in ((PACKAGE_MAIN_SPECS.find((s) => s.name === name)!.params as { properties?: object }).properties ?? {});

const WORKSPACE_AS_DATA = ["agent.openWindow", "agent.permissions", "agent.setPermission"];

describe("app-scoped main actions", () => {
  it("marks the app-wide syncs, the agent and the browser bridge", () => {
    for (const name of ["library.zotero.pluginSyncAll", "library.zotero.databaseSyncAll", "library.endnote.syncAll", "library.bibFile.syncAll"]) expect(scope(name), name).toBe("app");
    const agent = PACKAGE_MAIN_SPECS.filter((s) => s.name.startsWith("agent.")), bridge = PACKAGE_MAIN_SPECS.filter((s) => s.name.startsWith("browserBridge."));
    expect(agent).toHaveLength(26); expect(bridge).toHaveLength(6);
    for (const spec of [...agent, ...bridge]) expect(spec.scope, spec.name).toBe("app");
    // Only the agent window's opening (the workspace the window shows) and the permission policy
    // (whose workspace's Ask/Allow/Never) name a workspace, as data: they stay the app's.
    expect([...agent, ...bridge].filter((s) => takesWorkspace(s.name)).map((s) => s.name).sort()).toEqual(WORKSPACE_AS_DATA);
  });
  it("every main action without a workspaceId says it is the app's, and every other names one", () => {
    for (const spec of PACKAGE_MAIN_SPECS) if (!WORKSPACE_AS_DATA.includes(spec.name)) expect(spec.scope === "app", spec.name).toBe(!takesWorkspace(spec.name));
  });
  it("asks a workspace action for its workspace, and an app action for none", async () => {
    const plugins = new MainPlugins([]);
    const workspace = PACKAGE_MAIN_SPECS.find((s) => s.scope !== "app" && ((s.params as { required?: string[] }).required ?? []).length === 1)!;
    await expect(plugins.runAction(workspace.name, { workspaceId: "all" })).rejects.toMatchObject({ failure: { code: "invalid_params", message: "workspaceId must name one workspace" } });
    // Past the checks, an app action without a workspace reaches its (stopped) plugin.
    await expect(plugins.runAction("library.endnote.syncAll", {})).rejects.toMatchObject({ failure: { code: "target_unavailable" } });
  });
});
