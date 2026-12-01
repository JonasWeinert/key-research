// org.key.reading in main: what library PDFs' readers show goes to the plugin's typed action as
// reading (reading-events.ts), and the browser extension's saves go on the reading list. Both
// are main seams the app asks for by name (api.ts), and both run the plugin's actions as the
// plugin, decided by the kernel. Started and stopped by the kernel with the plugin
// (main/app-plugins.ts): off, readers report nothing and the extension saves to the library only
// (it is told the reading list is off and hides its choice).
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { unwrapActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import { READING_EVENTS, READING_LIST, type ReadingEventsSeam, type ReadingListSeam } from "./api";
import { forgetReading, reportReading } from "./reading-events";

const ID = "org.key.reading";

const plugin: MainPlugin = {
  id: ID,
  async activate(context) {
    const run = async <T,>(name: string, params: Record<string, unknown>) => unwrapActionReply(await context.catalogue.replyAs({ kind: "plugin", pluginId: ID }, name, params)) as T;
    const seen = new Set<string>();
    context.provide(READING_EVENTS, {
      report: (view, state, changed) => {
        seen.add(view.id);
        reportReading((name, params) => run<{ status: string }>(name, params), view, state, changed);
      },
      forget: (viewId) => {
        seen.delete(viewId);
        forgetReading(viewId);
      },
    } satisfies ReadingEventsSeam);
    // The reading list is the library's "To read": a source whose reading status was set to unread.
    context.provide(READING_LIST, {
      add: async (workspaceId, ids) => {
        await run("library.reading.set", { workspaceId, ids, status: "unread" });
      },
    } satisfies ReadingListSeam);
    return {
      // Readers open now count as opened again when the plugin is back.
      async stop() {
        for (const id of seen) forgetReading(id);
        seen.clear();
      },
    };
  },
};

export default plugin;
