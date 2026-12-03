// org.key.library in the main process: downloading a PDF into the library (download-pdf.ts),
// documents brought into a workspace and the sidebar's Duplicate and Rename (workspace-drop.ts),
// and "Add to library" from inside a native view (add-from-source.ts, over what the app lends it:
// `org.key.shell.library`). It provides them as `org.key.library.main`, which main/shell-main.ts asks
// for at each use. Turned off, they are gone: the commands that need them say the library is off.
import type { MainPlugin, MainPluginContext } from "../../../apps/key-office/apps/key/src/main/app-plugins";
import { LIBRARY_APP_SEAM, LIBRARY_MAIN_SEAM, type LibraryAppServices, type LibraryMain } from "./api";

const plugin: MainPlugin = {
  id: "org.key.library",
  async activate(context: MainPluginContext) {
    const [{ downloadPdf }, { addFilesToWorkspace, duplicateFiles, renameFile }, { registerAddFromSource }] = await Promise.all([import("./download-pdf"), import("./workspace-drop"), import("./add-from-source")]);
    const app = context.service<LibraryAppServices>(LIBRARY_APP_SEAM);
    const unregister = app ? registerAddFromSource(app) : () => {};
    context.provide(LIBRARY_MAIN_SEAM, { downloadPdf, addFilesToWorkspace, duplicateFiles, renameFile } satisfies LibraryMain);
    return { stop: async () => unregister() };
  },
};
export default plugin;
