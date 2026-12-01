// org.key.cli in main: the Settings › Command Line page's install and uninstall.
import { app } from "electron";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { CliInstaller, loginShellPath } from "./install";

/** The packaged app ships Resources/bin/key; development uses the cargo build. */
export function bundledBinary(): string | null {
  if (process.env.KEY_CLI_EXECUTABLE) return process.env.KEY_CLI_EXECUTABLE;
  if (app.isPackaged) return join(process.resourcesPath, "bin/key");
  const root = resolve(app.getAppPath(), "../../../..");
  return ["release", "debug"].map((profile) => join(root, "apps/key/src-tauri/target", profile, "key")).find(existsSync) ?? null;
}

const plugin: MainPlugin = {
  id: "org.key.cli",
  async activate(context) {
    const installer = new CliInstaller({ binary: bundledBinary(), home: homedir(), shell: process.env.SHELL || "/bin/zsh", shellPath: () => loginShellPath() });
    const channels = ["key:cli-status", "key:cli-install", "key:cli-uninstall"] as const;
    context.ipc.handle(channels[0], (event) => { context.requireShell(event.sender.id); return installer.status(); });
    context.ipc.handle(channels[1], (event, dir: string) => { context.requireShell(event.sender.id); return installer.install(String(dir)); });
    context.ipc.handle(channels[2], (event, dir: string) => { context.requireShell(event.sender.id); return installer.uninstall(String(dir)); });
    return { async stop() { channels.forEach((channel) => context.ipc.removeHandler(channel)); } };
  },
};
export default plugin;
