// `org.key.browser.access`: what the browser shell lends institutional access (org.key.access's
// main half, plugins/org.key.access/main/plugin.ts): Key's own browser off screen, the library
// proxies the person has (imported from Zotero, or their own) and their settings, the access
// settings, and the window's and the system's notice that a fetch waits for the person. Provided by the shell (main/shell-main.ts) with
// `MainPlugins.provideHost`. The person's own browsers are the browser bridge's
// (`org.key.browser-bridge.connection`, plugins/org.key.browser-bridge/main/api.ts).
import type { AccessSetting } from "../../shared/access";
import type { PersonNeeded } from "../../../../../../../plugins/org.key.browser-bridge/main/api";

export const BROWSER_ACCESS = "org.key.browser.access";

export interface BrowserAccessSeam {
  /** False in test runs: Find PDF then goes without the route, as without the extension. */
  routing: boolean;
  settings(): AccessSetting;
  /** Says, in every window and as a system notification, that a fetch waits for the person. */
  needsYou(need: (PersonNeeded & { title: string }) | { jobId: string; over: true }): void;
  /** The address through a library proxy the person has themselves, when one covers its site. */
  savedProxy(url: string): { url: string; name: string } | undefined;
  /** Key's own browser, off screen: the PDF at `url` when the page gives it as it is. */
  direct(url: string): Promise<string | undefined>;
  /** The library proxies found in Zotero and its connector, and looking for them again. */
  proxies(): Promise<{ proxies: { name: string; hosts: string[]; enabled: boolean }[] }>;
  importProxies(options: { follow?: boolean }): Promise<unknown>;
  /** The person's proxy settings, proxies and learned networks, changed; each answers them all. */
  setProxyPrefs(prefs: Record<string, unknown>): Promise<unknown>;
  saveProxy(proxy: Record<string, unknown>): Promise<unknown>;
  removeProxy(id: string): Promise<unknown>;
  proxyNetwork(op: { op: string; id: string; proxyId?: string; host?: string; access?: "direct" | "proxy" }): Promise<unknown>;
}
