/* The side panel shell: connection, page context, views and their shared states.
 * Metadata, matching and formatting come from Key; the panel only renders and sends intents. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const VIEWS = ['document', 'cite', 'save'];
  const CHECK_STATES = ['bot-check', 'access-denied', 'paywall', 'not-found'];
  K.mountPanel = function (doc, api) {
    const ui = K.panelKit(doc), { el, button, link, state: stateView, chipSelect, siteIcon, skeleton } = ui;
    const $ = s => doc.querySelector(s);
    let state = { view: 'save', phase: 'loading' }, sequence = 0, disposed = false, draftTimer, noticeTimer;
    const send = async message => { const result = await api.runtime.sendMessage(message); if (result?.ok === false) throw Error(result.error); return result; };
    // panel.html?tabId=N follows one tab (a tab-hosted panel, Firefox sidebar tests); else the active tab.
    const pinnedTab = Number.parseInt(new URLSearchParams(doc.defaultView?.location?.search ?? '').get('tabId') ?? '', 10) || undefined;
    const web = () => /^https?:\/\//.test(state.tab?.url ?? '');

    function notice(text, tone = '') {
      const n = $('#notice'); n.textContent = text; n.dataset.tone = tone; n.hidden = !text;
      clearTimeout(noticeTimer); if (text) noticeTimer = setTimeout(() => { n.hidden = true; }, 6000);
    }
    function connection() {
      const s = state;
      const [label, tone] = s.phase === 'loading' && s.connected === undefined ? ['Connecting', 'connecting']
        : !s.paired ? ['Not paired', 'attention'] : s.connected ? ['Connected', 'connected'] : ['Offline', 'offline'];
      $('#connection-label').textContent = label; $('#connection').dataset.state = tone;
    }
    function context() {
      const identity = $('#site-identity'), slot = $('#destination');
      identity.replaceChildren(); slot.replaceChildren();
      let host = ''; try { host = new URL(state.tab?.url).hostname.replace(/^www\./, ''); } catch {}
      $('#context').hidden = !web();
      if (!web()) return;
      identity.append(siteIcon(state.preview?.siteIcon ?? {}, state.tab?.favIconUrl), el('span', 'site-host', host));
      identity.title = state.tab?.title ?? host;
      const workspaces = state.targets?.workspaces ?? (state.workspace ? [state.workspace] : []);
      if (!state.paired || !state.connected || !state.workspace || !workspaces.length) return;
      const chip = chipSelect({ label: 'Library', icon: 'library', options: workspaces.map(w => [w.id, w.name]), value: state.workspace.id, className: 'destination',
        onChange: id => { const workspace = workspaces.find(w => w.id === id); if (state.view === 'save') void loadPage(id, state.draft); else render({ ...state, workspace, citeDraft: undefined, documentState: undefined }); } });
      chip.title = 'Library for saving and citing'; slot.append(chip);
    }
    function loadingView() {
      const box = el('section', 'loading'); box.setAttribute('aria-label', state.view === 'save' ? 'Reading this page' : 'Loading');
      if (state.view === 'save') box.append(skeleton(['chip', 'title', 'title short', 'line short', 'group', 'group-tall']));
      else box.append(skeleton(['field', 'row', 'row', 'row', 'row']));
      return box;
    }
    function pairSteps() {
      const list = el('ol', 'steps');
      for (const step of ['Open Key on this Mac.', 'Choose Settings › Library access › Connect browser.', 'Approve this browser on the page Key opens.']) list.append(el('li', '', step));
      return list;
    }
    function body() {
      const s = state;
      if (s.phase === 'loading') return loadingView();
      if (s.phase === 'error') return stateView({ icon: 'alert', tone: 'error', title: s.connected ? 'Couldn’t read this page' : 'Couldn’t reach Key', detail: s.error || 'Check that Key is open, then try again.',
        actions: [button('Try again', { kind: 'primary', icon: 'refresh', onClick: () => void (s.connected && s.view === 'save' ? loadPage(s.workspace?.id, s.draft) : refresh()) })] });
      if (!s.paired) return stateView({ icon: 'link', title: 'Connect Key to this browser', detail: 'Pair once to save pages to your library and cite your sources while you write.', extra: pairSteps(),
        actions: [link('Open Key', 'key://', { kind: 'primary', icon: 'open' }), button('Check again', { onClick: () => void refresh() })] });
      if (!s.connected) return stateView({ icon: 'open', title: 'Key not connected', detail: 'Open Key to reach your library. If Key is open, turn on Browser bridge in its Settings › Plugins. This tab’s place in the panel is kept.',
        actions: [link('Open Key', 'key://', { kind: 'primary', icon: 'open' }), button('Try again', { icon: 'refresh', onClick: () => void refresh() })] });
      if (!web()) return stateView({ icon: 'globe', title: 'Open a web page', detail: 'Key works on articles, documents and pages you open in this browser. Browser pages like settings and new tabs can’t be read.' });
      if (s.view === 'save' && !s.saved && (s.phase === 'check' || CHECK_STATES.includes(s.preview?.pageState))) return checkState();
      if (s.view === 'document' && K.createDocumentView) return K.createDocumentView({ doc, state: s, send, cite: query => void changeView('cite', query ? { citeDraft: { ...(s.citeDraft ?? {}), query } } : {}), changed: patch => { state = { ...state, ...patch }; } });
      if (s.view === 'cite' && K.createCiteView) return K.createCiteView({ doc, state: s, send, notice, changed: citeDraft => { state = { ...state, citeDraft }; } });
      if (s.view === 'save' && (s.preview || s.saved) && K.createSaveView) return withPlugins(K.createSaveView({ doc, state: s, send, reload: loadPage, cite: () => void changeView('cite'), changed: saveChanged }));
      return loadingView();
    }
    /** Plugins' panel sections and actions under the Save view (contributions.js). */
    function withPlugins(view) {
      const area = K.contributions?.createPluginArea({ doc, state, send, notice });
      if (!area) return view;
      const wrap = el('div', 'with-plugins'); wrap.append(view, area);
      wrap.dispose = () => view.dispose?.(); if (view.captureChanged) wrap.captureChanged = c => view.captureChanged(c);
      return wrap;
    }
    function checkState() {
      const kind = state.preview?.pageState;
      const [title, detail] = kind === 'paywall' ? ['This page is behind a paywall', 'Sign in or use your institution’s access in this tab, then try again. Key can still save what the page shows.']
        : kind === 'not-found' ? ['This page wasn’t found', 'The publisher returned an error page. Check the address, then try again.']
        : kind === 'access-denied' ? ['The site refused access', 'Sign in to the site in this tab, then try again.']
        : ['This page needs you first', 'Finish the check in this tab, then try again.'];
      const doi = state.preview?.candidate?.doi;
      const retry = button('Try again', { kind: doi ? 'secondary' : 'primary', icon: 'refresh', onClick: () => void loadPage(state.workspace?.id, state.draft) });
      // The address names the work: Key can add it by its DOI without the page (the check
      // itself stays the person's to finish).
      const byDoi = doi && button('Save by DOI', { kind: 'primary', icon: 'save', onClick: () => void saveByDoi(byDoi, doi) });
      const view = stateView({ icon: 'lock', tone: 'attention', title, detail: doi ? `${detail} Its DOI, ${doi}, was found in the address, so Key can save the work by its DOI instead.` : detail, actions: byDoi ? [byDoi, retry] : [retry] });
      if (state.doiError) { const error = el('p', 'form-error', state.doiError); error.setAttribute('role', 'alert'); view.append(error); }
      return view;
    }
    async function saveByDoi(control, doi) {
      control.disabled = true;
      const tab = state.tab, request = sequence;
      try {
        const result = await send({ keyUi: 'saveDoi', tabId: tab.id, url: tab.url, doi, workspaceId: state.workspace?.id, draft: state.draft ?? {} });
        if (disposed || request !== sequence || state.tab?.id !== tab.id) return;
        render({ ...state, saved: { id: result.id, title: result.title, ...(result.existed ? { updated: true } : {}) }, doiError: undefined });
      } catch (error) { if (!disposed) render({ ...state, doiError: error.message }); }
    }
    function saveChanged(draft, saved, error) {
      // A save that failed after its progress showed goes back to the card with the error.
      if (saved === null) state = { ...state, draft, saved: undefined, capture: undefined, saveError: error };
      else state = { ...state, draft, ...(saved ? { saved, capture: saved.pending ? undefined : state.capture && state.capture.id === saved.capture?.id ? state.capture : saved.capture ?? state.capture, saveError: undefined } : {}) };
      clearTimeout(draftTimer); const tab = state.tab;
      draftTimer = setTimeout(() => { void send({ keyUi: 'panelDraft', tabId: tab.id, url: tab.url, draft }).catch(() => {}); }, 200);
      if (saved !== undefined) render();
    }
    function render(next = state) {
      state = next;
      doc.documentElement.dataset.theme = state.settings?.theme ?? 'system';
      K.applyTheme?.(doc, state.themeCss ?? '');
      connection(); context();
      $('#view').setAttribute('aria-labelledby', `tab-${state.view}`);
      for (const tab of doc.querySelectorAll('[data-view]')) { const selected = tab.dataset.view === state.view; tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected ? 0 : -1; }
      const main = $('#view'); main.firstElementChild?.dispose?.(); main.replaceChildren(); main.dataset.view = state.view;
      main.setAttribute('aria-busy', String(state.phase === 'loading'));
      main.append(body());
      return state;
    }
    async function refresh() {
      const request = ++sequence;
      try {
        const [connected, context] = await Promise.all([send({ keyUi: 'state' }), send({ keyUi: 'panelState', ...(pinnedTab ? { tabId: pinnedTab } : {}) })]);
        if (disposed || request !== sequence) return;
        const same = state.tab?.id === context.tab?.id && state.tab?.url === context.tab?.url;
        const kept = same ? state : {};
        const citeDraft = same && context.editor?.trigger && context.editor.query !== state.editor?.query ? { ...(state.citeDraft ?? {}), query: context.editor.query } : kept.citeDraft;
        // A capture still known for this page (the panel was closed while it ran) shows again.
        const capture = context.captures?.[0];
        const fromCapture = !same && capture ? { saved: { id: capture.sourceId, title: capture.title, ...(capture.source === 'updated' ? { updated: true } : {}) }, capture } : {};
        render({ ...kept, ...connected, ...context, ...fromCapture, citeDraft, draft: same ? state.draft ?? context.draft : context.draft, phase: same && state.phase === 'check' ? 'check' : 'ready', view: VIEWS.includes(context.view) ? context.view : 'save' });
        if (state.view === 'save' && state.connected && !state.preview && !state.saved && web()) await loadPage();
      } catch (error) { if (!disposed && request === sequence) render({ ...state, phase: 'error', error: error.message }); }
    }
    async function loadPage(workspaceId, draft = state.draft) {
      if (!state.tab) return;
      const request = ++sequence, tab = state.tab;
      render({ ...state, draft, phase: 'loading', saved: undefined });
      try {
        let targets = await send({ keyUi: 'targets', workspaceId });
        // The site's last destination, else the default library and collection from the settings.
        const remembered = targets.preferences?.sites?.[new URL(tab.url).origin] ?? state.settings?.defaultTarget;
        if (!workspaceId && remembered && remembered.workspaceId !== targets.workspace.id && targets.workspaces.some(w => w.id === remembered.workspaceId)) targets = await send({ keyUi: 'targets', workspaceId: remembered.workspaceId });
        draft = K.saveDraft(draft);
        if (!draft.collectionId && remembered?.collectionId && remembered.workspaceId === targets.workspace.id) draft.collectionId = remembered.collectionId;
        if (draft.collectionId && !targets.collections.some(c => c.id === draft.collectionId)) delete draft.collectionId;
        if (workspaceId && workspaceId !== state.workspace?.id) delete draft.updateId;
        const [preview, contributions] = await Promise.all([send({ keyUi: 'preview', tabId: tab.id, intent: state.intent, workspaceId: targets.workspace.id }), send({ keyUi: 'contributions', tabId: tab.id }).catch(() => ({ plugins: [] }))]);
        if (disposed || request !== sequence) return;
        render({ ...state, preview, contributions, targets, workspace: targets.workspace, draft, phase: CHECK_STATES.includes(preview.pageState) ? 'check' : 'ready' });
      } catch (error) { if (!disposed && request === sequence) render({ ...state, phase: 'error', error: error.message }); }
    }
    async function changeView(view, patch = {}) {
      if (!VIEWS.includes(view)) return;
      render({ ...state, ...patch, view, phase: state.phase === 'check' && view !== 'save' ? 'ready' : state.phase });
      if (view === 'save' && state.connected && !state.preview && !state.saved && web()) void loadPage();
      if (state.tab?.id !== undefined) {
        try { await send({ keyUi: 'panelView', tabId: state.tab.id, view }); } catch (error) { notice(error.message, 'error'); }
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
    // Mod+Enter submits the current view from anywhere in the panel, not only inside its form.
    const onKey = event => {
      if (event.defaultPrevented || event.isComposing || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
      const form = $('#view form'); if (!form) return;
      event.preventDefault(); form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new doc.defaultView.Event('submit', { cancelable: true }));
    };
    doc.addEventListener('keydown', onKey);
    // The sticky heads' heights, for the view head's offset and for scrolling focus into view.
    const measure = () => {
      const top = $('#panel-top')?.offsetHeight ?? 0, head = $('#view .view-head')?.offsetHeight ?? 0;
      doc.documentElement.style.setProperty('--panel-top-h', `${top}px`); doc.documentElement.style.setProperty('--view-head-h', `${head}px`);
    };
    const Observer = doc.defaultView?.ResizeObserver;
    if (Observer) { const watch = new Observer(measure); watch.observe($('#panel-top')); new doc.defaultView.MutationObserver(() => { const head = $('#view .view-head'); if (head) watch.observe(head); measure(); }).observe($('#view'), { childList: true }); }
    doc.defaultView?.addEventListener?.('scroll', () => { const head = $('#view .view-head'); head?.classList.toggle('stuck', (doc.defaultView.scrollY ?? 0) > 0); }, { passive: true });
    $('#settings').append(ui.icon('settings'));
    $('#settings').onclick = () => void api.runtime.openOptionsPage?.();
    const onMessage = message => {
      if (message?.keyCapture && message.keyCapture.tabId === state.tab?.id) {
        const capture = message.keyCapture;
        if (state.capture?.id && state.capture.id !== capture.id && !state.saved?.pending) return;
        state = { ...state, capture };
        const view = $('#view').firstElementChild;
        if (view?.captureChanged) view.captureChanged(capture); else if (state.view === 'save' && state.saved) render();
        return;
      }
      if (typeof message?.keyDocumentEvent === 'string' && message.tabId === state.tab?.id) { $('#view').firstElementChild?.documentEvent?.(message); return; }
      if (Number.isInteger(message?.keyPanelChanged) && message.keyPanelChanged === state.tab?.id) void refresh(); else if (Number.isInteger(message?.keyPanelChanged) && !state.tab) void refresh(); };
    const onTab = () => { render({ view: state.view, phase: 'loading', paired: state.paired, connected: state.connected, settings: state.settings }); void refresh(); };
    api.runtime.onMessage.addListener(onMessage); api.tabs.onActivated.addListener(onTab);
    render(); void refresh();
    return { render, refresh, changeView, notice, get state() { return state; }, dispose() { $('#view').firstElementChild?.dispose?.(); clearTimeout(draftTimer); clearTimeout(noticeTimer); disposed = true; ++sequence; api.runtime.onMessage.removeListener?.(onMessage); api.tabs.onActivated.removeListener?.(onTab); doc.removeEventListener('keydown', onKey); } };
  };
  if (root.document && (root.browser ?? root.chrome)?.runtime?.id && root.document.querySelector('#view')) root.keyPanel = K.mountPanel(root.document, root.browser ?? root.chrome);
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
