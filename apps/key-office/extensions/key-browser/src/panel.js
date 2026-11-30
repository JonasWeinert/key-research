/* The trusted panel follows the active tab; no page receives bridge credentials. */
(async () => {
  const api = globalThis.browser ?? globalThis.chrome;
  const refresh = async () => {
    try {
      const state = await api.runtime.sendMessage({ keyUi: 'panelState' });
      if (state.ok === false) throw Error(state.error);
      document.querySelector('#status').textContent = state.tab?.title || 'Open a web page to use Key.';
      for (const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
    } catch (error) { document.querySelector('#status').textContent = error.message; }
  };
  api.runtime.onMessage.addListener(message => { if (Number.isInteger(message?.keyPanelChanged)) void refresh(); });
  api.tabs.onActivated.addListener(() => void refresh());
  await refresh();
})();
