(async function () {
  const api = globalThis.browser ?? globalThis.chrome;
  const $ = id => document.getElementById(id);
  $("settings").onclick = () => api.runtime.openOptionsPage();
  try {
    const state = await api.runtime.sendMessage({ keyUi: "state" });
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    const page = KeyBrowser.pageCapabilities(tab);
    document.documentElement.dataset.theme = state.settings?.theme ?? "system";
    KeyBrowser.applyTheme?.(document, state.themeCss ?? "");
    $("connection").textContent = KeyBrowser.connectionLabel(state);
    $("connection").dataset.connected = String(state.connected);
    $("page-name").textContent = page.title;
    $("capabilities").textContent = page.detail + (state.workspace ? ` · ${state.workspace.name}` : "");
    $("pair-help").hidden = state.paired;
    $("clip").textContent = page.kind === "pdf" ? "Save PDF" : "Save page";
    $("clip").disabled = !(state.connected && state.canClip && page.canClip);
    if (state.connected && !state.canClip) $("notice").textContent = "Source saving is unavailable in this version of Key.";
    const clips = state.recent ?? [];
    $("empty").hidden = clips.length > 0;
    for (const clip of clips) {
      const li = document.createElement("li");
      li.textContent = clip.title;
      $("recent").append(li);
    }
    $("clip").onclick = async () => {
      $("clip").disabled = true;
      try {
        const result = await api.runtime.sendMessage({ keyUi: "clip", tabId: tab.id, workspaceId: state.workspace?.id });
        if (!result?.ok) throw Error(result?.error ?? "Key could not save this page");
        $("notice").textContent = "Saved to Key";
      } catch (error) { $("notice").textContent = error.message; }
      finally { $("clip").disabled = false; }
    };
  } catch { $("connection").textContent = "Could not reach the extension. Try reopening this popup."; }
})();
