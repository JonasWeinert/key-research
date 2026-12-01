/* MAIN world. Google Docs draws on a canvas and owns its caret; the only input it reads is the
 * hidden contenteditable inside `iframe.docs-texteventtarget-iframe`. A synthetic `paste`
 * carrying text/html and text/plain there inserts at Docs' own cursor and replaces Docs' own
 * selection (the technique Harper's Apache-2.0 Docs bridge relies on; no code copied).
 * A dispatched event is not proof that Docs changed the document: the content script
 * confirms through the document's HTML export (google-docs-read.js).
 */
(function (root) {
  const K = root.KeyBrowser ??= {};
  K.docsFocusTarget = doc => doc.querySelector('.kix-appview-editor, .kix-canvas-tile-content, .docs-texteventtarget-iframe, .docs-texteventtarget');
  function sink(doc) {
    if (!K.docsDocument(doc.location?.href)) throw Error('This is not a Google Docs document');
    const frame = doc.querySelector('iframe.docs-texteventtarget-iframe');
    try {
      const inner = frame?.contentDocument, target = inner?.querySelector('[contenteditable="true"]') ?? inner?.querySelector('textarea, input[type="text"]');
      if (target) return target;
    } catch { /* Docs has not made the same-origin input available. */ }
    // Older Docs builds kept the text event target in the page itself.
    const direct = doc.querySelector('.docs-texteventtarget[contenteditable="true"], textarea.docs-texteventtarget');
    if (direct) return direct;
    throw Error('Google Docs input is not ready. Click in the document and try again.');
  }
  K.docsSave = function (doc) { return { target: sink(doc) }; };
  const ALLOWED = ['DIV', 'P', 'SPAN', 'I', 'EM', 'B', 'STRONG', 'SUP', 'SUB', 'BR', 'A', 'H1', 'H2', 'H3'];
  function clean(html, doc) {
    const template = doc.createElement('template'); template.innerHTML = html;
    template.content.querySelectorAll('script, style, iframe, object, embed, img, svg, math, form, input').forEach(node => node.remove());
    for (const element of [...template.content.querySelectorAll('*')]) {
      if (!ALLOWED.includes(element.tagName)) { element.replaceWith(...element.childNodes); continue; }
      const href = element.tagName === 'A' ? element.getAttribute('href') : null;
      for (const attr of [...element.attributes]) element.removeAttribute(attr.name);
      if (href) { try { const url = new URL(href); if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) element.href = url.href; } catch { /* Retain link text only. */ } }
    }
    return template.innerHTML;
  }
  K.cleanReferenceHtml = clean;
  // A reference list: its heading marks it as Key's in the document, its entries link back.
  // Docs joins the first pasted paragraph to the one at the cursor: lead with an empty one so
  // the heading stays a heading of its own.
  K.docsBibliographyPayload = (args, doc) => { const p = K.adapterInternals.payload({ ...args, mode: 'bibliography' }, true, doc); return { ...p, text: `\n${p.text}`, html: `<p></p>${p.html}` }; };
  K.docsPaste = function (saved, args, doc) {
    const target = saved.target;
    if (!target.isConnected || sink(doc) !== target) throw Error('Google Docs replaced its input while choosing the citation. Choose again.');
    let payload;
    if (args.mode === 'block') payload = K.adapterInternals.payload(args, true, target.ownerDocument);
    else if (args.mode === 'bibliography' || args.settings?.docsMode === 'bibliography') payload = K.docsBibliographyPayload(args, target.ownerDocument);
    else {
      if (typeof args.citation?.text !== 'string' || !args.citation.text.trim()) throw Error('Key returned an empty citation');
      const link = target.ownerDocument.createElement('a'); link.href = K.citationHref(args.citation); link.textContent = args.citation.text;
      payload = { text: args.citation.text, html: link.outerHTML };
    }
    if (payload.text.length > 1024 * 1024 || payload.html.length > 2 * 1024 * 1024) throw Error('The reference list is too large to paste');
    const win = target.ownerDocument.defaultView;
    if (typeof win.DataTransfer !== 'function' || typeof win.ClipboardEvent !== 'function') throw Error('This browser does not support rich Docs paste');
    const data = new win.DataTransfer(); data.setData('text/html', payload.html); data.setData('text/plain', payload.text);
    target.focus();
    const event = new win.ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    // Docs prevents the default of a paste it handles. Confirmation comes from the export.
    return { ok: true, service: 'google-docs', acknowledged: event.defaultPrevented, verified: false };
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
