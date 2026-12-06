/* MAIN world. Google Docs draws on a canvas and owns its caret; the only input it reads is the
 * hidden contenteditable inside `iframe.docs-texteventtarget-iframe`. A synthetic `paste`
 * carrying text/html and text/plain there inserts at Docs' own cursor and replaces Docs' own
 * selection (the technique Harper's Apache-2.0 Docs bridge relies on; no code copied).
 * A dispatched event is not proof that Docs changed the document: the content script
 * confirms through the document's HTML export (google-docs-read.js). A selected citation is
 * read the same way, with a synthetic `copy` (Docs fills Key's DataTransfer, not the
 * clipboard), and removed with a synthetic `cut`.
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
      payload = { text: args.citation.text, html: K.citationHtml(args.citation, target.ownerDocument) };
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
  // The selection, as Docs copies it: a synthetic `copy` on the same input carries a
  // DataTransfer of Key's own, which Docs fills (the system clipboard is not touched).
  K.docsSelection = function (saved) {
    const target = saved.target, win = target.ownerDocument.defaultView;
    if (typeof win.DataTransfer !== 'function' || typeof win.ClipboardEvent !== 'function') return { html: '', text: '' };
    const data = new win.DataTransfer();
    target.dispatchEvent(new win.ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
    const html = data.getData('text/html'), text = data.getData('text/plain');
    // Older Docs builds put the selection into the input itself for the browser to copy.
    return html || text ? { html, text } : { html: target.innerHTML ?? '', text: target.innerText ?? target.textContent ?? '' };
  };
  const unwrap = href => { try { const u = new URL(href); return /(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname === '/url' && u.searchParams.get('q') ? new URL(u.searchParams.get('q')).href : u.href; } catch { return ''; } };
  /** The Key citation in a Docs selection: its links' works, in order, and the selected text. */
  K.docsCitationIn = function (selection, doc) {
    const template = doc.createElement('template'); template.innerHTML = String(selection?.html ?? '').slice(0, 2 * 1024 * 1024);
    const seen = new Set(), items = [];
    for (const a of template.content.querySelectorAll('a[href]')) for (const item of K.citationLinkItems(unwrap(a.getAttribute('href'))) ?? []) if (item.id && !seen.has(item.id) && seen.add(item.id)) items.push(item);
    const text = String(selection?.text || template.content.textContent || '').replace(/\u00a0/g, ' ').trim();
    return items.length ? { format: 'link', text, items } : null;
  };
  // Removing the selected citation: a synthetic `cut`, which Docs applies to its selection.
  K.docsCut = function (saved, doc) {
    const target = saved.target;
    if (!target.isConnected || sink(doc) !== target) throw Error('Google Docs replaced its input. Select the citation again.');
    const win = target.ownerDocument.defaultView;
    target.focus();
    const event = new win.ClipboardEvent('cut', { clipboardData: new win.DataTransfer(), bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    return { ok: true, removed: true, service: 'google-docs', acknowledged: event.defaultPrevented, verified: false };
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
