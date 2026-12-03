// org.key.metadata in main: a workspace host's lookups need the app's choice of automatic
// lookups, the polite-pool address and the person's OpenAlex key (`store_enrich_options`). Hosts
// get the key in their prelude and again when it changes, and the settings when they change
// (main/services/setup.ts, main/shell-main.ts); while the plugin is off those are refused. Turned back
// on, its instances in running hosts start afresh, so it tells them everything again here.
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { enrichOptionsRequest } from "../../../apps/key-office/apps/key/src/main/services/setup";

const plugin: MainPlugin = {
  id: "org.key.metadata",
  async activate(context) {
    const options = enrichOptionsRequest();
    if (options) await context.broadcast(options.command, options.args).catch(() => undefined);
    return { async stop() {} };
  },
};
export default plugin;
