/* Save: the detected item as an editable card, its destination, and the saved state. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const typeLabel = type => (K.itemTypes?.find(t => t[0] === (K.typeAliases?.[type] ?? type)) ?? [])[1];
  K.createSaveView = function ({ doc, state, send, changed, reload, cite }) {
    const ui = K.panelKit(doc), { el, button, link, chipSelect, disclosure, tokenField, autosize, icon } = ui;
    const sourceHref = id => `key://source/${encodeURIComponent(id)}?w=${encodeURIComponent(state.workspace.id)}`;
    const targets = state.targets ?? {}, collections = targets.collections ?? [];
    const collectionName = id => collections.find(c => c.id === id)?.name;

    if (state.saved) {
      const saved = state.saved, where = collectionName(state.draft?.collectionId) ?? state.workspace.name;
      const box = ui.state({ icon: 'checkCircle', tone: 'success', title: saved.updated ? `Updated in ${where}` : `Saved to ${where}`, detail: saved.title,
        actions: [link('Open in Key', sourceHref(saved.id), { kind: 'primary', icon: 'open' }), button('Cite', { icon: 'quote', onClick: cite })] });
      if (saved.pdfError) { const warn = el('p', 'inline-note attention'); warn.append(icon('alert'), el('span', '', `The page was saved without its PDF. ${saved.pdfError}`)); box.querySelector('.actions').before(warn); }
      else if (saved.pdfSaved) { const ok = el('p', 'inline-note'); ok.append(icon('pdf'), el('span', '', 'PDF attached')); box.querySelector('.actions').before(ok); }
      return box;
    }

    const preview = state.preview, candidate = preview.candidate ?? {}, draft = K.saveDraft(state.draft);
    const form = el('form', 'save-form'); form.noValidate = true; form.setAttribute('aria-label', 'Source to save');
    const errorBox = el('p', 'form-error'); errorBox.setAttribute('role', 'alert');
    const persist = () => { try { changed(K.saveDraft(draft)); } catch (error) { errorBox.textContent = error.message; } };
    const value = key => draft.patch[key] ?? candidate[key] ?? '';
    const setValue = (key, v) => { if (v === (candidate[key] ?? '')) delete draft.patch[key]; else draft.patch[key] = v; persist(); };

    // Matches: one certain match turns Save into Update; a possible match offers it.
    const hit = preview.matches?.find(m => m.certain), possible = !hit && preview.matches?.find(m => !m.certain);
    if (hit && draft.updateId === undefined) draft.updateId = hit.sourceId;
    const match = hit ?? possible;
    if (match) {
      const banner = el('div', `match ${hit ? 'certain' : ''}`.trim()); banner.setAttribute('role', 'note');
      const text = el('div', 'match-text'); text.append(el('strong', '', hit ? 'Already in your library' : 'Possibly in your library'));
      if (match.title) text.append(el('span', 'match-title', match.title));
      const updating = () => draft.updateId === match.sourceId;
      const update = button(updating() ? 'Updating' : 'Update', { kind: 'quiet small', icon: updating() ? 'check' : 'refresh', onClick: () => {
        if (updating()) delete draft.updateId; else draft.updateId = match.sourceId;
        update.querySelector('.btn-label').textContent = updating() ? 'Updating' : 'Update'; update.setAttribute('aria-pressed', String(updating())); labelSubmit(); persist();
      } });
      update.setAttribute('aria-pressed', String(updating())); update.title = 'Update the library source with this page instead of saving a copy';
      const actions = el('div', 'match-actions'); actions.append(link('Open', sourceHref(match.sourceId), { kind: 'quiet small' }), update);
      const glyph = el('span', 'match-icon'); glyph.append(icon(hit ? 'checkCircle' : 'library'));
      banner.append(glyph, text, actions); form.append(banner);
    }

    // The item card.
    const card = el('section', 'item-card'); card.setAttribute('aria-label', 'Detected item');
    const head = el('div', 'item-head');
    const chosenType = K.typeAliases?.[value('itemType')] ?? (value('itemType') || 'webpage');
    const types = K.itemTypes.map(([v, label]) => [v, label]);
    if (!types.some(t => t[0] === chosenType)) types.push([chosenType, typeLabel(chosenType) ?? chosenType]);
    const type = chipSelect({ label: 'Item type', icon: K.typeIcon(chosenType), options: types, value: chosenType, className: 'type-chip', onChange: v => {
      draft.patch.itemType = v; type.querySelector('svg').replaceWith(icon(K.typeIcon(v))); persist();
    } });
    head.append(type);
    const pdfUrl = preview.hints?.find(h => h.mediaType === 'application/pdf')?.url;
    if (!pdfUrl) draft.savePdf = false;
    if (pdfUrl) { const badge = el('span', 'badge'); badge.append(icon('pdf', 12), el('span', '', 'PDF')); badge.title = 'A PDF was found for this page'; head.append(badge); }
    card.append(head);

    const title = el('textarea', 'title-input'); title.name = 'title'; title.rows = 1; title.value = value('title'); title.placeholder = 'Title'; title.required = true; title.maxLength = 2000;
    title.setAttribute('aria-label', 'Title'); title.addEventListener('input', () => setValue('title', title.value)); card.append(autosize(title));

    const authors = tokenField({ values: draft.authors ?? K.creatorNames(candidate), label: 'Authors', placeholder: 'Add author', className: 'authors', onChange: list => { draft.authors = list; persist(); } });
    authors.setAttribute('role', 'group'); authors.setAttribute('aria-label', 'Authors'); card.append(authors);

    const rows = el('div', 'field-list');
    const row = (label, key, { placeholder = '', parent = rows, wide = false, inputMode } = {}) => {
      const r = el('label', `field-row${wide ? ' wide' : ''}`); r.append(el('span', 'field-label', label));
      const input = el('input'); input.name = key; input.value = value(key); input.placeholder = placeholder; input.maxLength = 2000; if (inputMode) input.inputMode = inputMode;
      input.addEventListener('input', () => setValue(key, input.value)); r.append(input); parent.append(r); return input;
    };
    const containerLabel = ({ newspaperArticle: 'Publication', blogPost: 'Blog', webpage: 'Website', videoRecording: 'Platform', podcast: 'Show', computerProgram: 'Platform', bookSection: 'Book', book: 'Series', encyclopediaArticle: 'Encyclopedia', preprint: 'Repository', conferencePaper: 'Proceedings', thesis: 'University', report: 'Institution', dataset: 'Repository', artwork: 'Website' })[chosenType] ?? 'Journal';
    row(containerLabel, 'containerTitle', { placeholder: 'Add' });
    row('Date', 'date', { placeholder: 'YYYY-MM-DD' });
    const triple = el('div', 'field-row triple');
    for (const [label, key] of [['Volume', 'volume'], ['Issue', 'issue'], ['Pages', 'pages']]) {
      const cell = el('label', 'mini-field'); cell.append(el('span', 'field-label', label));
      const input = el('input'); input.name = key; input.value = value(key); input.maxLength = 200; input.placeholder = '—';
      input.addEventListener('input', () => setValue(key, input.value)); cell.append(input); triple.append(cell);
    }
    // Volume, issue, pages and DOI belong to scholarly items; web items show them only when found.
    const scholarly = !['newspaperArticle', 'blogPost', 'webpage', 'videoRecording', 'podcast', 'artwork', 'computerProgram'].includes(chosenType);
    if (scholarly || ['volume', 'issue', 'pages'].some(k => value(k))) rows.append(triple);
    row('Publisher', 'publisher', { placeholder: 'Add' });
    if (scholarly || value('doi')) row('DOI', 'doi', { placeholder: 'Add' });
    card.append(rows);

    const ids = ['isbn', 'issn', 'pmid', 'pmcid', 'arxivId', 'language'].filter(k => value(k));
    const more = disclosure('More identifiers', { meta: ids.length ? ids.map(k => ({ isbn: 'ISBN', issn: 'ISSN', pmid: 'PMID', pmcid: 'PMCID', arxivId: 'arXiv', language: 'Language' })[k]).join(', ') : '' });
    const moreRows = el('div', 'field-list'); more.append(moreRows);
    for (const [label, key] of [['ISBN', 'isbn'], ['ISSN', 'issn'], ['PubMed', 'pmid'], ['PMC', 'pmcid'], ['arXiv', 'arxivId'], ['Language', 'language']]) row(label, key, { parent: moreRows, placeholder: 'Add' });
    card.append(more);

    const abstractText = value('abstract');
    const abstract = disclosure(['newspaperArticle', 'blogPost', 'webpage', 'videoRecording', 'podcast'].includes(chosenType) ? 'Description' : 'Abstract', { className: 'abstract' });
    if (abstractText) { const excerpt = el('p', 'excerpt', abstractText); abstract.querySelector('summary').after(excerpt); }
    const abstractInput = el('textarea'); abstractInput.name = 'abstract'; abstractInput.rows = 5; abstractInput.value = abstractText; abstractInput.maxLength = 20000; abstractInput.placeholder = 'Add an abstract or description';
    abstractInput.setAttribute('aria-label', 'Abstract or description'); abstractInput.addEventListener('input', () => setValue('abstract', abstractInput.value)); abstract.append(autosize(abstractInput));
    abstract.addEventListener('toggle', () => { abstract.querySelector('.excerpt')?.toggleAttribute('hidden', abstract.open); if (abstract.open) { abstractInput.style.height = 'auto'; abstractInput.style.height = `${abstractInput.scrollHeight + 2}px`; } });
    card.append(abstract);
    if (preview.enrichment?.status === 'unavailable' && preview.enrichment.message) { const n = el('p', 'card-note'); n.append(icon('alert', 12), el('span', '', preview.enrichment.message)); card.append(n); }
    form.append(card);

    // Destination.
    const destination = el('section', 'save-to'); destination.setAttribute('aria-labelledby', 'save-to-title');
    const heading = el('h2', 'section-title', 'Save to'); heading.id = 'save-to-title'; destination.append(heading);
    const picker = el('div', 'collection-picker');
    const current = el('button', 'collection-current'); current.type = 'button'; current.setAttribute('aria-expanded', 'false'); current.setAttribute('aria-controls', 'collection-list');
    const drawCurrent = () => {
      const name = collectionName(draft.collectionId);
      current.replaceChildren(icon(name ? 'folder' : 'library'), el('span', 'collection-path', name ? `${state.workspace.name} › ${name}` : state.workspace.name), icon('chevronDown', 12));
    };
    const panel = el('div', 'collection-panel'); panel.hidden = true;
    const find = el('input'); find.type = 'search'; find.placeholder = 'Find a collection'; find.setAttribute('aria-label', 'Find a collection');
    const list = el('div', 'collection-list'); list.id = 'collection-list'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Collections');
    const choose = id => { if (id) draft.collectionId = id; else delete draft.collectionId; persist(); drawCurrent(); drawList(); labelSubmit(); };
    const drawList = () => {
      list.replaceChildren();
      const option = (id, name, depth, glyph) => {
        const o = el('button', 'collection-option'); o.type = 'button'; o.setAttribute('role', 'option'); o.setAttribute('aria-selected', String((draft.collectionId ?? '') === id));
        o.style.setProperty('--depth', String(depth)); o.append(icon(glyph), el('span', 'collection-name', name));
        if ((draft.collectionId ?? '') === id) o.append(icon('check'));
        o.addEventListener('click', () => { choose(id); panel.hidden = true; current.setAttribute('aria-expanded', 'false'); current.focus(); });
        list.append(o);
      };
      if (!find.value.trim()) option('', `${state.workspace.name} (no collection)`, 0, 'library');
      const tree = K.collectionTree(collections, find.value);
      for (const c of tree) option(c.id, c.name, c.depth, 'folder');
      if (!tree.length && find.value.trim()) list.append(el('p', 'empty-line', 'No collection matches'));
    };
    find.addEventListener('input', drawList);
    find.addEventListener('keydown', e => { if (e.key === 'Escape') { panel.hidden = true; current.setAttribute('aria-expanded', 'false'); current.focus(); } if (e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('button')?.focus(); } });
    list.addEventListener('keydown', e => {
      const items = [...list.querySelectorAll('button')], i = items.indexOf(doc.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); (items[i + (e.key === 'ArrowDown' ? 1 : -1)] ?? (e.key === 'ArrowUp' ? find : undefined))?.focus(); }
      if (e.key === 'Escape') { panel.hidden = true; current.setAttribute('aria-expanded', 'false'); current.focus(); }
    });
    current.addEventListener('click', () => { panel.hidden = !panel.hidden; current.setAttribute('aria-expanded', String(!panel.hidden)); if (!panel.hidden) { drawList(); find.focus(); } });
    panel.append(find, list); picker.append(current, panel); destination.append(picker); drawCurrent();
    const recent = (targets.preferences?.recent ?? []).filter(t => t.workspaceId === state.workspace.id && t.collectionId && collectionName(t.collectionId) && t.collectionId !== draft.collectionId).slice(0, 3);
    if (recent.length) {
      const chips = el('div', 'recent-targets'); chips.append(el('span', 'recent-label', 'Recent'));
      for (const t of recent) chips.append(button(collectionName(t.collectionId), { kind: 'chip', icon: 'folder', onClick: () => { choose(t.collectionId); chips.remove(); } }));
      destination.append(chips);
    }
    const tags = tokenField({ values: draft.tags, label: 'Tags', placeholder: 'Add tags', className: 'tags', max: 100, onChange: list => { draft.tags = list; persist(); } });
    const tagsRow = el('div', 'stack-row'); tagsRow.append(icon('tag'), tags); destination.append(tagsRow);
    const note = el('textarea', 'note-input'); note.name = 'note'; note.rows = 1; note.value = draft.note; note.placeholder = 'Add a note'; note.maxLength = 10000; note.setAttribute('aria-label', 'Note');
    note.addEventListener('input', () => { draft.note = note.value; persist(); });
    const noteRow = el('div', 'stack-row'); noteRow.append(icon('note'), autosize(note)); destination.append(noteRow);
    if (pdfUrl) {
      const toggle = el('label', 'switch-row'); const text = el('span', 'switch-text'); text.append(el('span', '', 'Save PDF'));
      let host = ''; try { host = new URL(pdfUrl).hostname.replace(/^www\./, ''); } catch {}
      text.append(el('span', 'switch-detail', `Downloaded through this browser${host ? ` from ${host}` : ''}`));
      const checkbox = el('input', 'switch'); checkbox.type = 'checkbox'; checkbox.name = 'savePdf'; checkbox.setAttribute('role', 'switch'); checkbox.checked = draft.savePdf; checkbox.addEventListener('change', () => { draft.savePdf = checkbox.checked; persist(); });
      const glyph = icon('pdf'); toggle.append(glyph, text, checkbox); destination.append(toggle);
    }
    form.append(destination, errorBox);

    const footer = el('div', 'action-bar');
    const submit = button('', { kind: 'primary wide', type: 'submit', shortcut: 'Mod+Enter' });
    function labelSubmit() {
      const name = collectionName(draft.collectionId) ?? state.workspace.name;
      submit.querySelector('.btn-label')?.remove();
      submit.prepend(el('span', 'btn-label', draft.updateId ? 'Update in Key' : `Save to ${name}`));
    }
    labelSubmit(); footer.append(submit); form.append(footer);
    async function save() {
      if (submit.disabled) return;
      if (!(draft.patch.title ?? candidate.title ?? '').trim()) { errorBox.textContent = 'Add a title before saving.'; title.focus(); return; }
      submit.disabled = true; submit.querySelector('.btn-label').textContent = draft.updateId ? 'Updating…' : 'Saving…'; errorBox.textContent = '';
      try {
        const result = await send({ keyUi: 'save', tabId: state.tab.id, url: state.tab.url, workspaceId: state.workspace.id, intent: state.intent, draft: K.saveDraft(draft), ...(pdfUrl && draft.savePdf ? { pdfUrl } : {}) });
        await send({ keyUi: 'rememberTarget', tabId: state.tab.id, target: { workspaceId: state.workspace.id, ...(draft.collectionId ? { collectionId: draft.collectionId } : {}) } }).catch(() => {});
        changed(K.saveDraft(draft), { ...result, ...(draft.updateId ? { updated: true } : {}) });
      } catch (error) { errorBox.textContent = `${error.message} Your edits are kept.`; submit.disabled = false; labelSubmit(); }
    }
    form.addEventListener('submit', event => { event.preventDefault(); void save(); });
    form.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); void save(); } });
    return form;
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
