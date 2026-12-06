// org.key.search in the main process: the app's callers of Search's own host commands (a saved
// document read again, Settings' layout model, the reader's analysis and Re-run) reach them
// through `org.key.search.main`, which main/shell-main.ts asks for at each use; only this file names
// the commands. Turned off, the seam goes: nothing is read again, the reader shows no analysis and
// Re-run says Search is off (the host refuses the commands as well).
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { unwrapActionReply, type ActionReply } from "../../../apps/key-office/apps/key/src/shared/actions";
import { findAll, type WorkspaceFind } from "../../../apps/key-office/apps/key/src/main/workspaces";
import { SEARCH_MAIN_SEAM, type SearchMain } from "./api";

const plugin: MainPlugin = {
  id: "org.key.search",
  async activate(context: MainPluginContext) {
    const main: SearchMain = {
      reindex: async (workspaceId, ids) => void (await context.invoke(workspaceId, "store_index_control", { action: "reindex", ids })),
      analysisOptions: async (workspaceId, options) => void (await context.invoke(workspaceId, "store_analysis_options", { layoutModel: options.layoutModel })),
      analysis: (workspaceId, id) => context.invoke(workspaceId, "store_analysis", { id }),
      reanalyze: async (workspaceId, id) => void (await context.invoke(workspaceId, "store_reanalyze", { id })),
    };
    context.provide(SEARCH_MAIN_SEAM, main);
    // S8: Search all workspaces. Each workspace runs its own `library.find` (decided by the
    // kernel as main's call); main/workspaces.ts fans out, waits a bounded time and merges.
    context.actions({
      "library.find.all": async (params, options) => {
        const { first, ...args } = params as Record<string, unknown> & { first?: string | null };
        const supersede = options?.supersede;
        return findAll(
          await context.workspaces(),
          async (workspaceId) =>
            unwrapActionReply(
              (await context.catalogue.reply("library.find", { ...args, workspaceId }, {
                ...(supersede ? { supersede: `${supersede}:${workspaceId}` } : {}),
                ...(options?.priority ? { priority: options.priority } : {}),
              })) as ActionReply<WorkspaceFind>,
            ),
          { first, limit: typeof args.limit === "number" ? args.limit : undefined },
        );
      },
    });
    return { async stop() {} };
  },
};
export default plugin;
