/* Overleaf page plumbing only. BibTeX matching/upsert stays in Rust. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const nameOf = node => String(node?.dataset.fileName ?? node?.dataset.path ?? node?.querySelector('.name, .entity-name')?.textContent ?? node?.getAttribute('aria-label') ?? '').trim();
  const files = doc => [...doc.querySelectorAll('.file-tree [role="treeitem"], .file-tree .entity, [role="tree"][aria-label="Project files"] [role="treeitem"], [data-file-name]')].filter(node => /\.(?:bib|tex|ltx)$/i.test(nameOf(node)));
  const selected = doc => files(doc).find(node => node.matches('[aria-selected="true"], [data-selected="true"], .selected, .is-selected, .active'));
  function viewOf(doc, preferred) {
    const nodes = preferred?.isConnected ? [preferred] : [...doc.querySelectorAll('.cm-editor')].filter(node => !node.closest('[hidden], [aria-hidden="true"]'));
    const views = nodes.map(node => { const content = node.querySelector('.cm-content'); return K.cm6View(content); }).filter(view => view?.state?.doc && typeof view.dispatch === 'function');
    if (views.length !== 1) throw Error('The Overleaf editor is not ready or more than one editor is visible');
    return views[0];
  }
  const writable = view => !view.state.readOnly && view.contentDOM?.getAttribute('contenteditable') !== 'false';
  async function open(doc, name, preferred) {
    const node = files(doc).find(node => nameOf(node) === name);
    if (!node) throw Error(`Cannot open ${name}: the file is missing`);
    if (nameOf(selected(doc)) === name) return viewOf(doc, preferred);
    const previous = viewOf(doc, preferred).state;
    (node.querySelector('button, .entity-name, .name') ?? node).click();
    const deadline = Date.now() + 1800;
    do {
      try { const view = viewOf(doc, preferred); if (nameOf(selected(doc)) === name && view.state !== previous) return view; } catch { /* Wait for Overleaf to attach its view. */ }
      await new Promise(resolve => setTimeout(resolve, 10));
    } while (Date.now() < deadline);
    throw Error(`Overleaf did not open ${name}`);
  }
  K.overleafInfo = function (doc) {
    const original = nameOf(selected(doc));
    if (!original || !/\.(?:tex|ltx)$/i.test(original)) throw Error('Open a TeX file in Overleaf before inserting a citation');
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
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input' });
    service.sourceValue = view.state.doc.toString(); service.selection = view.state.selection; service.bibtex = args.citation.bibtex;
    service.bibliography = args.settings?.bibliography;
    try {
      if (!service.files.includes(service.bibliography)) throw Error('The chosen bibliography is missing; choose a .bib file in the picker');
      const bib = await open(doc, service.bibliography, record.dom);
      if (!writable(bib)) throw Error(`${service.bibliography} is read-only`);
      service.bibValue = bib.state.doc.toString(); service.bibView = bib;
      return { pendingBibliography: true, existing: service.bibValue, incoming: service.bibtex };
    } catch (error) { return fallback(record, doc, error.message); }
  };
  K.overleafFinish = async function (record, args, doc) {
    const service = record.overleaf;
    if (args.error) return fallback(record, doc, String(args.error));
    try {
      const view = viewOf(doc, record.dom);
      if (nameOf(selected(doc)) !== service.bibliography || view !== service.bibView || view.state.doc.toString() !== service.bibValue) throw Error('The bibliography changed during citation insertion; its unsaved text was preserved');
      if (!writable(view)) throw Error('The bibliography became read-only');
      if (typeof args.text !== 'string' || args.text.length > 8 * 1024 * 1024) throw Error('Key returned an invalid bibliography update');
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: args.text }, userEvent: 'input' });
    } catch (error) { return fallback(record, doc, error.message); }
    try { await restore(record, doc); return { ok: true }; }
    catch (error) { return { ok: true, notice: `Bibliography updated. ${error.message}` }; }
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
