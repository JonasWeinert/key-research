// org.key.files in main: the linked folders' watcher (watcher.ts). It watches the tracked folders
// of the workspaces shown in windows, tells their hosts what changed (`store_linked_sync`), and
// tells the windows (`linked-folders-changed`) so the sidebar, open file tabs and filed documents
// read again. It follows every command that changes which folders are watched (a typed folder
// action's step, the library's Documents folder made the first time). Started and stopped by the
// kernel with the plugin (main/app-plugins.ts): turned off, every watch ends; turned on, each
// shown workspace's folders are synced in full and watched again.
import type { MainPlugin } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { LinkedFolders } from "./watcher";

const plugin: MainPlugin = {
  id: "org.key.files",
  async activate(context) {
    const folders = new LinkedFolders(
      (command, args, workspaceId) => context.invoke(workspaceId, command, args),
      () => context.shownWorkspaces(),
      (value) => context.events.emit("linked-folders-changed", value),
    );
    context.onCommand((command, args, result, workspaceId) => void folders.afterCommand(command, args, result, workspaceId).catch(() => undefined));
    return { stop: async () => folders.close() };
  },
};
export default plugin;
