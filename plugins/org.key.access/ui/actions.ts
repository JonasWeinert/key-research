// Institutional access's typed actions (manifest.json `contributes.actions`), as the renderer
// calls them: the kernel decides each one (refused while the plugin is off) and routes it to the
// workspace host (institutions, routes, publishers) or to the plugin's main half (status,
// proxies). Connecting, disconnecting and showing a waiting tab are the browser bridge's typed
// actions (org.key.browser-bridge, `browserBridge.*`), called by name like any other. No raw IPC
// or host call for access is made from the renderer.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { AccessInstitution, AccessSetting } from "../../../apps/key-office/apps/key/src/shared/access";

export interface AccessStatus {
  listening: boolean;
  available: boolean;
  /** `downloadsPdfs`: the browser saves PDFs to disk instead of showing them, so what Key
   * fetches through it also lands in Downloads; `pdfSetting` is where that is changed. */
  browsers: { id: string; name: string; connected: boolean; version?: string; downloadsPdfs?: boolean; pdfSetting?: string }[];
  installed: { id: string; name: string }[];
  /** Whether the browser bridge (org.key.browser-bridge) is on; the browsers are its. */
  bridge?: boolean;
  settings?: AccessSetting;
}
export interface LibraryProxy {
  name: string;
  hosts: string[];
  enabled: boolean;
}
/** The person's proxy settings, proxies and learned networks (main's proxy service). */
export interface ProxySnapshot {
  prefs: Record<string, unknown>;
  proxies: LibraryProxy[];
  networks: Record<string, unknown>[];
  network?: { id: string; suffix?: string } | null;
}
type Empty = Record<string, never>;
/** The browser extension's floating button settings (org.key.browser-bridge/main/pill-settings.ts). */
export interface PillSettings {
  enabled: boolean;
  categories: Record<"academic" | "preprint" | "book" | "video" | "news" | "editors", boolean>;
  allow: string[];
  block: string[];
}

export interface AccessActionContract {
  "access.status.get": [Empty, AccessStatus];
  "access.institution.list": [{ query: string }, { institutions: AccessInstitution[] }];
  "access.platform.list": [Empty, { platforms: { id: string; name: string }[] }];
  "access.publisher.retry": [Empty, null];
  "access.proxy.list": [Empty, { proxies: LibraryProxy[] }];
  "access.proxy.import": [{ follow?: boolean }, { data?: { proxies?: LibraryProxy[] } }];
  "access.proxy.prefs.set": [{ prefs: Record<string, unknown> }, ProxySnapshot];
  "access.proxy.save": [{ proxy: Record<string, unknown> }, ProxySnapshot];
  "access.proxy.remove": [{ id: string }, ProxySnapshot];
  "access.proxy.network": [{ op: "forget" | "choose" | "choose-site"; id: string; proxyId?: string; host?: string; access?: "direct" | "proxy" | null }, ProxySnapshot];
  // The browser bridge's (org.key.browser-bridge), refused while it is off. Pairings are the
  // app's (manifest `scope: "app"`): these name no workspace.
  "browserBridge.pair": [{ browser: string }, Record<string, unknown>];
  "browserBridge.unpair": [{ browser: string }, unknown];
  "browserBridge.show": [{ jobId: string }, { shown: boolean }];
  "browserBridge.pill.get": [Empty, { settings: PillSettings; changedAt: number }];
  "browserBridge.pill.set": [{ settings: PillSettings }, { settings: PillSettings; changedAt: number }];
}

type AppScoped = `browserBridge.${string}`;
type Params<K extends keyof AccessActionContract> = (K extends AppScoped ? object : { workspaceId: string }) & (AccessActionContract[K][0] extends Empty ? object : AccessActionContract[K][0]);
export function accessAction<K extends keyof AccessActionContract>(name: K, params: Params<K>): Promise<AccessActionContract[K][1]> {
  return bridge().action(name, params as Record<string, unknown>);
}
