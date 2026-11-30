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

      // os.mail.compose is the kernel's mail service (Rust, NSSharingService composeEmail on
      // macOS) behind the `os` grant. Files are named by item and file id; the plugin never
      // sees a path. The kernel resolves and copies each file into a share folder and starts
      // the message in the user's mail app. With no mail app configured it answers
      // `target_unavailable`, and the plugin falls back to the share sheet (os.share.show).
      const message = {
        subject: withFiles.length === 1 ? withFiles[0].title : `${withFiles.length} papers`,
        body: references.entries.join("\n\n"),
        attachments: withFiles.map(s => ({ workspaceId, itemId: s.id, file: "primary" })),
      };
      try {
        await key.os.mail.compose(message);
      } catch (error) {
        if (key.errorCode(error) !== "target_unavailable") throw error;
        await key.os.share.show({ attachments: message.attachments, text: message.body });
      }
      return { attached: withFiles.length };
    },
  },
});
