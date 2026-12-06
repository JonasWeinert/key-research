// Settings › Local API & command line's calls: the package's person-only actions (manifest `personOnly`), run
// as the person's window in the Settings window's workspace and decided by the kernel. No preload
// bridge names this plugin.
import { bridge } from "../../../apps/key-office/apps/key/src/renderer/library-api";
import type { CliInstallBridge, CliInstallStatus } from "./api";

const made = new Map<string, CliInstallBridge>();
/** One instance per workspace, so the page's effects see a stable bridge; none where the window
 *  cannot run actions. */
export function cliInstallActions(workspaceId = ""): CliInstallBridge | undefined {
  if (typeof bridge()?.action !== "function") return undefined;
  const run = (name: string, params: Record<string, unknown> = {}) => bridge().action<CliInstallStatus>(name, { workspaceId, ...params });
  let actions = made.get(workspaceId);
  if (!actions) made.set(workspaceId, actions = {
    status: () => run("cli.install.status"),
    install: (dir) => run("cli.install.add", { dir }),
    uninstall: (dir) => run("cli.install.remove", { dir }),
  });
  return actions;
}
