// Settings › Plugins in main (K4 draws it): the kernel's plugin list, turning plugins on and
// off, its health, and the web sites the person allowed plugins to work on through the browser
// add-on (`browser.sites`, `browser.revoke`, K8). Only a workspace shell may ask.
import type { IpcMain } from "electron";
import type { KernelClient } from "./client";

export const KERNEL_CHANNELS = ["key:kernel-status", "key:kernel-plugins", "key:kernel-plugin-set", "key:kernel-site-grants", "key:kernel-site-revoke"] as const;

/** The sites each plugin may use page capabilities on: plugin id → origins. */
export type SiteGrants = Record<string, string[]>;

export function registerKernelIpc(ipc: Pick<IpcMain, "handle" | "removeHandler">, kernel: () => Pick<KernelClient, "isDown" | "restarts" | "plugins" | "enable" | "disable" | "invoke">, requireShell: (sender: number) => void): () => void {
  ipc.handle(KERNEL_CHANNELS[0], (event) => {
    requireShell(event.sender.id);
    const client = kernel();
    return { running: !client.isDown(), restarts: client.restarts };
  });
  ipc.handle(KERNEL_CHANNELS[1], (event) => { requireShell(event.sender.id); return kernel().plugins(); });
  ipc.handle(KERNEL_CHANNELS[2], async (event, id: unknown, on: unknown) => {
    requireShell(event.sender.id);
    if (typeof id !== "string" || typeof on !== "boolean") throw Error("Name a plugin and whether it is on");
    return on ? { enabled: await kernel().enable(id) } : { disabled: await kernel().disable(id) };
  });
  ipc.handle(KERNEL_CHANNELS[3], async (event) => {
    requireShell(event.sender.id);
    return siteList((await kernel().invoke<{ sites: unknown }>("browser.sites")).sites);
  });
  // Withdraws one site from a plugin, or every site it has with no site named.
  ipc.handle(KERNEL_CHANNELS[4], async (event, pluginId: unknown, site: unknown) => {
    requireShell(event.sender.id);
    if (typeof pluginId !== "string" || !pluginId || (site !== undefined && site !== null && typeof site !== "string")) throw Error("Name a plugin and, to withdraw only one, its site");
    return siteList((await kernel().invoke<{ sites: unknown }>("browser.revoke", { pluginId, ...(typeof site === "string" ? { site } : {}) })).sites);
  });
  return () => KERNEL_CHANNELS.forEach((channel) => ipc.removeHandler(channel));
}

/** The kernel's grants as plain lists, sorted. */
function siteList(raw: unknown): SiteGrants {
  const out: SiteGrants = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [plugin, sites] of Object.entries(raw as Record<string, unknown>)) {
    const list = Array.isArray(sites) ? sites.filter((s): s is string => typeof s === "string").sort() : [];
    if (list.length) out[plugin] = list;
  }
  return out;
}
