/* Trusted panel rendering. Metadata and formatting come from Key, never page scripts. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  K.mountPanel = function (doc, api) {
    let state = { view: 'save', phase: 'loading' }, sequence = 0, disposed = false;
    const $ = s => doc.querySelector(s);
    const node = (tag, text, className) => { const e = doc.createElement(tag); if (text) e.textContent = text; if (className) e.className = className; return e; };
    const send = async message => { const result = await api.runtime.sendMessage(message); if (result?.ok === false) throw Error(result.error); return result; };
    function action(label, run, primary = false) { const e = node('button', label, primary ? 'primary' : ''); e.type = 'button'; e.onclick = run; return e; }
    function message(icon, title, detail, actions = []) {
      const section = node('section', '', 'state'); const symbol = node('div', icon, 'state-icon'); symbol.setAttribute('aria-hidden', 'true');
      section.append(symbol, node('h1', title), node('p', detail));
      if (actions.length) { const row = node('div', '', 'actions'); row.append(...actions); section.append(row); }
      return section;
    }
    function openKey(label = 'Open Key') { const a = node('a', label, 'button primary'); a.href = 'key://'; return a; }
    function pair() {
      const help = node('p', 'In Key, open Settings → Library access → Connect browser. Return here after pairing.', 'pair-help'); $('#view').append(help);
    }
    function render(next = state) {
      state = next;
      doc.documentElement.dataset.theme = state.settings?.theme ?? 'system';
      $('#connection').textContent = state.phase === 'loading' ? 'Connecting' : !state.paired ? 'Not paired' : state.connected ? 'Connected' : 'Offline';
      $('#connection').dataset.online = String(!!state.connected);
      $('#workspace').textContent = state.workspace?.name ?? '';
      let site = 'Current tab'; try { site = new URL(state.tab?.url).hostname.replace(/^www\./, ''); } catch {}
      $('#site').textContent = site;
      $('#view').setAttribute('aria-labelledby', `tab-${state.view}`);
      for (const tab of doc.querySelectorAll('[data-view]')) { const selected = tab.dataset.view === state.view; tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected ? 0 : -1; }
      const main = $('#view'); main.replaceChildren(); main.setAttribute('aria-busy', String(state.phase === 'loading'));
      if (state.phase === 'loading') {
        const card = node('section', '', 'card'); card.setAttribute('aria-label', 'Loading page information');
        for (const c of ['title', '', 'short', 'group', '', 'short']) { const bar = node('div', '', `skeleton ${c}`); bar.setAttribute('aria-hidden', 'true'); card.append(bar); } main.append(card);
      } else if (state.phase === 'error') main.append(message('!', 'Couldn’t connect', state.error || 'Check that Key is running, then try again.', [action('Retry', () => void refresh(), true), openKey()]));
      else if (!state.paired) main.append(message('↔', 'Connect your library', 'Pair this browser with Key to save pages and cite your sources while you write.', [action('Pair', pair, true), openKey()]));
      else if (!state.connected) main.append(message('K', 'Key is not running', 'Open Key to reach your library. Your place in this tab will be kept.', [openKey(), action('Retry', () => void refresh())]));
      else if (!/^https?:\/\//.test(state.tab?.url ?? '')) main.append(message('↗', 'Choose a web page', 'Open an article or a document in your browser, then return to Key.'));
      else if (state.phase === 'check') main.append(message('↻', 'This page needs you', 'Finish the check in this tab, then retry.', [action('Retry', () => void refresh(), true)]));
      else if (state.view === 'document') main.append(message('≡', 'Citations in this document', 'Citations from Key will appear here in document order.', [action('Find a source', () => void changeView('cite'), true)]));
      else if (state.view === 'cite') main.append(message('“', 'Cite from your library', 'Place the cursor in your document, then choose a source from Key.'));
      else main.append(message('↓', 'Save this page', state.tab?.title || 'Read the page’s metadata before saving it to your library.', [action('Read page information', () => { $('#notice').hidden = false; $('#notice').textContent = 'Page preview is not available in this build yet.'; }, true)]));
      return state;
    }
    async function refresh() {
      const request = ++sequence;
      try {
        const [connection, context] = await Promise.all([send({ keyUi: 'state' }), send({ keyUi: 'panelState' })]);
        if (disposed || request !== sequence) return;
        render({ ...connection, ...context, phase: 'ready', view: context.view ?? state.view });
      } catch (error) { if (!disposed && request === sequence) render({ ...state, phase: 'error', error: error.message }); }
    }
    async function changeView(view) {
      if (!['document','cite','save'].includes(view)) return;
      render({ ...state, view });
      if (state.tab?.id !== undefined) {
        try { await send({ keyUi: 'panelView', tabId: state.tab.id, view }); }
        catch (error) { $('#notice').hidden = false; $('#notice').textContent = error.message; }
      }
    }
    const tabs = [...doc.querySelectorAll('[data-view]')];
    for (const tab of tabs) {
      tab.onclick = () => void changeView(tab.dataset.view);
      tab.onkeydown = event => {
        const index = tabs.indexOf(tab), key = event.key;
        const next = key === 'ArrowRight' ? (index + 1) % tabs.length : key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : key === 'Home' ? 0 : key === 'End' ? tabs.length - 1 : -1;
        if (next >= 0) { event.preventDefault(); tabs[next].focus(); void changeView(tabs[next].dataset.view); }
      };
    }
    $('#settings').onclick = () => void api.runtime.openOptionsPage();
    const onMessage = message => { if (Number.isInteger(message?.keyPanelChanged)) void refresh(); };
    const onTab = () => { render({ view: 'save', phase: 'loading' }); void refresh(); };
    api.runtime.onMessage.addListener(onMessage); api.tabs.onActivated.addListener(onTab);
    render(); void refresh();
    return { render, refresh, changeView, get state() { return state; }, dispose() { disposed = true; ++sequence; api.runtime.onMessage.removeListener?.(onMessage); api.tabs.onActivated.removeListener?.(onTab); } };
  };
  if (root.document && (root.browser ?? root.chrome)) root.keyPanel = K.mountPanel(root.document, root.browser ?? root.chrome);
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
