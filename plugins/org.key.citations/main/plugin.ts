// org.key.citations in main, started and stopped by the kernel with the plugin (main/app-plugins.ts).
// Citation keys for new sources are made by each host's org.key.citations instance, which watches
// its library: a starting host makes the instance first thing, and running ones now (the cheap
// read of the key pattern is the instance's first command), as the host's own watcher did before.
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";

const plugin: MainPlugin = {
  id: "org.key.citations",
  async activate(context) {
    const offPrelude = context.hostPrelude(() => ({ command: "store_citation_key_pattern", args: {} }));
    void context.broadcast("store_citation_key_pattern", {}).catch(() => undefined);
    return {
      async stop() {
        offPrelude();
      },
    };
  },
};
export default plugin;
