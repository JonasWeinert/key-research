// org.key.api in main: the local HTTP API and MCP server, activated by the kernel (app-plugins.ts).
import { app } from "electron";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { bundledAddin } from "../../../integrations/installer/external-addin";
import { approvalDetails } from "./approval";
import { refreshAddinGrants } from "./pairing";
import { LocalApiRuntime } from "./runtime";
import { apiSettingsActions } from "./settings";
import { ApiSessionHost } from "./sessions";
import { API_SESSIONS_SEAM } from "./api-sessions";
import { kernel } from "../../../apps/key-office/apps/key/src/main/kernel/client";

const plugin: MainPlugin = {
  id: "org.key.api",
  async activate(context) {
    let runtime: LocalApiRuntime | undefined;
    // A client's write is a fact on the bus (`action.changed`); the stream hears it back below.
    const publish = (workspaceId: string, name: string, detail?: { caller: string; via?: string }) => name === "action-changed" ? context.events.fact("action.changed", workspaceId, name, detail) : context.events.live(name, undefined, workspaceId, name);
    runtime = new LocalApiRuntime({
      publish,
      // Revocations reach this runtime's streams as the live event `client.revoked` on the bus.
      onRevoked: (listener) => context.events.on((event) => listener((event.payload as { id: string }).id), (event) => event.name === "client.revoked" && typeof (event.payload as { id?: unknown } | undefined)?.id === "string"),
      // The catalogue changes when a plugin turns on or off (the kernel) or the Office host starts.
      onCatalogueChange: (listener) => {
        const offPlugins = kernel().onEvent((name) => { if (name === "plugin.stateChanged") listener(); });
        const offOffice = context.onOfficeHostStart(listener);
        return () => { offPlugins(); offOffice(); };
      },
      directory: context.directory, catalogue: context.catalogue, workspaceExists: context.workspaceExists,
      officeOwner: context.officeDocumentOwner, officeInfo: context.officeDocumentInfo,
      version: context.appVersion, workspaces: () => context.workspaces(), ask: (workspaceId, prompt) => context.ask(workspaceId, prompt),
      // Key Cite's Word task pane loads from the API, so its requests share the API's origin.
      addinDirectory: (name) => bundledAddin(name, name, { packaged: app.isPackaged, resources: process.resourcesPath, appPath: app.getAppPath() }),
      confirm: async (client, spec, workspaceId, params) => {
        if (!await runtime?.credentials.current(client.id)) return false;
        return context.confirm(workspaceId, {
          message: `Allow “${client.name}” to run “${spec.title}”?`,
          detail: `Workspace: ${workspaceId}\nAction: ${spec.name}\n\n${approvalDetails(params)}`,
          allow: "Allow once",
        });
      },
    });
    // Callers for processes other plugins run (agent sessions), with their own loopback MCP.
    const sessions = new ApiSessionHost({
      catalogue: context.catalogue, workspaceExists: context.workspaceExists, office: runtime.office,
      changed: publish,
      confirmInKey: (client, spec, workspaceId, params) => context.confirm(workspaceId, {
        message: `Allow “${client.name}” to run “${spec.title}”?`,
        detail: `Workspace: ${workspaceId}\nAction: ${spec.name}\n\n${approvalDetails(params)}`,
        allow: "Allow once",
      }),
    });
    const stopSessions = context.provide(API_SESSIONS_SEAM, sessions);
    runtime.settings.useSessions(sessions);
    // Settings › Local API & command line: the manifest's user-only actions, for the person's windows only.
    const stopSettings = context.actions(apiSettingsActions(runtime.settings));
    const stopChanges = context.onWorkspaceChange((workspaceId, name, seq) => runtime?.changed(workspaceId, name, seq));
    const stopStarts = context.onOfficeHostStart(() => runtime?.office.reset());
    await runtime.start().catch(() => console.warn("Local API could not start; check Local API Settings"));
    // Add-ins paired before Key updated them get what the add-in now needs.
    void refreshAddinGrants(runtime.credentials).catch(() => undefined);
    return {
      async stop() {
        stopSessions(); stopSettings(); stopChanges(); stopStarts();
        await sessions.stop();
        await runtime?.stop(); runtime = undefined;
      },
    };
  },
};
export default plugin;
