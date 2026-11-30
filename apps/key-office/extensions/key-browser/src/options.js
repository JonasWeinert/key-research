(async function () {
  const api = globalThis.browser ?? globalThis.chrome;
  const $ = id => document.getElementById(id);
  const send = message => api.runtime.sendMessage(message);
  const state = await send({ keyUi: "state" }).catch(() => ({ paired: false }));
  $("connection").textContent = KeyBrowser.connectionLabel(state);
  let settings = KeyBrowser.settings(state.settings);
  document.documentElement.dataset.theme = settings.theme;
  const redirect = $("redirect"); if (redirect) redirect.textContent = api.identity?.getRedirectURL?.() ?? "";
  for (const id of Object.keys(settings)) {
    if (!$(id)) continue;
    if (id === "floatingButton") $(id).checked = settings[id]; else $(id).value = settings[id];
    $(id).onchange = async () => {
      settings = KeyBrowser.settings({ ...settings, [id]: id === "floatingButton" ? $(id).checked : $(id).value });
      const result = await send({ keyUi: "settings", settings }).catch(() => null);
      $("notice").textContent = id === "docsClientId" && $(id).value.trim() && !settings.docsClientId ? "That is not a Google OAuth client ID (it ends in .apps.googleusercontent.com)" : result?.ok ? "Settings saved" : "Settings could not be saved";
      document.documentElement.dataset.theme = settings.theme;
    };
  }
  $("clear").onclick = async () => {
    const result = await send({ keyUi: "clearRecent" }).catch(() => null);
    $("notice").textContent = result?.ok ? "Recent clips cleared" : "Could not clear recent clips";
  };
  $("disconnect").onclick = async () => {
    const result = await send({ keyUi: "disconnect" }).catch(() => null);
    if (result?.ok) { $("connection").textContent = "Not paired"; $("notice").textContent = "Disconnected. Reconnect from Key’s Settings."; }
  };
})();
