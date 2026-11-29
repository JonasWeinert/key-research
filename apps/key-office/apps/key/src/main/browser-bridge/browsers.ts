// The browsers the Key extension runs in, and opening Key's pairing page in one of them.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { shell } from "electron";

export interface BridgeBrowser {
  id: string;
  /** The application's name (macOS: its bundle's name). */
  name: string;
  /** Which package of the extension it takes. */
  kind: "chrome" | "firefox";
}
const BROWSERS: BridgeBrowser[] = [
  { id: "chrome", name: "Google Chrome", kind: "chrome" },
  { id: "firefox", name: "Firefox", kind: "firefox" },
  { id: "edge", name: "Microsoft Edge", kind: "chrome" },
  { id: "brave", name: "Brave Browser", kind: "chrome" },
  { id: "arc", name: "Arc", kind: "chrome" },
  { id: "vivaldi", name: "Vivaldi", kind: "chrome" },
];

export const bridgeBrowser = (id: string) => BROWSERS.find((b) => b.id === id);

/** Those installed on this Mac (elsewhere the list is offered whole: the system opens what it has). */
export function installedBridgeBrowsers(): BridgeBrowser[] {
  if (process.platform !== "darwin") return BROWSERS;
  return BROWSERS.filter((b) => ["/Applications", join(homedir(), "Applications")].some((dir) => existsSync(join(dir, `${b.name}.app`))));
}

/** Opens `url` in that browser (macOS); in the system's default browser elsewhere. */
export function openInBrowser(browser: BridgeBrowser, url: string) {
  if (process.platform !== "darwin") return shell.openExternal(url);
  return new Promise<void>((resolve, reject) => execFile("open", ["-a", browser.name, url], (error) => (error ? reject(Error(`${browser.name} could not be opened`)) : resolve())));
}

/** Brings that browser to the front (macOS), with whatever tab it has in front. */
export function activateBrowser(browser: BridgeBrowser) {
  if (process.platform !== "darwin") return Promise.resolve();
  return new Promise<void>((resolve) => execFile("open", ["-a", browser.name], () => resolve()));
}
