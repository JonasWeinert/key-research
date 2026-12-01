// `org.key.browser.access`: what the browser shell lends institutional access (org.key.access's
// main half, plugins/org.key.access/main/plugin.ts): the browser bridge to the Key extension in
// the person's own browsers, Key's own browser off screen, the library proxies the person has
// (imported from Zotero), the access settings, and the window's and the system's notice that a
// fetch waits for the person. Provided by main (index.ts) with `MainPlugins.provideHost`.
import type { AccessSetting } from "../../shared/access";
import type { BrowserBridge, PersonNeeded } from "./bridge";

export const BROWSER_ACCESS = "org.key.browser.access";

export interface BridgeStatus {
  listening: boolean;
  /** Paired browsers; `downloadsPdfs`/`pdfSetting` where one saves PDFs to Downloads. */
  browsers: { id: string; name: string; connected: boolean; version?: string; downloadsPdfs?: boolean; pdfSetting?: string }[];
  /** Supported browsers installed on this Mac. */
  installed: { id: string; name: string }[];
}

export interface BrowserAccessSeam {
  /** The bridge to the extension; none in test runs (it must not listen on its fixed address). */
  bridge(): Pick<BrowserBridge, "connected" | "fetchPdf"> | undefined;
  status(): Promise<BridgeStatus>;
  /** Opens Key's pairing page in that browser. */
  pair(browser: string): Promise<void>;
  /** Brings the tab that waits for the person forward, in its browser. */
  show(jobId: string): Promise<{ shown: boolean }>;
  unpair(browser: string): unknown;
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
}
