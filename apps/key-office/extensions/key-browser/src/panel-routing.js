/* Native panel lifecycle. Open first, before any promise can consume the gesture. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const views = ['document', 'cite', 'save'];
  const web = tab => Number.isInteger(tab?.id) && /^https?:\/\//.test(tab.url ?? '');
  const documentUrl = url => { try { const u = new URL(url); u.hash = ''; return u.href; } catch { return ''; } };
  K.installPanel = function (api) {
    const pending = new Map(), tabs = new Map();
    let activeTab;
    const storage = api.storage.session ?? api.storage.local;
    const key = id => `panel:${id}`;
    const emit = tabId => api.runtime.sendMessage?.({ keyPanelChanged: tabId })?.catch(() => {});
    const queue = (id, fn) => {
      const next = (pending.get(id) ?? Promise.resolve()).catch(() => {}).then(fn);
      pending.set(id, next);
      void next.finally(() => { if (pending.get(id) === next) pending.delete(id); }).catch(() => {});
      return next;
    };
    async function state(tabId) {
      await pending.get(tabId)?.catch(() => {});
      return (await storage.get(key(tabId)))[key(tabId)] ?? { tabId, view: 'save', revision: 0 };
    }
    function remember(tab, requested, intent, frameId) {
      return queue(tab.id, async () => {
        const old = (await storage.get(key(tab.id)))[key(tab.id)];
        const same = old && documentUrl(old.url) === documentUrl(tab.url);
        const view = views.includes(requested) ? requested : same ? old.view : (K.docsDocument(tab.url) || K.overleafProject(tab.url)) ? 'document' : 'save';
        const value = { ...(same ? old : {}), explicitView: !!requested || !!(same && old.explicitView), tabId: tab.id, url: tab.url, title: String(tab.title ?? '').slice(0, 300), view, revision: (old?.revision ?? 0) + 1 };
        // Cite asked for (the floating button, the shortcut, a trigger): Key's finder opens once for it.
        if (requested === 'cite') value.find = value.revision;
        if (intent) value.intent = { kind: ['page','selection','pdf','image','video','link'].includes(intent.kind) ? intent.kind : 'page', ...(/^https?:\/\//.test(intent.url ?? '') ? { url: String(intent.url).slice(0,16000) } : {}) };
        if (Number.isInteger(frameId)) value.frameId = frameId;
        await storage.set({ [key(tab.id)]: value }); emit(tab.id); return value;
      });
    }
    function open(tab, view, intent, frameId) {
      if (!web(tab)) return Promise.resolve({ ok: false, error: 'Open a web page to use Key.' });
      // Do not move this below storage, editor capture, tabs.get or tabs.query.
      let opening;
      try {
        opening = api.sidePanel ? api.sidePanel.open({ tabId: tab.id }) : api.sidebarAction ? api.sidebarAction.open() : Promise.reject(Error('This browser has no side panel API'));
      } catch (error) { opening = Promise.reject(error); }
      const remembered = remember(tab, view, intent, frameId);
      return Promise.all([Promise.resolve(opening).then(() => ({ ok: true }), () => ({ ok: false, needsGesture: true, error: 'Click the Key toolbar button to open the panel.' })), remembered])
        .then(([outcome, value]) => ({ ...outcome, panel: value }), () => ({ ok: false, error: 'Key could not keep this tab’s state. Retry from the toolbar.' }));
    }
    function editor(tab, frameId, context) {
      return queue(tab.id, async () => {
        const old = (await storage.get(key(tab.id)))[key(tab.id)] ?? { tabId: tab.id, url: tab.url, view: 'cite' };
        if (documentUrl(old.url) !== documentUrl(tab.url)) return { ok: false };
        const value = { frameId, kind: String(context?.kind ?? 'unsupported').slice(0,40), query: String(context?.query ?? '').slice(0,80), trigger: context?.trigger === true };
        if (['cite','citep','citet','parencite','textcite','autocite'].includes(context?.command)) value.command = context.command;
        if (context?.overleaf) value.overleaf = { files: (Array.isArray(context.overleaf.files) ? context.overleaf.files : []).filter(f => typeof f === 'string' && f.length <= 512 && /\.bib$/i.test(f)).slice(0,100) };
        if (typeof context?.bibliography === 'string') value.bibliography = context.bibliography.slice(0,512);
        if (typeof context?.reason === 'string') value.reason = context.reason.slice(0,500);
        // The citation the cursor is in: Cite edits it.
        const at = globalThis.KeyBrowser?.panelProtocol?.citationAt(context?.at); if (at) value.at = at;
        const changed = JSON.stringify(old.editor) !== JSON.stringify(value);
        await storage.set({ [key(tab.id)]: { ...old, editor: value, ...(!old.explicitView ? { view: 'cite' } : {}) } });
        if (changed) emit(tab.id); return { ok: true };
      });
    }
    function draft(tab, expectedUrl, value) {
      return queue(tab.id, async () => {
        if (documentUrl(tab.url) !== documentUrl(expectedUrl)) throw Error('The page changed. Read it again before editing.');
        const old = (await storage.get(key(tab.id)))[key(tab.id)] ?? { tabId: tab.id, url: tab.url, view: 'save' };
        if (documentUrl(old.url) !== documentUrl(expectedUrl)) throw Error('The page changed. Read it again before editing.');
        await storage.set({ [key(tab.id)]: { ...old, draft: K.saveDraft(value) } });
        return { ok: true };
      });
    }
    function configure(tab) {
      tabs.set(tab.id, tab);
      return api.sidePanel?.setOptions({ tabId: tab.id, path: 'panel.html', enabled: web(tab) })?.catch(() => {});
    }
    (api.action ?? api.browserAction)?.onClicked.addListener(tab => { void open(tab); });
    api.tabs.onUpdated.addListener((id, info, tab) => {
      const previous = tabs.get(id);
      configure(tab);
      if (activeTab?.id === id) activeTab = tab;
      if (info.status === 'loading' || (info.url && documentUrl(info.url) !== documentUrl(previous?.url))) {
        void queue(id, async () => {
          const old = (await storage.get(key(id)))[key(id)];
          await storage.remove(key(id));
          if (web(tab)) await storage.set({ [key(id)]: { tabId: id, url: tab.url, title: String(tab.title ?? '').slice(0,300), view: K.docsDocument(tab.url) || K.overleafProject(tab.url) ? 'document' : 'save', revision: (old?.revision ?? 0) + 1 } });
          emit(id);
        });
      }
    });
    api.tabs.onActivated?.addListener(({ tabId }) => {
      activeTab = tabs.get(tabId);
      void api.tabs.get(tabId).then(tab => { activeTab = tab; configure(tab); emit(tabId); }).catch(() => {});
    });
    api.tabs.onRemoved.addListener(id => { tabs.delete(id); if (activeTab?.id === id) activeTab = undefined; void queue(id, () => storage.remove(key(id))); });
    void api.tabs.query?.({}).then(all => { for (const tab of all) { configure(tab); if (tab.active) activeTab = tab; } }).catch(() => {});
    return { open, state, remember, draft, editor, get activeTab() { return activeTab; } };
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
