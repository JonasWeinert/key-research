/* Trusted panel rendering. Metadata and formatting come from Key, never page scripts. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  K.mountPanel = function (doc, api) {
    let state = { view: 'save', phase: 'loading' }, sequence = 0, disposed = false, draftTimer;
    const $ = s => doc.querySelector(s);
    const node = (tag, text, className) => { const e = doc.createElement(tag); if (text) e.textContent = text; if (className) e.className = className; return e; };
    const send = async message => { const result = await api.runtime.sendMessage(message); if (result?.ok === false) throw Error(result.error); return result; };
    function action(label, run, primary = false) { const e = node('button', label, primary ? 'primary' : ''); e.type = 'button'; e.onclick = run; return e; }
    function message(icon, title, detail, actions = []) {
      const section = node('section', '', 'state'); const symbol = node('div', '', 'state-icon'); if (K.panelIcon) symbol.append(K.panelIcon(doc, ({ '↔':'link', '↗':'open', '!':'alert', '↻':'refresh', 'K':'open', '≡':'document', '“':'quote', '↓':'save' })[icon] || 'document')); symbol.setAttribute('aria-hidden', 'true');
      section.append(symbol, node('h1', title), node('p', detail));
      if (actions.length) { const row = node('div', '', 'actions'); row.append(...actions); section.append(row); }
      return section;
    }
    function openKey(label = 'Open Key', primary = false) { const a = node('a', label, primary ? 'button primary' : 'button'); a.href = 'key://'; return a; }
    function pair() {
      const help = node('p', 'In Key, open Settings → Library access → Connect browser. Return here after pairing.', 'pair-help'); $('#view').append(help);
    }
    function render(next = state) {
      state = next;
      doc.documentElement.dataset.theme = state.settings?.theme ?? 'system';
      $('#connection').textContent = state.phase === 'loading' && !state.connected ? 'Connecting' : !state.paired ? 'Not paired' : state.connected ? 'Connected' : 'Offline';
      $('#connection').dataset.state = $('#connection').textContent === 'Connected' ? 'connected' : $('#connection').textContent === 'Offline' ? 'offline' : 'connecting';
      const picker = $('#workspace'); picker.replaceChildren();
      for (const w of state.targets?.workspaces ?? (state.workspace ? [state.workspace] : [])) { const option = node('option', w.name); option.value = w.id; picker.append(option); }
      picker.value = state.workspace?.id ?? ''; picker.hidden = !state.connected || !state.workspace;
      picker.onchange = () => { state.view = 'save'; void loadPage(picker.value, state.draft); };
      const siteIcon = $('#site-icon'); siteIcon?.replaceChildren();
      if (siteIcon && K.panelIcon) siteIcon.append(K.panelIcon(doc, 'globe'));
      if (siteIcon && /^https?:|^data:image\//.test(state.tab?.favIconUrl ?? '')) { const favicon = node('img'); favicon.src = state.tab.favIconUrl; favicon.width = 16; favicon.height = 16; favicon.alt = ''; favicon.onerror = () => favicon.remove(); siteIcon.append(favicon); }

      let site = 'Current tab'; try { site = new URL(state.tab?.url).hostname.replace(/^www\./, ''); } catch {}
      $('#site').textContent = site;
      $('#view').setAttribute('aria-labelledby', `tab-${state.view}`);
      for (const tab of doc.querySelectorAll('[data-view]')) { const selected = tab.dataset.view === state.view; tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected ? 0 : -1; }
      const main = $('#view'); main.firstElementChild?.dispose?.(); main.replaceChildren(); main.setAttribute('aria-busy', String(state.phase === 'loading'));
      if (state.phase === 'loading') {
        const card = node('section', '', 'card'); card.setAttribute('aria-label', 'Loading page information');
        for (const c of ['title', '', 'short', 'group', '', 'short']) { const bar = node('div', '', `skeleton ${c}`); bar.setAttribute('aria-hidden', 'true'); card.append(bar); } main.append(card);
      } else if (state.phase === 'error') main.append(message('!', state.connected ? 'Couldn’t read this page' : 'Couldn’t connect', state.error || 'Check that Key is running, then try again.', [action('Retry', () => void (state.connected ? loadPage(state.workspace?.id, state.draft) : refresh()), true), openKey()]));
      else if (!state.paired) main.append(message('↔', 'Connect your library', 'Pair this browser with Key to save pages and cite your sources while you write.', [action('Pair', pair, true), openKey()]));
      else if (!state.connected) main.append(message('K', 'Key is not running', 'Open Key to reach your library. Your place in this tab will be kept.', [openKey('Open Key', true), action('Retry', () => void refresh())]));
      else if (!/^https?:\/\//.test(state.tab?.url ?? '')) main.append(message('↗', 'Choose a web page', 'Open an article or a document in your browser, then return to Key.'));
      else if (state.phase === 'check' || ['bot-check','access-denied','paywall','not-found'].includes(state.preview?.pageState)) main.append(message('↻', 'This page needs you', 'Finish the check in this tab, then retry.', [action('Retry', () => void loadPage(state.workspace?.id, state.draft), true)]));
      else if (state.view === 'document') main.append(message('≡', 'Citations in this document', 'Citations from Key will appear here in document order.', [action('Find a source', () => void changeView('cite'), true)]));
      else if (state.view === 'cite' && K.createCiteView) main.append(K.createCiteView({doc,state,send,changed: citeDraft => { state = {...state,citeDraft}; }}));
      else if (state.view === 'cite') main.append(message('“', 'Cite from your library', 'Place the cursor in your document, then choose a source from Key.'));
      else if (state.preview && K.createSaveView) main.append(K.createSaveView({ doc, state, send, reload: loadPage, cite: () => void changeView('cite'), changed: (draft, saved) => {
        state = { ...state, draft, ...(saved ? { saved } : {}) };
        clearTimeout(draftTimer); const tab = state.tab;
        draftTimer = setTimeout(() => { void send({ keyUi: 'panelDraft', tabId: tab.id, url: tab.url, draft }).catch(() => {}); }, 200);
        if (saved) render();
      } }));
      else main.append(message('↓', 'Save this page', 'Reading this page’s metadata…'));
      return state;
    }
    async function refresh() {
      const request = ++sequence;
      try {
        const [connection, context] = await Promise.all([send({ keyUi: 'state' }), send({ keyUi: 'panelState' })]);
        if (disposed || request !== sequence) return;
        const same = state.tab?.id === context.tab?.id && state.tab?.url === context.tab?.url;
        const citeDraft = same && context.editor?.trigger && context.editor.query !== state.editor?.query ? { ...(state.citeDraft ?? {}), query: context.editor.query } : state.citeDraft;
        render({ ...(same ? state : {}), ...connection, ...context, ...(same && citeDraft ? {citeDraft} : {}), ...(same && state.draft ? { draft: state.draft } : {}), phase: 'ready', view: context.view ?? state.view });
        if (state.view === 'save' && state.connected && !state.preview && /^https?:/.test(state.tab?.url ?? '')) await loadPage();
      } catch (error) { if (!disposed && request === sequence) render({ ...state, phase: 'error', error: error.message }); }
    }
    async function loadPage(workspaceId, draft = state.draft) {
      if (!state.tab) return;
      const request = ++sequence, tab = state.tab;
      render({ ...state, draft, phase: 'loading', saved: undefined });
      try {
        let targets = await send({ keyUi: 'targets', workspaceId });
        const remembered = targets.preferences?.sites?.[new URL(tab.url).origin];
        if (!workspaceId && remembered && targets.workspaces.some(w => w.id === remembered.workspaceId)) {
          targets = await send({ keyUi: 'targets', workspaceId: remembered.workspaceId });
          if (!draft && remembered.collectionId && targets.collections.some(c => c.id === remembered.collectionId)) draft = { collectionId: remembered.collectionId };
        }
        draft = K.saveDraft(draft);
        if (draft.collectionId && !targets.collections.some(c => c.id === draft.collectionId)) delete draft.collectionId;
        if (workspaceId && workspaceId !== state.workspace?.id) delete draft.updateId;
        const preview = await send({ keyUi: 'preview', tabId: tab.id, intent: state.intent, workspaceId: targets.workspace.id });
        if (disposed || request !== sequence) return;
        render({ ...state, preview, targets, workspace: targets.workspace, draft, phase: ['bot-check','access-denied','paywall','not-found'].includes(preview.pageState) ? 'check' : 'ready' });
      } catch (error) { if (!disposed && request === sequence) render({ ...state, phase: 'error', error: error.message }); }
    }
    async function changeView(view) {
      if (!['document','cite','save'].includes(view)) return;
      render({ ...state, view });
      if (view === 'save' && state.connected && !state.preview) void loadPage();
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
    if (K.panelIcon) $('#settings').append(K.panelIcon(doc, 'settings'));
    $('#settings').onclick = () => void api.runtime.openOptionsPage();
    const onMessage = message => { if (Number.isInteger(message?.keyPanelChanged)) void refresh(); };
    const onTab = () => { render({ view: 'save', phase: 'loading' }); void refresh(); };
    api.runtime.onMessage.addListener(onMessage); api.tabs.onActivated.addListener(onTab);
    render(); void refresh();
    return { render, refresh, changeView, get state() { return state; }, dispose() { $('#view').firstElementChild?.dispose?.(); clearTimeout(draftTimer); disposed = true; ++sequence; api.runtime.onMessage.removeListener?.(onMessage); api.tabs.onActivated.removeListener?.(onTab); } };
  };
  if (root.document && (root.browser ?? root.chrome)) root.keyPanel = K.mountPanel(root.document, root.browser ?? root.chrome);
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
