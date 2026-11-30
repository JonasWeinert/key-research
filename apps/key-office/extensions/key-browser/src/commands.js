(function (root) {
  const K = root.KeyBrowser ??= {};
  // The worker bundles the exact renderer registry; Node tests load that same source.
  const { CommandRegistry } = root.KeyCommandRegistry ?? (typeof module !== "undefined" ? require("../../../apps/key/src/renderer/commands/registry.ts") : {});
  K.commandMetadata = root.KeyCommandRegistry?.browserCommands ?? require("../../../apps/key/src/shared/browser-commands.json");
  K.installCommands = function (api, clip, panel) {
    const commands = new CommandRegistry();
    const notify = (tab, error) => api.tabs.sendMessage(tab.id, { keyCommand: "notice", text: String(error.message ?? error) }).catch(() => undefined);
    for (const metadata of K.commandMetadata) commands.register({ ...metadata,
      enabled: ({ tab }) => Number.isInteger(tab?.id) && /^https?:\/\//.test(tab.url ?? ""),
      run: async ({ tab, intent }) => {
        if (panel) { const result = await panel.open(tab, metadata.id === "browser.insertCitation" ? "cite" : "save", intent); if (!result.ok) throw Error(result.error); }
        else if (metadata.id === "browser.insertCitation") await api.tabs.sendMessage(tab.id, { keyCommand: "insert" });
        else await clip(tab.id, intent ?? {});
      },
    });
    const execute = async (id, tab, intent) => {
      try { return await commands.execute(id, { tab, intent, editor: true, browserPage: Number.isInteger(tab?.id) && /^https?:\/\//.test(tab.url ?? "") }); } catch (error) { await notify(tab, error); return false; }
    };
    api.commands?.onCommand.addListener((id, givenTab) => {
      void (async () => {
        const tab = givenTab ?? panel?.activeTab ?? (await api.tabs.query({ active: true, lastFocusedWindow: true }))[0];
        await execute(id, tab);
      })().catch(() => undefined);
    });
    if (api.contextMenus) {
      api.runtime.onInstalled.addListener(() => {
        void api.contextMenus.removeAll().then(() => {
          for (const spec of K.commandMetadata) api.contextMenus.create({ id: spec.id, title: spec.title, contexts: spec.id === "browser.clip" ? ["page", "selection", "link", "image", "video"] : ["editable"] });
        }).catch(() => undefined);
      });
      api.contextMenus.onClicked.addListener((info, tab) => {
        const kind = info.mediaType === "image" ? "image" : info.mediaType === "video" ? "video" : info.linkUrl ? "link" : info.selectionText ? "selection" : undefined;
        void execute(info.menuItemId, tab, { kind, url: info.srcUrl ?? info.linkUrl });
      });
    }
    return { execute };
  };
  if (typeof module !== "undefined") module.exports = K;
})(globalThis);
