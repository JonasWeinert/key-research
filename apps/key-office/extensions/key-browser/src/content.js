(function () {
  globalThis.KeyBrowser?.disposeContent?.();
  for (const host of document.querySelectorAll("[data-key-browser]")) host.remove();
  if (globalThis.keyBrowserContentInstalled) return;
  globalThis.keyBrowserContentInstalled = true;
  const api = globalThis.browser ?? globalThis.chrome;
  const K = globalThis.KeyBrowser;
  let target, overlay, saved, trigger, button, inputTimer, removePickerListener, settings = K.settings();
  const advanced = e => e?.closest?.(".cm-editor, .CodeMirror, .monaco-editor, .ProseMirror");
  const docsTarget = e => K.docsDocument(location.href) && e?.closest?.(".kix-appview-editor, .kix-canvas-tile-content, .docs-texteventtarget-iframe, .docs-texteventtarget");
  const eligible = e => K.editorFor(e) || advanced(e) || docsTarget(e);
  const send = async message => { const result = await api.runtime.sendMessage({ keyContent: true, ...message }); if (result?.ok === false) throw Error(result.error); return result; };
  function close(restoreFocus = true) {
    clearTimeout(inputTimer); removePickerListener?.(); removePickerListener = undefined;
    overlay?.remove(); overlay = undefined;
    if (saved?.handle) void send({ action: "editor", operation: "cancel", args: { handle: saved.handle } }).catch(() => {});
    if (restoreFocus) target?.focus(); saved = undefined;
  }
  function notice(message, copyText) {
    overlay?.remove();
    overlay = document.createElement("div"); overlay.dataset.keyBrowser = "notice"; overlay.dataset.theme = settings.theme;
    overlay.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483647;max-width:360px";
    const root = overlay.attachShadow({ mode: "closed" });
    const sheet = document.createElement("link"); sheet.rel = "stylesheet"; sheet.href = api.runtime.getURL("shadow-tokens.css");
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = api.runtime.getURL("ui.css");
    const card = document.createElement("div"); card.style.cssText = "background:var(--kx-bg);color:var(--kx-text);border:1px solid var(--kx-line);border-radius:10px;padding:14px;font:13px/1.45 system-ui";
    const text = document.createElement("p"); text.textContent = message; text.role = "status";
    const dismiss = document.createElement("button"); dismiss.textContent = "Close"; dismiss.onclick = close;
    card.append(text);
    if (copyText) { const entry = document.createElement("textarea"); entry.value = copyText; entry.readOnly = true; entry.setAttribute("aria-label", "BibTeX to copy"); const copy = document.createElement("button"); copy.textContent = "Copy BibTeX"; copy.onclick = () => void navigator.clipboard.writeText(copyText).then(() => { text.textContent = "BibTeX copied"; }, () => { entry.focus(); entry.select(); text.textContent = "Press Copy to copy the selected BibTeX"; }); card.append(entry, copy); }
    card.append(dismiss); root.append(sheet, css, card); document.documentElement.append(overlay);
  }
  async function open(auto = false) {
    clearTimeout(inputTimer);
    if (overlay) return;
    if (K.docsDocument(location.href) && !eligible(target)) target = K.docsFocusTarget(document);
    if (!eligible(target)) { if (!auto) notice("Place the cursor in a supported editor first."); return; }
    try {
      if (advanced(target) || docsTarget(target)) saved = await send({ action: "editor", operation: "save" });
      else saved = K.saveEditor(target);
      const prefix = saved.handle ? saved.prefix : K.editorPrefix(saved).slice(-250);
      trigger = auto ? K.citationTrigger(prefix) : null;
      if (auto && !trigger) { saved = undefined; return; }
      const nonce = crypto.randomUUID();
      overlay = document.createElement("iframe"); overlay.dataset.keyBrowser = "picker"; overlay.title = "Cite from Key";
      const parameters = new URLSearchParams({ nonce, query: trigger?.query ?? "" });
      if (saved.kind === "google-docs") parameters.set("service", "google-docs");
      if (saved.overleaf) { const state = await send({ action: "state" }); parameters.set("service", "overleaf"); parameters.set("files", JSON.stringify(saved.overleaf.files)); if (state.bibliography) parameters.set("bibliography", state.bibliography); }
      overlay.src = api.runtime.getURL(`picker.html#${parameters}`);
      overlay.style.cssText = "position:fixed;width:440px;max-width:calc(100vw - 24px);height:360px;max-height:calc(100vh - 24px);border:1px solid transparent;border-radius:12px;z-index:2147483647;background:transparent";
      const rect = target.getBoundingClientRect();
      overlay.style.left = `${Math.max(12, Math.min(rect.left, innerWidth - 452))}px`;
      overlay.style.top = `${Math.max(12, Math.min(rect.bottom + 8, innerHeight - 372))}px`;
      const frame = overlay;
      const receive = async event => {
        if (event.source !== frame.contentWindow || event.origin !== api.runtime.getURL("").replace(/\/$/, "") || !event.data?.keyPicker || event.data.nonce !== nonce) return;
        removeEventListener("message", receive);
        if (event.data.cancelled) return close();
        try {
          const s = { ...event.data.settings, ...(trigger?.command ? { plainFormat: "latex", citeCommand: trigger.command } : {}) };
          let outcome;
          if (saved.handle) outcome = await send({ action: "editor", operation: "insert", args: { handle: saved.handle, citation: event.data.citation, settings: s, removePrefix: trigger?.remove ?? 0, consumeBrace: !!trigger?.command } });
          else K.insertCitation(K.removeTrigger(saved, trigger?.remove ?? 0, !!trigger?.command), event.data.citation, s);
          saved = undefined; close(outcome?.service !== "google-docs");
          if (outcome?.clipboardText) {
            try { await navigator.clipboard.writeText(outcome.clipboardText); notice(`${outcome.notice}. BibTeX copied to the clipboard.`); }
            catch { notice(`${outcome.notice}. Copy the BibTeX below.`, outcome.clipboardText); }
          } else if (outcome?.notice) notice(outcome.notice);
        } catch (error) { notice(error.message); }
      };
      removePickerListener = () => removeEventListener("message", receive);
      addEventListener("message", receive);
      frame.addEventListener("load", () => frame.focus(), { once: true });
      document.documentElement.append(frame);
    } catch (error) { notice(error.message); }
  }
  function showButton() {
    button?.remove(); button = undefined;
    if (!settings.floatingButton || !eligible(target)) return;
    button = document.createElement("span"); button.dataset.keyBrowser = "button"; button.dataset.theme = settings.theme;
    const r = target.getBoundingClientRect();
    button.style.cssText = `position:fixed;top:${Math.max(8, Math.min(r.top, innerHeight - 36))}px;left:${Math.max(8, Math.min(r.right + 6, innerWidth - 36))}px;width:28px;height:28px;z-index:2147483646`;
    const shadow = button.attachShadow({ mode: "closed" });
    const tokens = document.createElement("link"); tokens.rel = "stylesheet"; tokens.href = api.runtime.getURL("shadow-tokens.css");
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = api.runtime.getURL("ui.css");
    const control = document.createElement("button"); control.textContent = "K"; control.title = "Insert citation from Key"; control.setAttribute("aria-label", control.title);
    control.style.cssText = "width:28px;height:28px;padding:0;font:600 13px var(--kx-font)";
    control.onmousedown = event => event.preventDefault(); control.onclick = () => void open();
    shadow.append(tokens, css, control);
    document.documentElement.append(button);
  }
  const onFocus = event => { if (eligible(event.target)) { target = event.target; showButton(); } else if (!event.target.closest?.("[data-key-browser]")) { button?.remove(); } };
  const onInput = event => {
    clearTimeout(inputTimer);
    if (!overlay && eligible(event.target)) {
      target = event.target;
      const expected = target;
      inputTimer = setTimeout(() => { if (target === expected) void open(true); }, 120);
    }
  };
  const onPointer = event => { if (docsTarget(event.target)) { target = event.target; showButton(); } };
  const onContext = event => { if (eligible(event.target)) target = event.target; };
  const onScroll = () => button?.remove();
  const onMessage = (message, sender) => { if (sender.id !== api.runtime.id) return; if (message.keyCommand === "insert") void open(); if (message.keyCommand === "notice") notice(String(message.text).slice(0, 500)); };
  document.addEventListener("pointerdown", onPointer);
  document.addEventListener("focusin", onFocus);
  document.addEventListener("input", onInput);
  document.addEventListener("contextmenu", onContext);
  addEventListener("scroll", onScroll, true); addEventListener("resize", onScroll);
  api.runtime.onMessage.addListener(onMessage);
  K.disposeContent = () => {
    document.removeEventListener("pointerdown", onPointer); document.removeEventListener("focusin", onFocus); document.removeEventListener("input", onInput); document.removeEventListener("contextmenu", onContext);
    removeEventListener("scroll", onScroll, true); removeEventListener("resize", onScroll);
    api.runtime.onMessage.removeListener?.(onMessage);
    close(false); button?.remove();
    globalThis.keyBrowserContentInstalled = false;
  };
  onFocus({ target: document.activeElement });
  void send({ action: "state" }).then(state => { settings = K.settings(state.settings); showButton(); }).catch(() => {});
})();
