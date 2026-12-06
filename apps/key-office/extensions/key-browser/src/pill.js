/* The floating button: a small pill docked at the right edge of pages Key can help with, with
 * the one or two actions that fit the page (add an article, read its PDF, save a video with its
 * transcript) and Key's mark, which opens the side panel. Shipped code only; it reads the page's
 * address and metadata tags (pill-detect.js), and the worker decides with the person's settings
 * whether it shows (and, only for kinds they turned on, asks Key's preview). It never takes
 * focus, never moves the page (fixed, in a shadow root) and collapses to the mark on its own. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const COLLAPSE_MS = 4000;
  const CSS = `
    :host { all: initial; }
    .pill { position: fixed; right: 0; z-index: 2147483645; display: flex; align-items: center; gap: 4px; height: 36px; padding: 4px 4px 4px 4px; box-sizing: border-box;
      border-radius: 18px 0 0 18px; background: var(--kx-bg-raised); color: var(--kx-text); box-shadow: var(--kx-shadow-pop), inset 0 0 0 1px var(--kx-line);
      font: 500 13px/1 var(--kx-font); -webkit-font-smoothing: antialiased; transform: translateY(-50%); }
    .pill[hidden] { display: none; }
    .mark { position: relative; flex: 0 0 auto; width: 28px; height: 28px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 14px; background: transparent; color: var(--kx-text);
      font: 700 14px/1 var(--kx-font-display, var(--kx-font)); cursor: grab; touch-action: none; }
    .mark:hover { background: var(--kx-fill-2); } .mark svg { display: block; pointer-events: none; }
    .mark:active { cursor: grabbing; }
    .badge { position: absolute; top: -2px; right: -2px; width: 10px; height: 10px; border-radius: 5px; background: var(--kx-accent); box-shadow: 0 0 0 2px var(--kx-bg-raised); }
    .badge[data-tone="done"] { background: var(--kx-green); } .badge[data-tone="attention"] { background: var(--kx-amber); } .badge[hidden] { display: none; }
    .body { display: flex; align-items: center; gap: 4px; overflow: hidden; max-width: 420px; }
    .pill[data-collapsed] .body { max-width: 0; }
    .pill[data-collapsed] { padding-right: 4px; }
    .pill[data-collapsed] .more, .pill[data-collapsed] .menu { display: none; }
    .act { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border: 0; border-radius: 14px; background: var(--kx-fill); color: var(--kx-text); font: 500 13px/1 var(--kx-font); white-space: nowrap; text-decoration: none; cursor: default; }
    .act:hover { background: var(--kx-fill-2); }
    .act.primary { background: var(--kx-accent); color: var(--kx-accent-ink); }
    .act.primary:hover { background: color-mix(in srgb, var(--kx-accent), var(--kx-text) 8%); }
    .act:disabled { opacity: .6; }
    .status { padding: 0 8px; color: var(--kx-text-2); font-size: 12px; white-space: nowrap; }
    .more { width: 24px; height: 28px; padding: 0; border: 0; border-radius: 12px; background: transparent; color: var(--kx-text-2); font: 700 15px/1 var(--kx-font); cursor: default; }
    .more svg { display: block; margin: auto; }
    .more:hover { background: var(--kx-fill); color: var(--kx-text); }
    .menu { position: absolute; right: 8px; top: calc(100% + 6px); min-width: 196px; padding: 4px; border-radius: 12px; background: var(--kx-bg-raised); box-shadow: var(--kx-shadow-pop), inset 0 0 0 1px var(--kx-line); display: grid; }
    .menu[hidden] { display: none; }
    .menu button { height: 24px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: var(--kx-text); font: 400 13px/1 var(--kx-font); text-align: left; cursor: default; }
    .menu button:hover, .menu button:focus-visible { background: var(--kx-accent); color: var(--kx-accent-ink); outline: none; }
    .menu hr { margin: 4px 8px; border: 0; border-top: 1px solid var(--kx-line); }
    button:focus-visible, a:focus-visible { outline: 2px solid var(--kx-accent); outline-offset: 2px; }
    @media (prefers-reduced-motion: no-preference) { .body { transition: max-width 200ms cubic-bezier(.2,.8,.2,1); } .act, .more { transition: background-color 120ms; } }
  `;
  /** Words for each part of the pill, from what the worker said about the page. */
  K.pillModel = function (state) {
    if (!state?.show) return undefined;
    const capture = state.capture, ft = capture?.fullText, tr = capture?.transcript;
    const busy = ['waiting', 'looking', 'downloading', 'saving'].includes(ft?.state) || ['waiting', 'looking', 'saving'].includes(tr?.state);
    const actions = [];
    const id = state.inLibrary?.sourceId ?? capture?.sourceId;
    if (state.category === 'video') {
      if (id) actions.push({ op: 'open', label: 'In your library — Open', href: `key://source/${encodeURIComponent(id)}` });
      else actions.push({ op: 'transcript', label: 'Add with transcript', primary: true });
    } else if (id) {
      actions.push({ op: 'open', label: 'In your library — Open', href: `key://source/${encodeURIComponent(id)}` });
      if (state.pdf && !busy) actions.push({ op: 'readPdf', label: 'Read PDF' });
    } else {
      actions.push({ op: 'add', label: 'Add to library', primary: true });
      if (state.pdf) actions.push({ op: 'readPdf', label: 'Read PDF' });
    }
    const status = ft ? ({ waiting: 'Saving…', looking: 'Finding PDF…', downloading: 'Downloading PDF…', saving: 'Saving full text…', pdf: 'PDF saved', page: 'Page saved instead', failed: 'Full text not saved' })[ft.state]
      : tr ? ({ waiting: 'Saving…', looking: 'Reading captions…', saving: 'Saving transcript…', saved: 'Transcript saved', none: 'No captions', failed: 'Transcript not saved' })[tr.state] : undefined;
    const tone = busy ? 'busy' : ft?.state === 'pdf' || tr?.state === 'saved' || (id && !capture) ? 'done' : ft?.state === 'page' || ft?.state === 'failed' || tr?.state === 'failed' ? 'attention' : undefined;
    return { actions: busy ? actions.filter(a => a.op === 'open') : actions, status, tone, busy, readingList: !id && state.category !== 'editors' && !state.readingListOff };
  };

  K.createPill = function ({ doc, send, storage = {} }) {
    const host = doc.createElement('div'); host.dataset.keyBrowser = 'pill';
    const shadow = host.attachShadow({ mode: 'closed' });
    if (storage.tokens) { const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = storage.tokens; shadow.append(link); }
    const style = doc.createElement('style'); style.textContent = CSS; shadow.append(style);
    const pill = doc.createElement('div'); pill.className = 'pill'; pill.hidden = true; pill.setAttribute('role', 'group'); pill.setAttribute('aria-label', 'Key');
    const mark = doc.createElement('button'); mark.type = 'button'; mark.className = 'mark'; if (K.keyMark) mark.append(K.keyMark(doc, 20)); else mark.textContent = 'K'; mark.setAttribute('aria-label', 'Open Key’s panel (drag to move)'); mark.title = 'Key';
    const badge = doc.createElement('span'); badge.className = 'badge'; badge.hidden = true; mark.append(badge);
    const body = doc.createElement('div'); body.className = 'body';
    const more = doc.createElement('button'); more.type = 'button'; more.className = 'more'; if (K.panelIcon) more.append(K.panelIcon(doc, 'more', 16)); else more.textContent = '⋯'; more.setAttribute('aria-label', 'More Key options'); more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false');
    const menu = doc.createElement('div'); menu.className = 'menu'; menu.setAttribute('role', 'menu'); menu.hidden = true;
    pill.append(mark, body, more, menu); shadow.append(pill);
    let state, model, timer, top = 50, collapsed = false, gone = false;
    const keepFocus = el => { el.addEventListener('mousedown', e => e.preventDefault()); };
    for (const el of [mark, more]) keepFocus(el);

    function collapse() { if (!collapsed && !pill.matches(':hover') && !pill.contains(shadow.activeElement) && menu.hidden) { collapsed = true; pill.dataset.collapsed = ''; } }
    function expand() { collapsed = false; delete pill.dataset.collapsed; clearTimeout(timer); timer = setTimeout(collapse, COLLAPSE_MS); }
    function place() { pill.style.top = `${top}%`; }
    function draw() {
      model = K.pillModel(state);
      if (!model || gone) { pill.hidden = true; return; }
      pill.hidden = false; place();
      body.replaceChildren();
      for (const action of model.actions) {
        const el = doc.createElement(action.href ? 'a' : 'button'); el.className = `act ${action.primary ? 'primary' : ''}`.trim(); el.textContent = action.label; el.dataset.op = action.op;
        if (action.href) el.href = action.href; else { el.type = 'button'; keepFocus(el); el.addEventListener('click', () => void run(action.op)); }
        body.append(el);
      }
      if (state.pluginNote && !model.status) { const s = doc.createElement('span'); s.className = 'status'; s.setAttribute('role', 'status'); s.textContent = state.pluginNote; body.append(s); }
      if (model.status) { const s = doc.createElement('span'); s.className = 'status'; s.setAttribute('role', 'status'); s.textContent = model.status; body.append(s); }
      badge.hidden = !model.tone; if (model.tone) badge.dataset.tone = model.tone;
      menu.replaceChildren();
      const item = (label, onClick) => { const b = doc.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.textContent = label; b.addEventListener('click', () => { closeMenu(); onClick(); }); menu.append(b); };
      if (model.readingList && !model.busy) item('Add to reading list', () => void run('readingList'));
      // Plugins' pill actions (data from Key; the action runs in Key).
      for (const a of (state.pluginActions ?? []).slice(0, 6)) item(String(a.title), () => void runPlugin(a));
      item('Open Key’s panel', () => void openPanel());
      menu.append(doc.createElement('hr'));
      item('Hide on this site', () => void hide('site'));
      item('Hide for 1 day', () => void hide('day'));
    }
    async function run(op) {
      if (op === 'readPdf' && model.actions.find(a => a.op === 'open')) { /* Open is the link; Read PDF opens the same source. */ }
      for (const b of body.querySelectorAll('button')) b.disabled = true;
      try { const next = await send({ action: 'pillDo', op }); if (next?.state) state = { ...state, ...next.state }; }
      catch (error) { state = { ...state, capture: { ...(state.capture ?? {}), fullText: { state: 'failed', detail: error.message } } }; }
      draw(); expand();
    }
    async function runPlugin(a) {
      try { const r = await send({ action: 'pillContribute', pluginId: a.pluginId, id: a.id }); state = { ...state, pluginNote: r?.result?.message ?? `${a.title}: done` }; }
      catch (error) { state = { ...state, pluginNote: error.message }; }
      draw(); expand();
    }
    function openPanel() { return send({ action: 'panel', view: 'save' }).catch(() => {}); }
    async function hide(scope) { gone = true; draw(); await send({ action: 'pillHide', scope }).catch(() => {}); }
    function closeMenu() { menu.hidden = true; more.setAttribute('aria-expanded', 'false'); }
    more.addEventListener('click', () => { menu.hidden = !menu.hidden; more.setAttribute('aria-expanded', String(!menu.hidden)); expand(); });
    menu.addEventListener('keydown', e => {
      const items = [...menu.querySelectorAll('button')], i = items.indexOf(shadow.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
      if (e.key === 'Escape') { closeMenu(); more.focus(); }
    });
    pill.addEventListener('keydown', e => { if (e.key === 'Escape' && menu.hidden) { collapse(); } });
    pill.addEventListener('pointerenter', expand); pill.addEventListener('focusin', expand);
    pill.addEventListener('pointerleave', () => { clearTimeout(timer); timer = setTimeout(collapse, 1200); });

    // The mark: a click opens the panel (inside the click, while the gesture lasts); a drag moves the pill up or down.
    let drag;
    mark.addEventListener('pointerdown', e => { drag = { y: e.clientY, top, moved: false }; mark.setPointerCapture?.(e.pointerId); });
    mark.addEventListener('pointermove', e => {
      if (!drag) return; const dy = e.clientY - drag.y;
      if (!drag.moved && Math.abs(dy) < 4) return; drag.moved = true;
      const height = doc.defaultView.innerHeight || 800; top = Math.max(8, Math.min(92, drag.top + dy / height * 100)); place();
    });
    mark.addEventListener('pointerup', () => { if (drag?.moved) void send({ action: 'pillPosition', top: Math.round(top * 10) / 10 }).catch(() => {}); });
    mark.addEventListener('click', e => { const moved = drag?.moved; drag = undefined; if (moved) { e.preventDefault(); return; } void openPanel(); });
    mark.addEventListener('keydown', e => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); top = Math.max(8, Math.min(92, top + (e.key === 'ArrowUp' ? -5 : 5))); place(); void send({ action: 'pillPosition', top }).catch(() => {}); } });
    const onScroll = () => { if (!pill.hidden) { clearTimeout(timer); collapse(); } };
    doc.defaultView.addEventListener('scroll', onScroll, { passive: true });

    function update(next) { if (next && typeof next === 'object') { state = { ...state, ...next }; if (Number.isFinite(next.position)) top = Math.max(8, Math.min(92, next.position)); } draw(); if (!pill.hidden) expand(); }
    (doc.body ?? doc.documentElement).append(host);
    return { host, shadow, pill, update, collapse, expand, get state() { return state; }, get top() { return top; }, get collapsed() { return collapsed; }, dispose() { clearTimeout(timer); doc.defaultView.removeEventListener('scroll', onScroll); host.remove(); } };
  };

  /** In the page: once it has settled, ask the worker whether the pill belongs here. */
  K.startPill = function (api, doc = root.document) {
    if (!doc || root.top !== root || doc.contentType !== 'text/html' && doc.contentType !== 'application/xhtml+xml') return;
    if (doc.querySelector('[data-key-browser="pill"]')) return;
    const send = async message => { const result = await api.runtime.sendMessage({ keyContent: true, ...message }); if (result?.ok === false) throw Error(result.error); return result; };
    let pill;
    const begin = async () => {
      const facts = K.pageFacts(doc);
      const answer = await send({ action: 'pill', facts }).catch(() => undefined);
      if (!answer?.show) return;
      pill = K.createPill({ doc, send, storage: { tokens: api.runtime.getURL('shadow-tokens.css') } });
      pill.update(answer);
    };
    api.runtime.onMessage.addListener(message => { if (message?.keyPill && pill) pill.update(message.keyPill); });
    const settle = () => setTimeout(() => (root.requestIdleCallback ?? (f => f()))(() => void begin(), { timeout: 2000 }), 1500);
    if (doc.readyState === 'complete') settle(); else root.addEventListener('load', settle, { once: true });
  };
  if (typeof module !== 'undefined') module.exports = K;
  else if (root.chrome?.runtime?.id || root.browser?.runtime?.id) K.startPill(root.browser ?? root.chrome);
})(globalThis);
