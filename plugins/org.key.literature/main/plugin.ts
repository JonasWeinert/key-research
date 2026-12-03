// org.key.literature in main: a workspace host's database search needs the keys the connectors
// use, the polite-pool address and the app-wide folder of connector updates (`db_options`). This
// half tells them: in each starting host's prelude, to running hosts when it starts (turned back
// on, the plugin's instances there start afresh) and whenever the keys are told again
// (main/services/setup.ts: `hostKeys`, `onHostKeysChanged`). The connectors name the keys they
// use by service id (connectors/COMMANDS.md); downloaded connector bundles are app-wide, so every
// workspace shares one folder. The connectors' update check is the manifest's scheduled job
// (`literature.connector.check`).
import { app } from "electron";
import { join } from "node:path";
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import type { HostRequest } from "../../../apps/key-office/apps/key/src/main/rust-bridge";
import { hostKeys, onHostKeysChanged } from "../../../apps/key-office/apps/key/src/main/services/setup";

/** Database search's options, undefined until the keyed services have started. */
export function databaseOptionsRequest(): HostRequest | undefined {
  const known = hostKeys();
  if (!known) return undefined;
  return { command: "db_options", args: { keys: known.keys, mailto: known.mailto, connectorsDir: join(app.getPath("userData"), "connectors") } };
}

const plugin: MainPlugin = {
  id: "org.key.literature",
  async activate(context) {
    const tell = async () => {
      const options = databaseOptionsRequest();
      if (options) await context.broadcast(options.command, options.args).catch(() => undefined);
    };
    const offPrelude = context.hostPrelude(databaseOptionsRequest);
    const offKeys = onHostKeysChanged(() => void tell());
    await tell();
    return {
      async stop() {
        offKeys();
        offPrelude();
      },
    };
  },
};
export default plugin;
