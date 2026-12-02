// org.key.databases in main, started and stopped by the kernel with the plugin (main/app-plugins.ts).
// Auto-add rules (library items that match join their databases) and the sweep of deleted
// databases' leftovers run in each host's org.key.databases instance, which watches its library:
// a starting host makes the instance first thing, and running ones now (`store_database_watch`
// does nothing but start it), as the host did itself before databases became a package.
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";

const plugin: MainPlugin = {
  id: "org.key.databases",
  async activate(context) {
    const offPrelude = context.hostPrelude(() => ({ command: "store_database_watch", args: {} }));
    void context.broadcast("store_database_watch", {}).catch(() => undefined);
    return {
      async stop() {
        offPrelude();
      },
    };
  },
};
export default plugin;
