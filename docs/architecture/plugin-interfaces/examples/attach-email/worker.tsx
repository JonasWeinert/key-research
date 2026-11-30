// Pseudo-code for the "Attach as Email" JS worker. Not compiled. The worker has no DOM, no
// Node, no network and no file system: `key` is the only API, a message port to the kernel
// that checks every call against the manifest's grants.
import { key, definePlugin } from "@key/plugin";

export default definePlugin({
  actions: {
    // Run from the item context menu, the selection menu or the Share popover. The shell fills
    // workspaceId and ids from the menu's context; the kernel has already validated them
    // against the action's params schema.
    async "com.example.attach-email.compose"({ workspaceId, ids }) {
      const settings = await key.settings.get(); // this plugin's own settings only
      const sources = await Promise.all(ids.map(id => key.actions.run("library.source.get", { workspaceId, id })));
      const withFiles = sources.filter(s => s?.files?.length);
      if (!withFiles.length) throw key.error("execution_failed", "None of these sources has a file.");

      const references = settings.includeReference
        ? await key.actions.run("cite.reference.format", { workspaceId, ids: withFiles.map(s => s.id), style: settings.style, format: "text" })
        : { entries: [] };

      // share.compose is a shell action behind the `systemShare` grant. Files are named by
      // item and file id; the plugin never sees a path. Main copies each file into a share
      // folder (main/share.ts) and asks macOS for a Mail compose window.
      await key.actions.run("share.compose", {
        via: "mail",
        subject: withFiles.length === 1 ? withFiles[0].title : `${withFiles.length} papers`,
        body: references.entries.join("\n\n"),
        attachments: withFiles.map(s => ({ workspaceId, itemId: s.id, file: "primary" })),
      });
      return { attached: withFiles.length };
    },
  },
});
