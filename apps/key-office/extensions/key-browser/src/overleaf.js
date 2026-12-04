/* Overleaf page plumbing only. BibTeX matching/upsert stays in Rust. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  // A file's name is its tree item's aria-label (the item's text also holds Material Symbols
  // ligatures such as "description" or "book_5" and, on the selected file, its menu's "more_vert
  // Menu"); a file in a folder is named by its path, from the folders' own labels.
  const TREE_ITEM = 'li[role="treeitem"]';
  const label = item => (item?.getAttribute('aria-label') ?? '').trim();
  const nameOf = node => {
    if (!node) return '';
    const item = node.closest?.(TREE_ITEM);
    if (item && label(item)) {
      const parts = [];
      for (let at = item; at; at = at.parentElement?.closest(TREE_ITEM)) if (label(at)) parts.unshift(label(at));
      return parts.join('/');
    }
    return String(node.querySelector?.('.item-name')?.textContent ?? node.dataset?.fileName ?? node.dataset?.path ?? '').trim();
  };
  const files = doc => {
    // Older Overleaf marked files with data-file-name instead.
    const items = [...doc.querySelectorAll(`${TREE_ITEM}[aria-label]`)], nodes = items.length ? items : [...doc.querySelectorAll('[data-file-name]')], seen = new Set();
    return nodes.filter(node => { const name = nameOf(node); if (!/\.(?:bib|tex|ltx)$/i.test(name) || seen.has(name)) return false; seen.add(name); return true; });
  };
  const selected = doc => files(doc).find(node => node.matches('[aria-selected="true"], li.selected, [data-selected="true"]'));
  function viewOf(doc, preferred) {
    const nodes = preferred?.isConnected ? [preferred] : [...doc.querySelectorAll('.cm-editor')].filter(node => !node.closest('[hidden], [aria-hidden="true"]'));
    let views = nodes.map(node => { const content = node.querySelector('.cm-content'); return K.cm6View(content); }).filter(view => view?.state?.doc && typeof view.dispatch === 'function');
    // Overleaf's main source editor; small CM6 views elsewhere (search, dialogs) are not documents.
    if (views.length > 1) views = views.filter(view => view.dom.matches('.cm-focused') || view.dom.closest('#panel-source-editor, .source-editor, [class*="source-editor"]'));
    if (views.length > 1) views = views.filter(view => view.dom.matches('.cm-focused'));
    if (views.length !== 1) throw Error('The Overleaf editor is not ready. Click into your .tex file, then try again');
    return views[0];
  }
  const writable = view => !view.state.readOnly && view.contentDOM?.getAttribute('contenteditable') !== 'false';
  /** A value from Overleaf's own (unstable) store: `editor.open_doc_id`, `editor.open_doc_name`. */
  const storeValue = (doc, key) => {
    try {
      const store = (doc.defaultView ?? root).overleaf?.unstable?.store;
      const item = store?.items?.get?.(key) ?? (typeof store?.get === 'function' ? store.get(key) : undefined);
      return item && typeof item === 'object' && 'value' in item ? item.value : item;
    } catch { return undefined; }
  };
  const fileIdOf = node => node?.querySelector?.('[data-file-id]')?.getAttribute('data-file-id') ?? node?.getAttribute?.('data-file-id') ?? undefined;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  /** Whether Overleaf's store, when it has one, says this file is the open document. */
  const storeOpen = (doc, id) => { const open = storeValue(doc, 'editor.open_doc_id'); return open === undefined || !id || open === id; };
  // Overleaf keeps one EditorView for every file and swaps the document into it some time after
  // the tree (and its store) already show the new file. A file is open only once the view holds a
  // new document (a fresh Text, even for identical text), the store agrees, and it has settled.
  async function open(doc, name, preferred) {
    const node = files(doc).find(node => nameOf(node) === name);
    if (!node) throw Error(`Cannot open ${name}: the file is missing`);
    const id = fileIdOf(node);
    if (nameOf(selected(doc)) === name && storeOpen(doc, id)) return viewOf(doc, preferred);
    const previous = viewOf(doc, preferred).state.doc;
    // The file's name, never a button (the selected file's only button is its menu).
    (node.querySelector(':scope > .entity .entity-name, .entity-name') ?? node.querySelector('.item-name') ?? node.querySelector('button, .name') ?? node).click();
    const deadline = Date.now() + 5000;
    let seen, since = 0;
    do {
      await sleep(30);
      let view;
      try { view = viewOf(doc, preferred); } catch { continue; /* Wait for Overleaf to attach its view. */ }
      const now = view.state.doc;
      if (nameOf(selected(doc)) !== name || !storeOpen(doc, id) || now === previous) { seen = undefined; continue; }
      if (now !== seen) { seen = now; since = Date.now(); continue; }
      if (Date.now() - since >= 100) return view;
    } while (Date.now() < deadline);
    throw Error(`Overleaf did not open ${name}`);
  }
  /** The file id of a file in the tree, for checking the store before a write. */
  const idOf = (doc, name) => fileIdOf(files(doc).find(node => nameOf(node) === name));
  K.overleafView = doc => viewOf(doc);
  K.overleafTree = { files, nameOf, selected };
  // Every cite command in the open TeX file, in document order, with exact source positions.
  const CITE = /\\((?:[Cc]ite[a-z]*|[a-z]*cite[a-z]*|nocite))\*?(?:\[[^\]\n]*\]){0,2}\{([^}\n]*)\}/g;
  K.latexCitations = function (text) {
    const out = [];
    for (const m of String(text).matchAll(CITE)) {
      const keys = m[2].split(',').map(k => k.trim()).filter(Boolean);
      if (keys.length && keys.every(k => /^[^\s{}%#\\]+$/.test(k))) out.push({ index: out.length, from: m.index, to: m.index + m[0].length, command: m[1], keys, text: m[0] });
      if (out.length >= 5000) break;
    }
    return out;
  };
  // Keys seen in each .bib the last time Key had it open; Overleaf only holds the open file.
  const bibKeys = new Map();
  const rememberBib = (doc, name, text) => bibKeys.set(`${K.overleafProject(doc.location?.href)}|${name}`, [...String(text).matchAll(/@\w+\s*[{(]\s*([^,\s{}()]+)\s*,/g)].map(m => m[1]).slice(0, 20000));
  K.overleafScan = function (doc, args = {}) {
    const info = K.overleafInfo(doc, true), view = viewOf(doc), value = view.state.doc.toString();
    if (/\.bib$/i.test(info.original)) rememberBib(doc, info.original, value);
    const bib = args.bibliography ?? info.files[0], keys = bibKeys.get(`${K.overleafProject(doc.location?.href)}|${bib}`);
    const citations = /\.bib$/i.test(info.original) ? [] : K.latexCitations(value).map(c => ({ id: K.citationId(c.index, c), text: c.text, items: c.keys.map(key => ({ key })) }));
    return { service: 'overleaf', title: info.original, file: info.original, bibFiles: info.files, citations, bibliography: { present: !!keys, entries: keys ?? [], ...(keys ? { file: bib } : {}) } };
  };
  K.overleafReveal = function (doc, args) {
    const view = viewOf(doc), found = K.latexCitations(view.state.doc.toString()).find(c => K.citationId(c.index, c) === args.citationId);
    if (!found) throw Error('That citation is no longer where it was. Refresh citations.');
    view.dispatch({ selection: { anchor: found.from, head: found.to }, scrollIntoView: true }); view.focus();
    return {};
  };
  K.overleafInfo = function (doc, anyFile = false) {
    const original = nameOf(selected(doc));
    if (!original || !(anyFile ? /\.(?:tex|ltx|bib)$/i : /\.(?:tex|ltx)$/i).test(original)) throw Error('Open a TeX file in Overleaf before inserting a citation');
    return { original, files: [...new Set(files(doc).map(nameOf).filter(name => /\.bib$/i.test(name)))].slice(0, 100) };
  };
  async function restore(record, doc) {
    const service = record.overleaf, view = await open(doc, service.original, record.dom);
    if (view.state.doc.toString() !== service.sourceValue) throw Error('The source changed during the bibliography update; its text was preserved');
    view.dispatch({ selection: service.selection }); view.focus();
    view.scrollDOM.scrollTop = service.scrollTop; view.scrollDOM.scrollLeft = service.scrollLeft;
  }
  async function fallback(record, doc, reason) {
    let message = reason;
    try { await restore(record, doc); } catch (error) { message += `. ${error.message}`; }
    return { ok: true, clipboardText: record.overleaf.bibtex, notice: message };
  }
  K.overleafPrepare = async function (record, args, doc) {
    const view = record.view, before = record.state;
    if (view.state.doc.toString() !== before.value) throw Error('The editor changed while choosing a citation. Choose again.');
    if (!writable(view)) throw Error('This Overleaf source is read-only; its document was left unchanged');
    const service = record.overleaf;
    const text = K.citationText(args.citation, { ...args.settings, plainFormat: 'latex' });
    const from = before.from - (args.removePrefix ?? 0), to = before.to + (args.consumeBrace && before.value[before.to] === '}' ? 1 : 0);
    if (from < 0 || from > to || typeof args.citation.bibtex !== 'string' || !args.citation.bibtex.trim()) throw Error('Key returned no usable bibliography entry');
    service.scrollTop = view.scrollDOM.scrollTop; service.scrollLeft = view.scrollDOM.scrollLeft;
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.paste', scrollIntoView: true });
    service.sourceValue = view.state.doc.toString(); service.selection = view.state.selection; service.bibtex = args.citation.bibtex;
    service.bibliography = args.settings?.bibliography;
    try {
      if (!service.files.length) throw Error('This project has no .bib file. In Overleaf choose New file, name it references.bib, then insert again');
      if (!service.files.includes(service.bibliography)) throw Error('Choose the project’s .bib file in Key’s panel');
      const bib = await open(doc, service.bibliography, record.dom);
      if (!writable(bib)) throw Error(`${service.bibliography} is read-only`);
      service.bibValue = bib.state.doc.toString(); service.bibView = bib; service.bibDoc = bib.state.doc; service.bibId = idOf(doc, service.bibliography);
      return { pendingBibliography: true, existing: service.bibValue, incoming: service.bibtex };
    } catch (error) { return fallback(record, doc, error.message); }
  };
  // Upsert BibTeX without a citation: open the .bib, let Rust merge, then come back.
  K.overleafBibOpen = async function (record, args, doc) {
    const view = record.view, service = record.overleaf;
    if (typeof args.bibtex !== 'string' || !args.bibtex.trim() || args.bibtex.length > 4 * 1024 * 1024) throw Error('Key returned no usable bibliography entries');
    service.scrollTop = view.scrollDOM.scrollTop; service.scrollLeft = view.scrollDOM.scrollLeft;
    service.sourceValue = view.state.doc.toString(); service.selection = view.state.selection; service.bibtex = args.bibtex; service.bibliography = args.bibliography;
    try {
      if (!service.files.length) throw Error('This project has no .bib file. In Overleaf choose New file, name it references.bib, then try again');
      if (!service.files.includes(service.bibliography)) throw Error('Choose the project’s .bib file in Key first');
      const bib = await open(doc, service.bibliography, record.dom);
      if (!writable(bib)) throw Error(`${service.bibliography} is read-only`);
      service.bibValue = bib.state.doc.toString(); service.bibView = bib; service.bibDoc = bib.state.doc; service.bibId = idOf(doc, service.bibliography); rememberBib(doc, service.bibliography, service.bibValue);
      return { pendingBibliography: true, existing: service.bibValue, incoming: service.bibtex };
    } catch (error) { return fallback(record, doc, error.message); }
  };
  // Read the project's .bib (the panel adds missing citations from it): Overleaf holds only the
  // open file, so the .bib is opened, read and the TeX file shown again where it was. Nothing
  // is written.
  K.overleafBibRead = async function (doc, args = {}) {
    const info = K.overleafInfo(doc, true), view = viewOf(doc);
    const file = typeof args.bibliography === 'string' && args.bibliography ? args.bibliography : info.files[0];
    if (!info.files.length) throw Error('This project has no .bib file');
    if (!info.files.includes(file)) throw Error('Choose the project’s .bib file in Document settings');
    if (info.original === file) { const text = view.state.doc.toString(); rememberBib(doc, file, text); return { text, file }; }
    const record = { dom: view.dom, overleaf: { original: info.original, sourceValue: view.state.doc.toString(), selection: view.state.selection, scrollTop: view.scrollDOM.scrollTop, scrollLeft: view.scrollDOM.scrollLeft } };
    let text;
    try { const bib = await open(doc, file, record.dom); text = bib.state.doc.toString(); rememberBib(doc, file, text); }
    finally { try { await restore(record, doc); } catch { /* The .bib was read; the person can switch back. */ } }
    if (text.length > 8 * 1024 * 1024) throw Error(`${file} is larger than 8 MB`);
    return { text, file };
  };
  // The smallest single change between two texts, so collaborators and undo see an edit, not a rewrite.
  K.minimalChange = function (before, after) {
    let start = 0; const max = Math.min(before.length, after.length);
    while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++;
    let end = 0;
    while (end < max - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++;
    return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
  };
  K.overleafFinish = async function (record, args, doc) {
    const service = record.overleaf;
    if (args.error) return fallback(record, doc, String(args.error));
    try {
      const view = viewOf(doc, record.dom);
      if (nameOf(selected(doc)) !== service.bibliography || view !== service.bibView || view.state.doc.toString() !== service.bibValue) throw Error('The bibliography changed during citation insertion; its unsaved text was preserved');
      // Defence in depth: write only while Overleaf's store says the .bib is the open document.
      if (!storeOpen(doc, service.bibId)) throw Error(`Overleaf is not showing ${service.bibliography} any more; nothing was written to it`);
      if (!writable(view)) throw Error('The bibliography became read-only');
      if (typeof args.text !== 'string' || args.text.length > 8 * 1024 * 1024) throw Error('Key returned an invalid bibliography update');
      if (args.text !== service.bibValue) view.dispatch({ changes: K.minimalChange(service.bibValue, args.text), userEvent: 'input.paste' });
      rememberBib(doc, service.bibliography, args.text);
    } catch (error) { return fallback(record, doc, error.message); }
    try { await restore(record, doc); return { ok: true }; }
    catch (error) { return { ok: true, notice: `Bibliography updated. ${error.message}` }; }
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
