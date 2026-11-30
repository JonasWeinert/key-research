/* Docs owns document/caret state. Deliver rich/plain clipboard data through its input. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  K.docsFocusTarget = doc => doc.querySelector('.kix-appview-editor, .kix-canvas-tile-content, .docs-texteventtarget-iframe, .docs-texteventtarget');
  function sink(doc) {
    if (!K.docsDocument(doc.location?.href)) throw Error('This is not a Google Docs document');
    const direct = doc.querySelector('.docs-texteventtarget[contenteditable="true"], textarea.docs-texteventtarget');
    if (direct) return direct;
    const frame = doc.querySelector('iframe.docs-texteventtarget-iframe');
    try {
      const inner = frame?.contentDocument, target = inner?.querySelector('[contenteditable="true"], textarea, input[type="text"]');
      if (target) return target;
    } catch { /* Docs has not made the same-origin input available. */ }
    throw Error('Google Docs input is not ready. Click in the document and try again.');
  }
  K.docsSave = function (doc) {
    const target = sink(doc), selection = target.ownerDocument.getSelection();
    const range = selection?.rangeCount && target.contains(selection.anchorNode) && target.contains(selection.focusNode) ? selection.getRangeAt(0).cloneRange() : undefined;
    return { target, range, ...(typeof target.selectionStart === 'number' ? { start: target.selectionStart, end: target.selectionEnd } : {}) };
  };
  function bibliography(citation, doc) {
    const bibliography = citation.bibliography;
    if (!bibliography || !Array.isArray(bibliography.entries) || !bibliography.entries.length) throw Error('This citation style returned no reference list');
    const text = typeof bibliography.text === 'string' ? bibliography.text : bibliography.entries.map(entry => String(entry.text ?? '')).join('\n');
    const template = doc.createElement('template');
    if (typeof bibliography.html === 'string') template.innerHTML = bibliography.html;
    else for (const entry of bibliography.entries) { const line = doc.createElement('p'); line.textContent = String(entry.text ?? ''); template.content.append(line); }
    template.content.querySelectorAll('script, style, iframe, object, embed, img, svg, math, form, input').forEach(node => node.remove());
    for (const element of template.content.querySelectorAll('*')) {
      if (!['DIV', 'P', 'SPAN', 'I', 'EM', 'B', 'STRONG', 'SUP', 'SUB', 'BR', 'A'].includes(element.tagName)) { element.replaceWith(...element.childNodes); continue; }
      const href = element.tagName === 'A' ? element.getAttribute('href') : null;
      for (const attr of [...element.attributes]) element.removeAttribute(attr.name);
      if (href) { try { const url = new URL(href); if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) element.href = url.href; } catch { /* Retain link text only. */ } }
    }
    return { text, html: template.innerHTML };
  }
  K.docsPaste = function (saved, args, doc) {
    const target = saved.target;
    if (!target.isConnected || sink(doc) !== target) throw Error('Google Docs replaced its input while choosing the citation. Choose again.');
    let payload;
    if (args.settings?.docsMode === 'bibliography') payload = bibliography(args.citation, target.ownerDocument);
    else {
      if (typeof args.citation.text !== 'string' || !args.citation.text.trim()) throw Error('Key returned an empty citation');
      const link = target.ownerDocument.createElement('a'); link.href = K.citationHref(args.citation); link.textContent = args.citation.text;
      payload = { text: args.citation.text, html: link.outerHTML };
    }
    if (payload.text.length > 1024 * 1024 || payload.html.length > 2 * 1024 * 1024) throw Error('The reference list is too large to paste');
    const win = target.ownerDocument.defaultView;
    if (typeof win.DataTransfer !== 'function' || typeof win.ClipboardEvent !== 'function') throw Error('This browser does not support rich Docs paste');
    const data = new win.DataTransfer(); data.setData('text/html', payload.html); data.setData('text/plain', payload.text);
    target.focus();
    if (saved.range?.startContainer.isConnected) { const selection = target.ownerDocument.getSelection(); selection.removeAllRanges(); selection.addRange(saved.range); }
    if (saved.start !== undefined) target.setSelectionRange(saved.start, saved.end);
    const event = new win.ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    if (!event.defaultPrevented) throw Error('Google Docs did not acknowledge the paste. Try its own Paste command.');
    return { ok: true, service: 'google-docs' };
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
