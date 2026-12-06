/* Content script (isolated world, every frame). Keeps the editor cursor the panel inserts at,
 * shows one small in-page button beside a focused editor, notices inline triggers (`@key/`,
 * `\cite{` and the other LaTeX cite commands) and answers the panel's document operations
 * (document-api.js). It never consumes a key, composition, undo or page shortcut: every
 * listener is passive, nothing runs while an IME composes, and the button never takes focus.
 */
(function () {
  globalThis.KeyBrowser?.disposeContent?.();
  if (globalThis.keyBrowserContentInstalled) return;
  globalThis.keyBrowserContentInstalled = true;
  const api = globalThis.browser ?? globalThis.chrome, K = globalThis.KeyBrowser;
  let target, saved, trigger, button, buttonControl, buttonTarget, noticeHost, hideTimer, placeTimer, captureTimer;
  let settings = K.settings(), bibliography, captureRevision = 0, composing = false, inserting = false, triggerActive = false;
  const ADVANCED = '.cm-editor,.CodeMirror,.monaco-editor,.ProseMirror,.ace_editor,.ql-editor,.ck-editor__editable,[data-lexical-editor],[data-slate-editor],.public-DraftEditor-content,.notion-page-content,#WACViewPanel_EditingElement,.WACViewPanel_EditingElement';
  const SPECIAL_HOSTS = /(^|\.)(notion\.so|notion\.site|mail\.google\.com|officeapps\.live\.com|sharepoint\.com)$/;
  const docs = () => K.docsDocument(location.href);
  const advanced = e => e?.closest?.(ADVANCED) || (SPECIAL_HOSTS.test(location.hostname) && e?.isContentEditable);
  const docsTarget = e => docs() && e?.closest?.('.kix-appview-editor,.kix-canvas-tile-content,.docs-texteventtarget-iframe,.docs-texteventtarget,#docs-editor');
  const eligible = e => K.editorFor(e) || docsTarget(e) || (advanced(e) && e?.closest?.('textarea,input,[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]'));
  const send = async message => { const result = await api.runtime.sendMessage({ keyContent: true, ...message }); if (result?.ok === false) throw Error(result.error); return result; };
  const cancel = record => { if (record?.handle) void send({ action: 'editor', operation: 'cancel', args: { handle: record.handle } }).catch(() => {}); };
  const viaMain = e => advanced(e) || docsTarget(e);

  function surface(kind) {
    const host = document.createElement('div'); host.dataset.keyBrowser = kind; host.dataset.theme = settings.theme;
    const shadow = host.attachShadow({ mode: 'closed' });
    const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = api.runtime.getURL('shadow-tokens.css'); shadow.append(link);
    const style = document.createElement('style'); style.textContent = SURFACE_CSS; shadow.append(style);
    document.documentElement.append(host); return { host, shadow };
  }
  const SURFACE_CSS = `
    :host { all: initial; display: block; }
    .trigger { box-sizing: border-box; display: grid; place-items: center; width: 24px; height: 24px; padding: 0; border: 1px solid var(--kx-line); border-radius: 7px;
      background: var(--kx-bg-raised); color: var(--kx-text-2); box-shadow: var(--kx-shadow-sm); cursor: pointer; opacity: 0; transform: scale(.92);
      transition: opacity 140ms ease, transform 140ms ease, color 120ms ease, border-color 120ms ease; }
    .trigger[data-shown] { opacity: .92; transform: none; }
    .trigger:hover { opacity: 1; color: var(--kx-accent); border-color: var(--kx-line-strong); }
    .trigger:focus-visible { outline: 2px solid var(--kx-accent); outline-offset: 2px; opacity: 1; }
    .trigger svg { width: 16px; height: 16px; }
    .toast { box-sizing: border-box; display: grid; grid-template-columns: 1fr auto; gap: 8px 12px; align-items: start; max-width: 340px; padding: 12px 12px 12px 14px;
      border: 1px solid var(--kx-line); border-radius: 10px; background: var(--kx-bg-raised); color: var(--kx-text); font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      box-shadow: var(--kx-shadow-pop); animation: in 160ms ease; }
    .toast p { margin: 0; }
    .toast .actions { grid-column: 1 / -1; display: flex; gap: 8px; justify-content: flex-end; }
    .toast textarea { grid-column: 1 / -1; box-sizing: border-box; width: 100%; min-height: 56px; resize: vertical; border: 1px solid var(--kx-line); border-radius: 7px; padding: 6px 8px;
      background: var(--kx-bg-sunken); color: var(--kx-text); font: 12px/1.4 var(--kx-font-mono); }
    .toast button { font: inherit; font-size: 12px; color: var(--kx-text); background: var(--kx-bg); border: 1px solid var(--kx-line); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
    .toast button.primary { background: var(--kx-accent); color: var(--kx-accent-ink); border-color: transparent; }
    .toast button.close { border: 0; background: transparent; color: var(--kx-text-2); padding: 0 2px; font-size: 16px; line-height: 1; }
    .toast button.close svg { display: block; }
    .toast button:focus-visible { outline: 2px solid var(--kx-accent); outline-offset: 2px; }
    @keyframes in { from { opacity: 0; transform: translateY(4px); } }
    @media (prefers-reduced-motion: reduce) { .trigger, .toast { transition: none; animation: none; } }`;
  const icon = () => {
    const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.4'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('aria-hidden', 'true');
    // Two quotation marks: "cite".
    for (const d of ['M3.5 9.5c0-2.4 1-3.9 3-4.6', 'M3.5 9.5h2.2v2.6H3.5z', 'M9 9.5c0-2.4 1-3.9 3-4.6', 'M9 9.5h2.2v2.6H9z']) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); svg.append(p); }
    return svg;
  };

  function notice(text, { copyText, gesture = false, copyLabel } = {}) {
    noticeHost?.remove(); const { host, shadow } = surface('notice'); noticeHost = host;
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647';
    const card = document.createElement('div'); card.className = 'toast'; card.setAttribute('role', 'status');
    const message = document.createElement('p'); message.textContent = text;
    const close = document.createElement('button'); close.className = 'close'; if (K.panelIcon) close.append(K.panelIcon(document, 'close', 14)); else close.textContent = '×'; close.setAttribute('aria-label', 'Dismiss'); close.onclick = () => { noticeHost?.remove(); noticeHost = undefined; };
    card.append(message, close);
    const actions = document.createElement('div'); actions.className = 'actions';
    if (copyText) {
      const field = document.createElement('textarea'); field.value = copyText; field.readOnly = true; field.setAttribute('aria-label', 'Citation to copy'); card.append(field);
      const copy = document.createElement('button'); copy.className = 'primary'; copy.textContent = copyLabel ?? 'Copy';
      copy.onclick = () => void navigator.clipboard.writeText(copyText).then(() => { copy.textContent = 'Copied'; }, () => { field.select(); document.execCommand('copy'); copy.textContent = 'Copied'; });
      actions.append(copy);
    }
    if (gesture) { const open = document.createElement('button'); open.className = 'primary'; open.textContent = 'Open Key'; open.onclick = () => void openPanel(false); actions.append(open); }
    if (actions.childElementCount) card.append(actions);
    shadow.append(card);
    if (!copyText && !gesture) setTimeout(() => { if (noticeHost === host) { host.remove(); noticeHost = undefined; } }, 6000);
  }
  async function copy(text, reason) {
    try { await navigator.clipboard.writeText(text); const message = `${reason} The citation is on your clipboard: paste it with ⌘V (Ctrl+V).`; notice(message); return { notice: message, clipboard: true }; }
    catch { const message = `${reason} Copy the citation below.`; notice(message, { copyText: text }); return { notice: message, clipboard: false }; }
  }

  function domPrefix() {
    if (!target) return '';
    if ('selectionStart' in target && typeof target.value === 'string') return target.value.slice(0, target.selectionStart ?? 0).slice(-250);
    const selection = document.getSelection();
    if (!selection?.rangeCount || !target.contains(selection.anchorNode)) return '';
    const before = selection.getRangeAt(0).cloneRange(); before.selectNodeContents(target); before.setEnd(selection.anchorNode, selection.anchorOffset); return before.toString().slice(-250);
  }
  function context() {
    return { kind: saved?.kind ?? (saved?.unsupported ? 'unsupported' : saved?.plain ? 'text' : 'richtext'), query: trigger?.query ?? '', trigger: !!trigger,
      ...(trigger?.command ? { command: trigger.command } : {}), ...(saved?.overleaf ? { overleaf: saved.overleaf, bibliography } : {}), ...(saved?.reason ? { reason: saved.reason } : {}), ...(atSummary() ? { at: atSummary() } : {}) };
  }
  async function captureCursor() {
    if (inserting || composing || !eligible(target)) return saved;
    const request = ++captureRevision;
    let next;
    try { next = viaMain(target) ? await send({ action: 'editor', operation: 'save' }) : K.saveEditor(target); }
    catch (error) { if (saved && !saved.unsupported) return saved; next = { unsupported: true, reason: error.message }; }
    if (request !== captureRevision) { cancel(next); return saved; }
    cancel(saved); saved = next;
    // The citation the cursor is in: the page code found it (code and rich editors), or it is
    // read here from the field.
    if (!next.handle && !next.unsupported) next.at = citationIn(next);
    const prefix = next.handle ? next.prefix : next.unsupported ? domPrefix() : K.editorPrefix(next).slice(-250);
    trigger = K.citationTrigger(prefix);
    await send({ action: 'editorContext', context: context() }).catch(() => {});
    return saved;
  }
  function citationIn(field) {
    try {
      if ('start' in field) return K.citationAt(field.value, field.start, field.end);
      if (field.plain) return null;
      return K.richCitationAt(field.editor, field.range.startContainer);
    } catch { return null; }
  }
  /** What the panel is told of the citation at the cursor. */
  const atSummary = () => saved?.at ? (saved.handle ? saved.at : K.citationAtSummary(saved.at)) : undefined;
  /** The saved place widened to the citation at the cursor (a field read here). */
  function overCitation(field) {
    const at = field.at;
    if ('start' in field) return { ...field, start: at.from, end: at.to };
    const range = field.editor.ownerDocument.createRange(); range.setStartBefore(at.nodes[0]); range.setEndAfter(at.nodes.at(-1));
    return { ...field, range };
  }
  const atFormat = at => at.format === 'latex' ? { plainFormat: 'latex', ...(at.head ? { latexHead: at.head } : {}) } : at.format === 'pandoc' ? { plainFormat: 'pandoc' } : at.format === 'markdown' ? { plainFormat: 'markdown' } : {};
  async function remove() {
    if (!saved || saved.unsupported) await captureCursor();
    if (!saved?.at) throw Error('Click into the citation, then try again.');
    inserting = true; ++captureRevision;
    try {
      if (saved.handle) await send({ action: 'editor', operation: 'remove', args: { handle: saved.handle } });
      else K.insertInto(overCitation(saved), { text: '', html: null });
      saved = undefined; trigger = undefined; triggerActive = false;
      return {};
    } finally { inserting = false; setTimeout(() => void captureCursor(), 0); }
  }
  function openPanel(auto = false) {
    if (!eligible(target) && docs()) target = K.docsFocusTarget(document);
    if (!eligible(target)) { if (!auto) notice('Place the cursor in your editor, then choose Cite again.'); return Promise.resolve({ ok: false }); }
    // Sent first, synchronously inside the click or keystroke: the browser only opens a side
    // panel while that user gesture lasts. Cursor capture follows.
    const opening = send({ action: 'panel', view: 'cite' });
    const captured = captureCursor();
    return Promise.all([opening, captured]).then(([result]) => { if (result?.needsGesture) notice('Click Open Key to cite from your library.', { gesture: true }); return result; },
      error => { notice(error.message, { gesture: true }); return { ok: false, error: error.message }; });
  }
  // Insert a citation or a reference list at the saved cursor. Refusals copy instead.
  async function insert(args) {
    if (!saved || saved.unsupported) await captureCursor();
    if (!saved) throw Error('Place the cursor in your editor, then try Insert again.');
    const citation = args.citation, bib = args.mode === 'bibliography';
    inserting = true; ++captureRevision;
    const fallbackText = () => {
      if (bib) return [args.bibliography?.heading || 'References', ...(args.bibliography?.entries ?? []).map(e => e.text)].join('\n');
      return saved?.plain || ['cm6', 'cm5', 'monaco', 'ace'].includes(saved?.kind) ? K.citationText(citation, args.settings) : `${citation.text} ${K.citationHref(citation)}`;
    };
    try {
      if (saved.unsupported) throw Error(saved.reason || 'This editor does not accept inserted text.');
      const options = { ...args.settings, ...(trigger?.command ? { plainFormat: 'latex', citeCommand: trigger.command } : {}) };
      let outcome;
      const edit = !bib && args.edit === true && !!saved.at;
      if (saved.handle) outcome = await send({ action: 'editor', operation: 'insert', args: { handle: saved.handle, citation, settings: options, mode: args.mode, bibliography: args.bibliography, removePrefix: bib || edit ? 0 : trigger?.remove ?? 0, consumeBrace: !bib && !edit && !!trigger?.command, ...(edit ? { edit: true } : {}) } });
      else if (bib) { K.insertInto(saved, { text: fallbackText(), html: null }); outcome = { ok: true, verified: true }; }
      else if (edit) { K.insertCitation(overCitation(saved), citation, { ...options, ...atFormat(saved.at) }); outcome = { ok: true, verified: true }; }
      else { K.insertCitation(K.removeTrigger(saved, trigger?.remove ?? 0, !!trigger?.command), citation, options); outcome = { ok: true, verified: true }; }
      saved = undefined; trigger = undefined; triggerActive = false;
      if (outcome?.clipboardText) return { ok: true, service: 'overleaf', verified: false, ...await copy(outcome.clipboardText, `${outcome.notice}.`) };
      if (outcome?.notice) notice(outcome.notice);
      return { ok: true, service: outcome?.service ?? 'editor', kind: outcome?.kind, verified: outcome?.verified !== false, notice: outcome?.notice || (bib ? 'Reference list inserted' : 'Citation inserted') };
    } catch (error) {
      let text;
      try { text = fallbackText(); } catch { throw error; }
      saved = undefined;
      const result = await copy(text, error.message.replace(/\.?$/, '.'));
      return { ok: true, fallback: true, verified: false, ...result };
    } finally { inserting = false; setTimeout(() => void captureCursor(), 0); }
  }

  // The in-page button: 24px, inside the editor's bottom-right corner, hidden while typing.
  function placeButton() {
    if (!button || !buttonTarget?.isConnected) return removeButton();
    const box = (docs() ? document.querySelector('.kix-appview-editor') ?? buttonTarget : buttonTarget.closest?.('.cm-editor,.CodeMirror,.monaco-editor,.ace_editor,.ck-editor') ?? buttonTarget).getBoundingClientRect();
    const top = Math.max(box.top, 0), bottom = Math.min(box.bottom, innerHeight), right = Math.min(box.right, innerWidth);
    if (bottom - top < 8 || right < 32 || box.left > innerWidth) { button.style.visibility = 'hidden'; return; }
    button.style.visibility = 'visible';
    // Tall editors: inside the bottom-right corner. Single-line fields: just outside, centred.
    if (bottom - top >= 56) { button.style.top = `${Math.round(bottom - 32)}px`; button.style.left = `${Math.round(right - 24 - (docs() ? 24 : 8))}px`; }
    else { button.style.top = `${Math.round(top + (bottom - top) / 2 - 12)}px`; button.style.left = `${Math.round(Math.min(right + 6, innerWidth - 28))}px`; }
  }
  function removeButton() { button?.remove(); button = buttonControl = buttonTarget = undefined; }
  function showButton() {
    if (!settings.floatingButton || !eligible(target)) return removeButton();
    if (button && buttonTarget === target) { placeButton(); return reveal(); }
    removeButton();
    const { host, shadow } = surface('button'); button = host; buttonTarget = target;
    host.style.cssText = 'position:fixed;z-index:2147483646;width:24px;height:24px';
    const control = document.createElement('button'); control.className = 'trigger'; buttonControl = control;
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    control.title = `Cite with Key (${mac ? '⌘⇧K' : 'Alt+Shift+K'})`; control.setAttribute('aria-label', 'Cite with Key'); control.tabIndex = -1; control.append(icon());
    // Keep the editor's focus and selection: never let the press move them.
    control.addEventListener('pointerdown', e => e.preventDefault());
    control.addEventListener('mousedown', e => e.preventDefault());
    control.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); void openPanel(false); });
    shadow.append(control); placeButton(); requestAnimationFrame(reveal);
  }
  function reveal() { clearTimeout(hideTimer); if (buttonControl) buttonControl.dataset.shown = ''; }
  function conceal() { if (buttonControl) delete buttonControl.dataset.shown; clearTimeout(hideTimer); hideTimer = setTimeout(reveal, 1400); }

  const onFocus = event => {
    const t = event.target;
    if (eligible(t)) { target = t; showButton(); void captureCursor(); }
    else if (!t?.closest?.('[data-key-browser]')) { target = undefined; removeButton(); cancel(saved); saved = undefined; }
  };
  const onInput = event => {
    if (inserting || composing || event.isComposing || !eligible(event.target)) return;
    target = event.target; const found = K.citationTrigger(domPrefix());
    if (found && !triggerActive && !['historyUndo', 'historyRedo'].includes(event.inputType)) { triggerActive = true; void openPanel(true); }
    else { if (!found) triggerActive = false; clearTimeout(captureTimer); captureTimer = setTimeout(() => void captureCursor(), 60); }
  };
  const onSelection = () => { if (!inserting && !composing && eligible(target)) { clearTimeout(captureTimer); captureTimer = setTimeout(() => void captureCursor(), 60); } };
  const onPointer = event => { if (docsTarget(event.target)) { target = event.target; showButton(); onSelection(); } };
  const onKey = event => { if (button && !event.isComposing && event.key !== 'Shift' && event.key !== 'Meta' && event.key !== 'Control' && event.key !== 'Alt') conceal(); };
  const onMove = () => { if (button) reveal(); };
  const onContext = event => { if (eligible(event.target)) { target = event.target; void captureCursor(); } };
  const onCompositionStart = () => { composing = true; clearTimeout(captureTimer); };
  const onCompositionEnd = () => { composing = false; clearTimeout(captureTimer); captureTimer = setTimeout(() => void captureCursor(), 60); };
  const onViewport = () => { if (!button) return; clearTimeout(placeTimer); placeTimer = setTimeout(placeButton, 50); };

  const documentApi = K.createDocumentApi({
    location: () => location,
    capture: async () => { await captureCursor(); if (!saved) throw Error('Place the cursor in your editor first.'); return context(); },
    editor: (operation, args) => send({ action: 'editor', operation, args: args ?? {} }),
    insert,
    remove,
    copy,
    viaWorker: async url => (await send({ action: 'docsExport', url })).html,
    // Answers such as notConfigured or needsAuthorization arrive with ok: false; keep them whole.
    docsApi: args => api.runtime.sendMessage({ keyContent: true, action: 'docsApi', ...args }).then(r => r ?? { ok: false, error: 'Key did not answer' }, error => ({ ok: false, error: error.message })),
    event: message => void send({ action: 'documentEvent', ...message }).catch(() => {}),
    unconfirmed: op => notice(op === 'remove' ? 'Google Docs still shows the citation. Select it and delete it there.' : op === 'insertCitation' ? 'Google Docs has not shown the citation yet. If it is missing, insert it again from Key.' : 'Google Docs has not shown the reference list yet. If it is missing, insert it again from Key.'),
  });
  const onMessage = (message, sender, respond) => {
    if (sender.id !== api.runtime.id) return undefined;
    if (typeof message.keyPanel === 'string') { const { keyPanel: op, ...args } = message; void documentApi.handle(op, args).then(respond); return true; }
    if (message.keyCommand === 'insert') { void openPanel(); return undefined; }
    if (message.keyCommand === 'notice') notice(String(message.text).slice(0, 500));
    return undefined;
  };
  const events = [['focusin', onFocus], ['input', onInput], ['selectionchange', onSelection], ['pointerdown', onPointer], ['keydown', onKey], ['pointermove', onMove], ['contextmenu', onContext], ['compositionstart', onCompositionStart], ['compositionend', onCompositionEnd]];
  for (const [name, listener] of events) document.addEventListener(name, listener, { passive: true, capture: true });
  addEventListener('scroll', onViewport, { passive: true, capture: true }); addEventListener('resize', onViewport, { passive: true }); api.runtime.onMessage.addListener(onMessage);
  K.disposeContent = () => {
    ++captureRevision; clearTimeout(captureTimer); clearTimeout(hideTimer); clearTimeout(placeTimer);
    for (const [name, listener] of events) document.removeEventListener(name, listener, { capture: true });
    removeEventListener('scroll', onViewport, { capture: true }); removeEventListener('resize', onViewport); api.runtime.onMessage.removeListener?.(onMessage);
    cancel(saved); removeButton(); noticeHost?.remove(); globalThis.keyBrowserContentInstalled = false;
  };
  onFocus({ target: document.activeElement });
  void send({ action: 'state' }).then(state => { settings = K.settings(state.settings); bibliography = state.bibliography; if (target) showButton(); if (saved) void send({ action: 'editorContext', context: context() }).catch(() => {}); }).catch(() => {});
})();
