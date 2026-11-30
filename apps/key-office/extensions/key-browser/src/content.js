(function () {
  globalThis.KeyBrowser?.disposeContent?.();
  if (globalThis.keyBrowserContentInstalled) return;
  globalThis.keyBrowserContentInstalled = true;
  const api = globalThis.browser ?? globalThis.chrome, K = globalThis.KeyBrowser;
  let target, saved, trigger, button, noticeHost, settings = K.settings(), bibliography, captureRevision = 0, captureTimer, composing = false, inserting = false, triggerActive = false;
  const advanced = e => e?.closest?.('.cm-editor,.CodeMirror,.monaco-editor,.ProseMirror,.ace_editor,.ql-editor,.ck-editor__editable,[data-lexical-editor],[data-slate-editor],.public-DraftEditor-content,.notion-page-content,.WACViewPanel_EditingElement');
  const docsTarget = e => K.docsDocument(location.href) && e?.closest?.('.kix-appview-editor,.kix-canvas-tile-content,.docs-texteventtarget-iframe,.docs-texteventtarget');
  const eligible = e => K.editorFor(e) || docsTarget(e) || (advanced(e) && e?.closest?.('textarea,input,[contenteditable="true"],[contenteditable="plaintext-only"]'));
  const send = async message => { const result = await api.runtime.sendMessage({ keyContent: true, ...message }); if (result?.ok === false) throw Error(result.error); return result; };
  const cancel = record => { if (record?.handle) void send({ action: 'editor', operation: 'cancel', args: { handle: record.handle } }).catch(() => {}); };
  function surface(kind) {
    const host = document.createElement('div'); host.dataset.keyBrowser = kind; host.dataset.theme = settings.theme;
    const shadow = host.attachShadow({ mode: 'closed' });
    for (const file of ['shadow-tokens.css','ui.css']) { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = api.runtime.getURL(file); shadow.append(link); }
    document.documentElement.append(host); return { host, shadow };
  }
  function notice(text, copyText, needsGesture = false) {
    noticeHost?.remove(); const { host, shadow } = surface('notice'); noticeHost = host;
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:320px';
    const card = document.createElement('div'); card.style.cssText = 'padding:12px;border:1px solid var(--kx-line-strong);border-radius:9px;background:var(--kx-bg-raised);color:var(--kx-text);font:12px/1.5 var(--kx-font);box-shadow:var(--kx-shadow-pop)';
    const message = document.createElement('p'); message.textContent = text; message.role = 'status'; card.append(message);
    if (copyText) { const field = document.createElement('textarea'); field.value = copyText; field.readOnly = true; field.setAttribute('aria-label','Citation to copy'); card.append(field); }
    if (needsGesture) { const open = document.createElement('button'); open.textContent = 'Open Key panel'; open.onclick = () => void openPanel(false); card.append(open); }
    const close = document.createElement('button'); close.textContent = 'Close'; close.onclick = () => { noticeHost?.remove(); noticeHost = undefined; }; card.append(close); shadow.append(card);
  }
  function domPrefix() {
    if (!target) return '';
    if ('selectionStart' in target) return target.value.slice(0,target.selectionStart).slice(-250);
    const selection = document.getSelection();
    if (!selection?.rangeCount || !target.contains(selection.anchorNode)) return '';
    const before = selection.getRangeAt(0).cloneRange(); before.selectNodeContents(target); before.setEnd(selection.anchorNode,selection.anchorOffset); return before.toString().slice(-250);
  }
  function context() {
    return { kind: saved?.kind ?? (saved?.unsupported ? 'unsupported' : saved?.plain ? 'text' : 'richtext'), query: trigger?.query ?? '', trigger: !!trigger,
      ...(trigger?.command ? { command: trigger.command } : {}), ...(saved?.overleaf ? { overleaf: saved.overleaf, bibliography } : {}), ...(saved?.reason ? { reason: saved.reason } : {}) };
  }
  async function captureCursor() {
    if (inserting || composing || !eligible(target)) return;
    const request = ++captureRevision;
    let next;
    try { next = advanced(target) || docsTarget(target) ? await send({ action:'editor', operation:'save' }) : K.saveEditor(target); }
    catch (error) { if (saved && !saved.unsupported) return saved; next = { unsupported:true,reason:error.message }; }
    if (request !== captureRevision) { cancel(next); return saved; }
    cancel(saved); saved = next;
    const prefix = next.handle ? next.prefix : next.unsupported ? domPrefix() : K.editorPrefix(next).slice(-250);
    trigger = K.citationTrigger(prefix);
    await send({ action:'editorContext', context:context() }).catch(() => {});
    return saved;
  }
  function openPanel(auto = false) {
    if (!eligible(target) && K.docsDocument(location.href)) target = K.docsFocusTarget(document);
    if (!eligible(target)) { if (!auto) notice('Place the cursor in your editor, then click Key again.'); return Promise.resolve({ ok:false }); }
    if (auto && !K.citationTrigger(domPrefix()) && !trigger) return Promise.resolve({ ok:false });
    // This message is deliberately sent before cursor capture or any awaited work.
    const opening = send({ action:'panel', view:'cite' });
    const captured = captureCursor();
    return Promise.all([opening,captured]).then(([result]) => { if (result?.needsGesture) notice('Click to open Key’s citation panel.',undefined,true); return result; }, error => { notice(error.message,undefined,true); return { ok:false,error:error.message }; });
  }
  async function insert(message) {
    if (!saved) await captureCursor();
    const citation = message.citation;
    if (!saved) throw Error('Place the cursor in your editor, then try Insert again.');
    inserting = true; ++captureRevision;
    try {
      if (saved.unsupported) throw Error(saved.reason || 'This editor does not expose a supported insertion API');
      const options = { ...message.settings, ...(trigger?.command ? { plainFormat:'latex',citeCommand:trigger.command } : {}) };
      let outcome;
      if (saved.handle) outcome = await send({ action:'editor',operation:'insert',args:{handle:saved.handle,citation,settings:options,removePrefix:trigger?.remove??0,consumeBrace:!!trigger?.command} });
      else K.insertCitation(K.removeTrigger(saved,trigger?.remove??0,!!trigger?.command),citation,options);
      saved = undefined; trigger = undefined; triggerActive = false;
      if (outcome?.clipboardText) {
        try { await navigator.clipboard.writeText(outcome.clipboardText); notice(`${outcome.notice}. BibTeX copied.`); }
        catch { notice(`${outcome.notice}. Copy the BibTeX below.`,outcome.clipboardText); }
      } else if (outcome?.notice) notice(outcome.notice);
      return { ok:true,notice:outcome?.service==='google-docs' ? 'Paste sent to Google Docs. Check that the citation appears in the document.' : outcome?.notice || 'Citation inserted' };
    } catch (error) {
      let text;
      try { text = saved?.plain ? K.citationText(citation,message.settings) : `${citation.text} ${K.citationHref(citation)}`; }
      catch { throw error; }
      try { await navigator.clipboard.writeText(text); const message=`${error.message} Citation copied; use your editor’s Paste command.`; notice(message); return {ok:true,fallback:true,notice:message}; }
      catch { const message=`${error.message} Use Copy in the Key panel, or copy the citation below.`; notice(message,text); return {ok:true,fallback:true,notice:message}; }
    } finally { inserting = false; }
  }
  function showButton() {
    button?.remove(); button = undefined;
    if (!settings.floatingButton || !eligible(target)) return;
    const {host,shadow}=surface('button'); button=host; const rect=target.getBoundingClientRect();
    host.style.cssText=`position:fixed;top:${Math.max(8,Math.min(rect.top,innerHeight-36))}px;left:${Math.max(8,Math.min(rect.right+6,innerWidth-36))}px;z-index:2147483646;width:28px;height:28px`;
    const control=document.createElement('button');control.textContent='K';control.title='Cite from Key';control.setAttribute('aria-label',control.title);control.style.cssText='width:28px;height:28px;padding:0;font:600 13px var(--kx-font);border-radius:8px;box-shadow:var(--kx-shadow-sm)';
    control.onmousedown=e=>e.preventDefault();control.onclick=()=>void openPanel();shadow.append(control);
  }
  const onFocus = event => {
    if (eligible(event.target)) { target=event.target; showButton(); void captureCursor(); }
    else if (!event.target.closest?.('[data-key-browser]')) { target=undefined; button?.remove(); cancel(saved); saved=undefined; }
  };
  const onInput = event => {
    if (inserting || composing || event.isComposing || !eligible(event.target)) return;
    target=event.target; const found=K.citationTrigger(domPrefix());
    if (found && !triggerActive && !['historyUndo','historyRedo'].includes(event.inputType)) { triggerActive=true; void openPanel(true); }
    else { if (!found) triggerActive=false; void captureCursor(); }
  };
  const onSelection = () => { if (!inserting && !composing && eligible(target)) { clearTimeout(captureTimer); captureTimer=setTimeout(()=>void captureCursor(),25); } };
  const onPointer = event => { if (docsTarget(event.target)) { target=event.target; showButton(); onSelection(); } };
  const onContext = event => { if (eligible(event.target)) { target=event.target; void captureCursor(); } };
  const onCompositionStart = () => { composing=true; clearTimeout(captureTimer); };
  const onCompositionEnd = () => { composing=false; void captureCursor(); };
  const hideButton = () => { button?.remove(); button=undefined; };
  const onMessage = (message,sender,respond) => {
    if (sender.id!==api.runtime.id) return undefined;
    if (message.keyPanelInsert===true) { void insert(message).then(respond,error=>respond({ok:false,error:error.message}));return true; }
    if (message.keyPanelCapture===true) { void captureCursor().then(()=>respond(saved?{ok:true,context:context()}:{ok:false,error:'Place the cursor in your editor first.'}),error=>respond({ok:false,error:error.message}));return true; }
    if (message.keyCommand==='insert') { void openPanel(); return undefined; }
    if (message.keyCommand==='notice') notice(String(message.text).slice(0,500));
    return undefined;
  };
  const events = [['focusin',onFocus],['input',onInput],['selectionchange',onSelection],['pointerdown',onPointer],['contextmenu',onContext],['compositionstart',onCompositionStart],['compositionend',onCompositionEnd]];
  for (const [name,listener] of events) document.addEventListener(name,listener);
  addEventListener('scroll',hideButton,true);addEventListener('resize',hideButton);api.runtime.onMessage.addListener(onMessage);
  K.disposeContent=()=>{++captureRevision;clearTimeout(captureTimer);for(const[name,listener]of events)document.removeEventListener(name,listener);removeEventListener('scroll',hideButton,true);removeEventListener('resize',hideButton);api.runtime.onMessage.removeListener?.(onMessage);cancel(saved);button?.remove();noticeHost?.remove();globalThis.keyBrowserContentInstalled=false;};
  onFocus({target:document.activeElement});
  void send({action:'state'}).then(state=>{settings=K.settings(state.settings);bibliography=state.bibliography;showButton();if(saved)void send({action:'editorContext',context:context()}).catch(()=>{});}).catch(()=>{});
})();
