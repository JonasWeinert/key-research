/* Document: every citation in the current document in order, what each part resolves to,
 * the bibliography's state and the document's own citation settings. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const COMMANDS = ['cite', 'citep', 'citet', 'parencite', 'textcite', 'autocite'];
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  K.createDocumentView = function ({ doc, state, send, changed, cite }) {
    const ui = K.panelKit(doc), { el, button, icon, disclosure } = ui;
    const box = el('div', 'document-view');
    let disposed = false, revision = 0, cached = state.documentState?.url === state.tab.url ? state.documentState : undefined;
    let settings = { ...(state.documentSettings ?? {}) };
    const page = (op, args = {}) => send({ keyUi: 'page', op, tabId: state.tab.id, url: state.tab.url, args });
    const remember = patch => { cached = { ...(cached ?? {}), url: state.tab.url, ...patch }; changed({ documentState: cached }); };

    async function load({ rescan = true } = {}) {
      const request = ++revision;
      if (rescan || !cached?.scanned) { box.replaceChildren(loading()); }
      try {
        let scanned = cached?.scanned;
        if (rescan || !scanned) scanned = K.panelProtocol.normalizeDocument((await page('scan')).document);
        if (disposed || request !== revision) return;
        const resolved = scanned.citations.length ? await send({ keyUi: 'document', workspaceId: state.workspace?.id, document: { service: scanned.service, citations: scanned.citations, bibliography: scanned.bibliography.entries }, ...(settings.style ? { style: settings.style } : {}), ...(settings.locale ? { locale: settings.locale } : {}) }) : undefined;
        if (disposed || request !== revision) return;
        remember({ scanned, resolved, error: undefined }); draw();
      } catch (error) { if (!disposed && request === revision) { remember({ error: error.message }); draw(); } }
    }
    function loading() {
      const s = el('section', 'loading'); s.setAttribute('aria-label', 'Reading citations in this document');
      s.append(ui.skeleton(['field', 'card', 'row', 'row', 'row'])); return s;
    }
    function draw() {
      box.replaceChildren();
      if (cached?.error) {
        const editorless = !state.editor || /editor|cursor|click in/i.test(cached.error);
        const known = /^https:\/\/(docs\.google\.com\/document\/|www\.overleaf\.com\/project\/)/.test(state.tab.url);
        box.append(ui.state({ icon: editorless ? 'cursor' : 'alert', tone: editorless ? '' : 'error', title: !editorless ? 'Couldn’t read this document' : known ? 'Click in your document' : 'No document here yet',
          detail: !editorless ? cached.error : known ? 'Key reads citations through the editor you are writing in. Click anywhere in the text, then read again.' : 'Open a Google Doc, an Overleaf project or another editor, click in the text, then read its citations.',
          actions: [button('Read again', { kind: 'primary', icon: 'refresh', onClick: () => void load() }), button('Find a source', { icon: 'search', onClick: () => cite() })] }));
        return;
      }
      const scanned = cached.scanned, resolved = cached.resolved, overleaf = scanned.service === 'overleaf';
      const citations = resolved?.citations ?? [];
      const head = el('header', 'doc-head view-head');
      const glyph = el('span', 'doc-glyph'); glyph.append(icon(overleaf ? 'overleaf' : 'document', 16));
      const text = el('div', 'doc-text'); text.append(el('h1', 'doc-title', scanned.title || state.tab.title || 'This document'));
      const sources = new Set(citations.flatMap(c => c.items.map(i => i.id ?? i.key)));
      text.append(el('p', 'doc-meta', scanned.citations.length ? `${plural(scanned.citations.length, 'citation')} · ${plural(sources.size, 'source')}` : ({ overleaf: 'Overleaf project', 'google-docs': 'Google Doc' })[scanned.service] ?? 'Document'));
      head.append(glyph, text, button('', { kind: 'icon', icon: 'refresh', title: 'Read the document again', onClick: () => void load() }));
      box.append(head);
      if (!scanned.citations.length) {
        box.append(ui.state({ icon: 'quote', title: 'No citations yet', detail: 'Citations you insert from Key appear here in document order, with the sources they point to.', actions: [button('Find a source', { kind: 'primary', icon: 'search', onClick: () => cite() })] }));
        box.append(settingsPanel(overleaf, scanned)); return;
      }
      box.append(bibliographyCard(scanned, resolved, overleaf));
      const missing = resolved?.missing ?? [];
      if (missing.length) {
        const note = el('p', 'inline-note attention'); note.append(icon('alert'), el('span', '', `${plural(missing.length, 'source')} ${missing.length === 1 ? 'isn’t' : 'aren’t'} in this library. Add ${missing.length === 1 ? 'it' : 'them'} to keep the bibliography complete.`)); box.append(note);
        // LaTeX keys: the project's own .bib file has their entries.
        const keys = [...new Set(missing.map(m => typeof m === 'string' ? m : m?.key).filter(k => typeof k === 'string' && k))];
        if (overleaf && keys.length > 1) { const all = button(`Add ${keys.length} from the .bib file`, { kind: 'small', icon: 'plus', onClick: () => void addFromBib(keys, all) }); note.append(all); }
      }
      const list = el('ol', 'citation-list'); list.setAttribute('aria-label', 'Citations in document order');
      scanned.citations.forEach((c, index) => {
        const r = citations[index] ?? { items: c.items.map(i => ({ ...i, missing: true })), text: c.text };
        const li = el('li', 'citation-row');
        const reveal = el('button', 'citation-reveal'); reveal.type = 'button'; reveal.title = 'Show in the document';
        reveal.append(el('span', 'citation-number', String(index + 1)), el('span', `citation-text${overleaf ? ' latex' : ''}`, c.text || r.text));
        if (r.changed) { const badge = el('span', 'badge accent', 'Will update'); badge.title = `New text: ${r.text}`; reveal.append(badge); }
        reveal.addEventListener('click', async () => { try { await page('reveal', { citationId: c.id }); } catch (error) { flash(error.message); } });
        li.append(reveal);
        const parts = el('ul', 'citation-parts');
        for (const item of r.items) {
          const part = el('li', `citation-part${item.missing ? ' missing' : ''}`);
          if (item.missing) {
            part.append(icon('alert', 12), el('span', 'part-text', item.key ? `${item.key} isn’t in your library` : 'Not in your library'));
            const add = button('Add', { kind: 'quiet small', icon: 'plus', onClick: () => void addFromBib(item.key ? [item.key] : [], add) });
            add.title = overleaf && item.key ? 'Add it from the project’s .bib file' : 'Find it in your library';
            part.append(add);
          } else {
            part.append(icon('check', 12), el('span', 'part-text', item.title));
            const meta = [item.authors?.length > 2 ? `${item.authors[0]} et al.` : item.authors?.join(' & '), item.year].filter(Boolean).join(', ');
            if (meta) part.append(el('span', 'part-meta', meta));
          }
          parts.append(part);
        }
        li.append(parts); list.append(li);
      });
      box.append(list, settingsPanel(overleaf, scanned));
    }
    /** Missing citations added from the document's own .bib file (Overleaf): Key imports the
     * entries with these keys, keys kept, so the citations resolve. Elsewhere, or when the
     * file has no entry for the one key, Cite looks for it in the library. */
    async function addFromBib(keys, control) {
      if (!cached?.scanned || cached.scanned.service !== 'overleaf' || !keys.length) return cite(keys[0] ?? '');
      control.disabled = true;
      try {
        const read = await page('bibRead', { settings: K.serviceSettings(state, settings) });
        if (!read.text?.trim()) throw Error(`${read.file || 'The .bib file'} is empty`);
        const result = await send({ keyUi: 'importBib', workspaceId: state.workspace?.id, text: read.text, keys, fileName: read.file });
        const added = (result.added ?? 0) + (result.merged ?? 0);
        if (!added && keys.length === 1) return cite(keys[0]);
        await load({ rescan: false });
        if (!added) flash(`None of these keys has an entry in ${read.file}. Find them in Cite.`, 'attention');
        else flash(`Added ${plural(added, 'source')} from ${read.file}${result.notInFile ? `. ${plural(result.notInFile, 'key')} had no entry there` : ''}.`, result.notInFile ? 'attention' : 'success');
      } catch (error) { control.disabled = false; flash(`${error.message}. Nothing was added; you can find the source in Cite.`); }
    }
    function flash(text, tone = 'error') {
      box.querySelector('.doc-outcome')?.remove();
      const p = el('p', `inline-note doc-outcome ${tone}`); p.setAttribute('role', tone === 'error' ? 'alert' : 'status'); p.append(icon(tone === 'success' ? 'checkCircle' : 'alert'), el('span', '', text));
      box.querySelector('.doc-head')?.after(p);
    }
    function bibliographyCard(scanned, resolved, overleaf) {
      const card = el('section', 'bib-card'); card.setAttribute('aria-label', 'Bibliography');
      const changes = resolved?.changes ?? { citations: 0, bibliography: 0 }, present = scanned.bibliography.present;
      const title = el('div', 'bib-text'); const label = overleaf ? (settings.bibliography || state.editor?.bibliography || scanned.bibFiles?.[0] || 'Bibliography (.bib)') : 'Bibliography';
      title.append(el('h2', 'section-title', label));
      const detail = overleaf
        ? (changes.bibliography ? `${plural(changes.bibliography, 'entry', 'entries')} missing from the .bib file` : 'Every cited source has an entry')
        : !present ? 'Not in the document yet' : changes.bibliography ? `${plural(changes.bibliography, 'change')} since it was inserted` : 'Up to date';
      title.append(el('p', 'bib-detail', detail));
      const glyph = el('span', `bib-glyph ${(!present && !overleaf) || changes.bibliography ? 'pending' : 'ok'}`); glyph.append(icon((!present && !overleaf) || changes.bibliography ? 'list' : 'checkCircle'));
      const top = el('div', 'bib-top'); top.append(glyph, title); card.append(top);
      const actions = el('div', 'actions compact');
      const write = async (control, mode, extra = {}) => {
        control.disabled = true;
        try {
          const result = await page('bibliography', { mode, bibliography: resolved.bibliography, settings: K.serviceSettings(state, settings), ...extra });
          if (result.needsSelection) { guide(card, result.notice); return; }
          await load(); flash(result.notice || (mode === 'insert' ? 'Bibliography inserted' : 'Bibliography updated'), result.fallback ? 'attention' : 'success');
        } catch (error) { control.disabled = false; flash(`${error.message} The document was not changed.`); }
      };
      // Docs without its API: the person selects the old list, then Key pastes over it.
      const guide = (target, text) => {
        target.querySelector('.actions')?.remove();
        const step = el('div', 'guide');
        const list = el('ol', 'steps');
        for (const t of ['In the document, select the whole old bibliography.', 'Come back here and choose Replace selection.']) list.append(el('li', '', t));
        if (text) step.append(el('p', 'bib-detail', text));
        const row = el('div', 'actions compact');
        const replace = button('Replace selection', { kind: 'primary', icon: 'refresh', onClick: () => void write(replace, 'replace', { selected: true }) });
        row.append(replace, button('Cancel', { onClick: () => draw() }));
        step.append(list, row); target.append(step);
      };
      if (overleaf) {
        if (changes.bibliography) { const b = button(`Add ${plural(changes.bibliography, 'entry', 'entries')}`, { kind: 'primary', icon: 'plus', onClick: () => void write(b, 'replace') }); actions.append(b); }
      } else if (!present) { const b = button('Insert bibliography', { kind: 'primary', icon: 'list', onClick: () => void write(b, 'insert') }); b.title = 'Inserts at the cursor'; actions.append(b); }
      else if (changes.bibliography) { const b = button(`Update bibliography (${plural(changes.bibliography, 'change')})`, { kind: 'primary', icon: 'refresh', onClick: () => void write(b, 'replace') }); actions.append(b); }
      if (!overleaf) {
        const r = button(changes.citations ? `Refresh ${plural(changes.citations, 'citation')}` : 'Refresh citations', { kind: changes.citations && !actions.childElementCount ? 'primary' : 'secondary', icon: 'refresh', onClick: () => void refreshCitations(r) });
        r.disabled = !changes.citations; r.title = changes.citations ? 'Re-render citations in the current style' : 'Every citation matches the current style'; actions.append(r);
      }
      if (actions.childElementCount) card.append(actions);
      return card;
    }
    async function refreshCitations(control) {
      const updates = (cached.resolved?.citations ?? []).filter(c => c.changed).map(c => ({ id: c.id, text: c.text, ...(c.href ? { href: c.href } : {}), ...(c.links ? { links: c.links } : {}), ...(c.pieces ? { pieces: c.pieces, html: c.html, markdown: c.markdown } : {}) }));
      if (!updates.length) return;
      control.disabled = true;
      try {
        const result = await page('refresh', { updates, settings: K.serviceSettings(state, settings) });
        await load();
        if (result.updated < updates.length) flash(`Updated ${result.updated} of ${plural(updates.length, 'citation')}. ${result.notice || 'The editor refused the rest; edit them by hand or try again.'}`, 'attention');
        else flash(`${plural(result.updated, 'citation')} refreshed`, 'success');
      } catch (error) { control.disabled = false; flash(`${error.message} No citation was changed.`); }
    }
    function settingsPanel(overleaf, scanned) {
      const d = disclosure('Document settings', { className: 'doc-settings', meta: overleaf ? `\\${settings.citeCommand ?? state.editor?.command ?? 'cite'}` : (cached.resolved?.style?.title ?? '') });
      const rows = el('div', 'field-list');
      const save = async patch => {
        settings = { ...settings, ...patch };
        changed({ documentSettings: settings });
        try { await send({ keyUi: 'documentSettings', tabId: state.tab.id, url: state.tab.url, settings }); } catch (error) { flash(error.message); }
        if ('style' in patch || 'locale' in patch) void load({ rescan: false });
      };
      const select = (label, options, value, onChange) => {
        const row = el('label', 'field-row'); row.append(el('span', 'field-label', label));
        const wrap = ui.select({ label, options, value, onChange }); row.append(wrap); rows.append(row); return wrap.select;
      };
      if (overleaf) {
        select('Command', COMMANDS.map(c => [c, `\\${c}{…}`]), settings.citeCommand ?? state.editor?.command ?? 'cite', v => void save({ citeCommand: v }));
        const files = scanned.bibFiles?.length ? scanned.bibFiles : state.editor?.overleaf?.files ?? [];
        select('.bib file', files.length ? files.map(f => [f, f]) : [['', 'None found: copy BibTeX']], settings.bibliography ?? state.editor?.bibliography ?? files[0] ?? '', v => void save({ bibliography: v }));
      } else {
        const styleSelect = select('Style', [['', 'Library default']], settings.style ?? '', v => void save({ style: v }));
        const localeSelect = select('Language', [['', 'Style default']], settings.locale ?? '', v => void save({ locale: v }));
        void send({ keyUi: 'styles', workspaceId: state.workspace?.id }).then(data => {
          if (disposed) return;
          for (const s of K.citeStyles(data.styles ?? []).slice(0, 400)) { const o = el('option', '', s.title); o.value = s.id; styleSelect.append(o); }
          for (const l of data.locales ?? []) { const o = el('option', '', l.name); o.value = l.code; localeSelect.append(o); }
          styleSelect.value = settings.style ?? ''; localeSelect.value = settings.locale ?? '';
        }).catch(() => {});
      }
      d.append(rows); return d;
    }
    box.dispose = () => { disposed = true; ++revision; };
    if (cached?.scanned || cached?.error) draw(); else void load();
    return box;
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
