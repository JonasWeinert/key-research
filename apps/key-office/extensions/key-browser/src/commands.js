(function (root) {
  const K = root.KeyBrowser ??= {};
  const commands = new Map();
  // D2-shaped shim for the extension process. A5 can consume this metadata without renaming.
  K.registerCommand = spec => { commands.set(spec.id, spec); return () => commands.delete(spec.id); };
  K.commandMetadata = [
    { id: "browser.insertCitation", title: "Insert citation from Key", category: "Browser", keys: { mac: ["Mod+Shift+k"], windows: ["Alt+Shift+k"], linux: ["Alt+Shift+k"] }, when: { editor: true }, suggested: { default: "Alt+Shift+K", mac: "Command+Shift+K" } },
    { id: "browser.clip", title: "Save to Key", category: "Browser", keys: { mac: ["Mod+Shift+s"], windows: ["Alt+Shift+s"], linux: ["Alt+Shift+s"] }, when: {}, suggested: { default: "Alt+Shift+S", mac: "Command+Shift+S" } },
  ];
  K.installCommands = function (api, clip) {
    const notify = (tab, error) => api.tabs.sendMessage(tab.id, { keyCommand: "notice", text: String(error.message ?? error) }).catch(() => undefined);
    for (const metadata of K.commandMetadata) K.registerCommand({ ...metadata,
      enabled: ({ tab }) => Number.isInteger(tab?.id) && /^https?:\/\//.test(tab.url ?? ""),
      run: async ({ tab, intent }) => {
        if (metadata.id === "browser.insertCitation") await api.tabs.sendMessage(tab.id, { keyCommand: "insert" });
        else await clip(tab.id, intent ?? {});
      },
    });
    const execute = async (id, tab, intent) => {
      const spec = commands.get(id);
      if (!spec || !spec.enabled({ tab })) return false;
      try { await spec.run({ tab, intent }); return true; } catch (error) { await notify(tab, error); return false; }
    };
    api.commands?.onCommand.addListener((id, givenTab) => {
      void (async () => {
        const tab = givenTab ?? (await api.tabs.query({ active: true, lastFocusedWindow: true }))[0];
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
