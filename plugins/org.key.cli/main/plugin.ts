// org.key.cli in main: the Settings › Local API & command line page's install and uninstall.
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
  return ["release", "debug"].map((profile) => join(root, "target/backend", profile, "key")).find(existsSync) ?? null;
}

const plugin: MainPlugin = {
  id: "org.key.cli",
  async activate(context) {
    const installer = new CliInstaller({ binary: bundledBinary(), home: homedir(), shell: process.env.SHELL || "/bin/zsh", shellPath: () => loginShellPath() });
    // Settings › Local API & command line: the manifest's user-only actions, for the person's windows only
    // (no API, MCP, CLI, agent or plugin caller may write to the shell's PATH).
    const stop = context.actions({
      "cli.install.status": () => installer.status(),
      "cli.install.add": (p) => installer.install(String(p.dir)),
      "cli.install.remove": (p) => installer.uninstall(String(p.dir)),
    });
    return { async stop() { stop(); } };
  },
};
export default plugin;
