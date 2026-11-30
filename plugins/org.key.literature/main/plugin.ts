// org.key.literature in main: a workspace host's database search needs the keys the connectors
// use, the polite-pool address and the app-wide folder of connector updates (`db_options`).
// Hosts get them in their prelude and again when a key changes (main/services/setup.ts); turned
// back on, the plugin's instances in running hosts start afresh, so it tells them again here.
// The connectors' update check is the manifest's scheduled job (`literature.connector.check`).
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { databaseOptionsRequest } from "../../../apps/key-office/apps/key/src/main/services/setup";

const plugin: MainPlugin = {
  id: "org.key.literature",
  async activate(context) {
    const options = databaseOptionsRequest();
    if (options) await context.broadcast(options.command, options.args).catch(() => undefined);
    return { async stop() {} };
  },
};
export default plugin;
