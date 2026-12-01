/** In-process test fixtures: never open an Electron window or a socket. */
import { vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { ActionCatalogueService, type ActionHosts } from "../../../apps/key-office/apps/key/src/main/actions";
import { UiActions, type UiWindowHost } from "../../../apps/key-office/apps/key/src/main/actions-ui";
import type { ActionCatalogue } from "../../../apps/key-office/apps/key/src/shared/actions";
import { OS_SERVICES, type ApiClient, type ApiGrant } from "../ui/api";
import type { UiWindow } from "../../../apps/key-office/apps/key/src/shared/actions-ui";
import { ExternalActions, type ExternalActionDependencies } from "./dispatch";
export const grant = (patch: Partial<ApiGrant> = {}): ApiGrant => ({ readOnly: false, workspaceIds: null, actionNames: null, preapprovedDestructive: true, os: [...OS_SERVICES], openExternalUrl: true, fileRoots: [], ...patch });
const plugins = new URL("../../", import.meta.url);
export function packageDesktopSpecs(): ActionCatalogue["actions"] {
  return readdirSync(plugins).filter((dir) => dir.startsWith("org.key.")).flatMap((dir) => {
    let manifest: { contributes?: { actions?: Record<string, any>[] } };
    try { manifest = JSON.parse(readFileSync(new URL(`${dir}/manifest.json`, plugins), "utf8")); } catch { return []; }
    return (manifest.contributes?.actions ?? []).filter((a) => a.target !== "main").map((a) => ({
      name: a.name, title: a.title, description: a.description, kinds: ["library"], mutates: a.mutates, destructive: a.destructive ?? false,
      params: a.params, result: a.result, contexts: ["workspace"], target: "desktop" as const,
    }));
  });
}
export function fixture(patch: Partial<ApiGrant> = {}, extra: Partial<ExternalActionDependencies> = {}) {
  let client: ApiClient | undefined = { id: "client", name: "Agent", createdAt: "2026-11-30T00:00:00Z", grant: grant(patch) };
  let windows: UiWindow[] = [1, 2].map(id => ({ windowId: id, workspaceId: `w${id}`, focused: id === 1, groups: [{ groupId: `g${id}`, tabIds: [`t${id}`], activeTabId: `t${id}` }], tabs: [{ tabId: `t${id}`, groupId: `g${id}`, title: `Tab ${id}`, views: [{ viewId: `v${id}`, kind: "note", title: "Note", workspaceId: `w${id}` }] }], activeTabId: `t${id}`, activeViewId: `v${id}` }));
  const activate = vi.fn(), close = vi.fn(async () => true);
  const ui = new UiActions({ windows: () => windows.map(state => ({ snapshot: () => structuredClone(state), activate, close }) as unknown as UiWindowHost), renderer: vi.fn() });
  const desktopCatalogue: ActionCatalogue = JSON.parse(readFileSync(new URL("../../../crates/key-actions/fixtures/desktop.json", import.meta.url), "utf8"));
  // As the host lists them: plugin packages' actions from their manifests (key-plugin `specs`).
  desktopCatalogue.actions.push(...packageDesktopSpecs());
  const desktop = vi.fn(async (command: string) => command === "actions_list" ? desktopCatalogue : { ok: true, result: { total: 7 } });
  const service = new ActionCatalogueService({ desktop: desktop as ActionHosts["desktop"], office: { list: async () => [], run: vi.fn() }, ui });
  const credentials = { current: vi.fn(async () => client && structuredClone(client)) };
  const api = new ExternalActions({ catalogue: service, credentials, ...extra });
  return { api, service, desktop, desktopCatalogue, activate, close, credentials, revoke: () => { client = undefined; }, windows: () => windows, replaceWindows: (next: UiWindow[]) => { windows = next; } };
}
