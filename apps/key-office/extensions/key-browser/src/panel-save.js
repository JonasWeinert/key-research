/* Save: the detected item as an editable card, its destination, and the saved state. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  const typeLabel = type => (K.itemTypes?.find(t => t[0] === (K.typeAliases?.[type] ?? type)) ?? [])[1];
  /** The fields each item type shows on the Save card, in order ('vip' = volume, issue, pages). */
  K.saveLayout = type => ({
    journalArticle: [['containerTitle', 'Journal'], ['date', 'Date'], 'vip', ['doi', 'DOI'], ['publisher', 'Publisher']],
    preprint: [['containerTitle', 'Repository'], ['date', 'Date'], ['arxivId', 'arXiv'], ['doi', 'DOI']],
    conferencePaper: [['containerTitle', 'Proceedings'], ['date', 'Date'], ['pages', 'Pages'], ['publisher', 'Publisher'], ['place', 'Place'], ['doi', 'DOI']],
    book: [['publisher', 'Publisher'], ['place', 'Place'], ['date', 'Date'], ['edition', 'Edition'], ['isbn', 'ISBN'], ['series', 'Series']],
    bookSection: [['containerTitle', 'Book'], 'editors', ['pages', 'Pages'], ['publisher', 'Publisher'], ['date', 'Date'], ['isbn', 'ISBN']],
    thesis: [['institution', 'Institution'], ['genre', 'Degree'], ['date', 'Date'], ['place', 'Place']],
    report: [['institution', 'Institution'], ['issue', 'Number'], ['date', 'Date'], ['place', 'Place'], ['url', 'URL']],
    dataset: [['containerTitle', 'Repository'], ['version', 'Version'], ['date', 'Date'], ['doi', 'DOI'], ['url', 'URL']],
    computerProgram: [['containerTitle', 'Repository'], ['version', 'Version'], ['date', 'Date'], ['url', 'URL']],
    newspaperArticle: [['containerTitle', 'Publication'], ['section', 'Section'], ['date', 'Date'], ['url', 'URL']],
    blogPost: [['containerTitle', 'Blog'], ['date', 'Date'], ['url', 'URL']],
    encyclopediaArticle: [['containerTitle', 'Encyclopedia'], ['date', 'Date'], ['publisher', 'Publisher'], ['url', 'URL']],
    videoRecording: [['containerTitle', 'Platform'], ['date', 'Date'], 'duration', ['url', 'URL']],
    podcast: [['containerTitle', 'Show'], ['date', 'Date'], 'duration', ['url', 'URL']],
    artwork: [['containerTitle', 'Website'], ['date', 'Date'], ['url', 'URL']],
    webpage: [['containerTitle', 'Website'], ['date', 'Date'], ['url', 'URL']],
  })[K.typeAliases?.[type] ?? type] ?? [['containerTitle', 'Container'], ['date', 'Date'], 'vip', ['publisher', 'Publisher'], ['doi', 'DOI'], ['url', 'URL']];
  /** Every editable Save field and its label, for "Add field". */
  K.extraFields = [['containerTitle', 'Container'], ['date', 'Date'], ['volume', 'Volume'], ['issue', 'Issue'], ['pages', 'Pages'], ['publisher', 'Publisher'], ['place', 'Place'], ['edition', 'Edition'], ['series', 'Series'], ['institution', 'Institution'], ['genre', 'Genre'], ['doi', 'DOI'], ['isbn', 'ISBN'], ['issn', 'ISSN'], ['pmid', 'PubMed ID'], ['pmcid', 'PMC ID'], ['arxivId', 'arXiv ID'], ['language', 'Language'], ['section', 'Section'], ['version', 'Version'], ['url', 'URL']];
  /** ISO 8601 duration ("PT1H2M3S", "PT1120S") or seconds as "1:02:03" / "18:40". */
  K.duration = raw => {
    let seconds;
    if (typeof raw === 'number') seconds = raw;
    else { const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(String(raw ?? '')); if (!m || !m[0].includes('T') && !m[1]) return ''; seconds = (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + Math.round(+(m[4] ?? 0)); }
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = seconds % 60, two = n => String(n).padStart(2, '0');
    return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
  };
  /** "2026-11-30T06:00:31Z" → "06:00 UTC"; nothing for a date without a time. */
  K.publishedTime = raw => { const m = /T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?/.exec(String(raw ?? '')); return m ? `${m[1]}${m[2] === 'Z' ? ' UTC' : m[2] ? ` UTC${m[2]}` : ''}` : ''; };
  K.createSaveView = function ({ doc, state, send, changed, reload, cite }) {
    const ui = K.panelKit(doc), { el, button, link, chipSelect, disclosure, tokenField, autosize, icon } = ui;
    const sourceHref = id => `key://source/${encodeURIComponent(id)}?w=${encodeURIComponent(state.workspace.id)}`;
    const targets = state.targets ?? {}, collections = targets.collections ?? [];
    const collectionName = id => collections.find(c => c.id === id)?.name;

    if (state.saved) {
      const saved = state.saved, where = collectionName(state.draft?.collectionId) ?? state.workspace.name;
      const capture = state.capture ?? saved.capture;
      // While the source saves, and while its full text or transcript follows, the lines say how far each is.
      if (saved.pending || capture) {
        const box = el('section', 'saved-progress'); box.setAttribute('aria-labelledby', 'saved-title');
        const head = el('div', 'saved-head'), tile = el('div', `state-icon ${saved.pending ? '' : 'success'}`.trim()); tile.append(icon(saved.pending ? 'save' : 'checkCircle', 20));
        const words = el('div', 'saved-words'), h = el('h1', '', saved.pending ? (saved.readingList ? 'Adding to your reading list…' : `Saving to ${where}…`) : saved.updated || capture?.source === 'updated' ? `Updated in ${where}` : capture?.source === 'existing' ? 'Attaching full text' : saved.readingList ? 'Added to your reading list' : `Saved to ${where}`); h.id = 'saved-title';
        words.append(h, el('p', 'state-detail', saved.title || capture?.title)); head.append(tile, words); box.append(head);
        const lines = K.createCaptureLines({ doc, send, sourceHref, saved, capture, notice: state.notice });
        box.append(lines);
        const actions = el('div', 'actions'); const id = saved.id ?? capture?.sourceId;
        // The source line carries Open; Cite follows.
        if (id) actions.append(button('Cite', { icon: 'quote', onClick: cite }));
        if (id) box.append(actions);
        box.captureChanged = next => lines.update({ capture: next });
        return box;
      }
      const box = ui.state({ icon: 'checkCircle', tone: 'success', title: saved.updated ? `Updated in ${where}` : saved.readingList ? 'Added to your reading list' : `Saved to ${where}`, detail: saved.title,
        actions: [link('Open in Key', sourceHref(saved.id), { kind: 'primary', icon: 'open' }), button('Cite', { icon: 'quote', onClick: cite })] });
      if (saved.pdfError) { const warn = el('p', 'inline-note attention'); warn.append(icon('alert'), el('span', '', `The page was saved without its PDF. ${saved.pdfError}`)); box.querySelector('.actions').before(warn); }
      else if (saved.pdfSaved) { const ok = el('p', 'inline-note'); ok.append(icon('pdf'), el('span', '', 'PDF attached')); box.querySelector('.actions').before(ok); }
      return box;
    }

    const preview = state.preview, candidate = preview.candidate ?? {}, draft = K.saveDraft(state.draft);
    let typeChanged = () => {};
    const form = el('form', 'save-form'); form.noValidate = true; form.setAttribute('aria-label', 'Source to save');
    const errorBox = el('p', 'form-error'); errorBox.setAttribute('role', 'alert');
    const persist = () => { try { changed(K.saveDraft(draft)); } catch (error) { errorBox.textContent = error.message; } };
    const value = key => draft.patch[key] ?? candidate[key] ?? '';
    const setValue = (key, v) => { if (v === (candidate[key] ?? '')) delete draft.patch[key]; else draft.patch[key] = v; persist(); };

    const pdfUrl = preview.hints?.find(h => h.mediaType === 'application/pdf')?.url;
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
      // A source already in the library can still get this page's full text, the same way a save does.
      if (hit && K.isAcademicType(value('itemType'))) {
        const attach = button('Attach full text', { kind: 'quiet small', icon: 'fullText', onClick: async () => {
          attach.disabled = true;
          try {
            const answer = await send({ keyUi: 'attachFullText', tabId: state.tab.id, url: state.tab.url, workspaceId: state.workspace.id, sourceId: match.sourceId, title: match.title ?? value('title'), ...(pdfUrl ? { pdfUrl } : {}), ...(value('doi') ? { doi: value('doi') } : {}) });
            changed(K.saveDraft(draft), { id: match.sourceId, title: match.title ?? value('title'), capture: answer.capture, attached: true });
          } catch (error) { errorBox.textContent = error.message; attach.disabled = false; }
        } });
        attach.title = 'Find the PDF through this browser, else keep this page, as the source’s full text';
        actions.append(attach);
      }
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
      draft.patch.itemType = v; type.querySelector('svg').replaceWith(icon(K.typeIcon(v))); drawFields(v); typeChanged(v); persist();
    } });
    head.append(type);
    if (!pdfUrl) draft.savePdf = false;
    if (pdfUrl) { const badge = el('span', 'badge'); badge.append(icon('pdf', 12), el('span', '', 'PDF')); badge.title = 'A PDF was found for this page'; head.append(badge); }
    card.append(head);
    const thumbnail = candidate.properties?.mediaMetadata?.thumbnailUrl;
    if (typeof thumbnail === 'string' && /^https:\/\//.test(thumbnail) && ['videoRecording', 'artwork', 'podcast'].includes(chosenType)) {
      const frame = el('div', `thumbnail ${chosenType === 'videoRecording' ? 'wide' : ''}`.trim()); const img = el('img'); img.alt = ''; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => frame.remove()); img.src = thumbnail; frame.append(img);
      if (chosenType === 'videoRecording') { const d = K.duration(candidate.properties?.mediaMetadata?.duration); if (d) frame.append(el('span', 'thumbnail-duration', d)); }
      card.append(frame);
    }

    const title = el('textarea', 'title-input'); title.name = 'title'; title.rows = 1; title.value = value('title'); title.placeholder = 'Title'; title.required = true; title.maxLength = 2000;
    title.setAttribute('aria-label', 'Title'); title.addEventListener('input', () => setValue('title', title.value)); card.append(autosize(title));

    const authorWord = ({ videoRecording: ['Creators', 'Add creator'], podcast: ['Hosts', 'Add host'], computerProgram: ['Authors', 'Add author or owner'] })[chosenType] ?? ['Authors', 'Add author'];
    const authors = tokenField({ values: draft.authors ?? K.creatorNames(candidate), label: authorWord[0], placeholder: authorWord[1], className: 'authors', collapseAfter: 6, onChange: list => { draft.authors = list; persist(); } });
    authors.setAttribute('role', 'group'); authors.setAttribute('aria-label', authorWord[0]); card.append(authors);

    // Each item type shows its own fields (CSL's set for that type, within Key's source fields);
    // anything else the page gave is shown too, and "Add field" reaches the rest.
    const fieldsBox = el('div', 'field-list'); card.append(fieldsBox);
    const media = candidate.properties?.mediaMetadata ?? {};
    function drawFields(type) {
      fieldsBox.replaceChildren();
      const layout = K.saveLayout(type), shown = new Set();
      const row = (label, key) => {
        shown.add(key);
        const r = el('label', 'field-row'); r.append(el('span', 'field-label', label));
        const input = el('input'); input.name = key; input.value = value(key); input.placeholder = key === 'date' ? 'YYYY-MM-DD' : 'Add'; input.maxLength = 2000;
        if (key === 'url') { input.type = 'url'; input.inputMode = 'url'; }
        input.addEventListener('input', () => setValue(key, input.value)); r.append(input);
        if (key === 'date') { const time = K.publishedTime(candidate.properties?.publishedAt); if (time) { const hint = el('span', 'field-hint', time); hint.title = 'Time of publication'; r.append(hint); r.classList.add('with-hint'); } }
        fieldsBox.append(r); return input;
      };
      for (const entry of layout) {
        if (entry === 'vip') {
          const triple = el('div', 'field-row triple');
          for (const [label, key] of [['Volume', 'volume'], ['Issue', 'issue'], ['Pages', 'pages']]) {
            shown.add(key);
            const cell = el('label', 'mini-field'); cell.append(el('span', 'field-label', label));
            const input = el('input'); input.name = key; input.value = value(key); input.maxLength = 200; input.placeholder = '—';
            input.addEventListener('input', () => setValue(key, input.value)); cell.append(input); triple.append(cell);
          }
          fieldsBox.append(triple);
        } else if (entry === 'editors') {
          // A chapter's editors (the book's): their own names, kept apart from the authors.
          const editors = tokenField({ values: draft.editors ?? K.creatorNames(candidate, 'editor'), label: 'Editors', placeholder: 'Add editor', className: 'editors', collapseAfter: 6, onChange: list => { draft.editors = list; persist(); } });
          editors.setAttribute('role', 'group'); editors.setAttribute('aria-label', 'Editors');
          const r = el('div', 'field-row tokens'); r.append(el('span', 'field-label', 'Editors'), editors); fieldsBox.append(r);
        } else if (entry === 'duration') {
          const duration = K.duration(media.duration ?? candidate.durationSeconds);
          if (duration) { const r = el('div', 'field-row readonly'); r.append(el('span', 'field-label', 'Duration'), el('span', 'field-value', duration)); fieldsBox.append(r); }
        } else row(entry[1], entry[0]);
      }
      for (const [key, label] of K.extraFields) if (!shown.has(key) && value(key) && key !== 'url') row(label, key);
      const rest = K.extraFields.filter(([key]) => !shown.has(key));
      if (rest.length) {
        const add = el('label', 'field-row add-field'); add.append(icon('plus', 12));
        const pick = el('select'); pick.setAttribute('aria-label', 'Add a field');
        const first = el('option', '', 'Add field'); first.value = ''; pick.append(first);
        for (const [key, label] of rest) { const o = el('option', '', label); o.value = key; pick.append(o); }
        pick.addEventListener('change', () => { const key = pick.value; if (!key) return; add.remove(); const input = row(K.extraFields.find(f => f[0] === key)[1], key); drawAdd(); input.focus(); });
        add.append(el('span', 'add-label', 'Add field'), pick); fieldsBox.append(add);
        function drawAdd() { const left = K.extraFields.filter(([key]) => !shown.has(key)); if (!left.length) return; for (const o of [...pick.options].slice(1)) if (shown.has(o.value)) o.remove(); pick.value = ''; fieldsBox.append(add); }
      }
    }
    drawFields(chosenType);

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
    // Library or reading list: the reading list is the library's "To read", so a collection still applies.
    const choiceNow = state.captureChoice ?? {};
    // Key's reading list turned off (its plugin): saved to the library, no choice offered.
    const listOn = !state.readingListOff;
    if (!listOn) delete draft.readingList;
    else if (draft.readingList === undefined && choiceNow.readingList) draft.readingList = true;
    const where = el('div', 'segmented save-mode'); where.setAttribute('role', 'radiogroup'); where.setAttribute('aria-label', 'Save to');
    for (const [key, label] of [[false, 'Library'], [true, 'Reading list']]) {
      const option = el('button', 'segment', label); option.type = 'button'; option.setAttribute('role', 'radio'); option.dataset.readingList = String(key);
      option.addEventListener('click', () => { if (key) draft.readingList = true; else delete draft.readingList; drawMode(); labelSubmit(); persist(); void send({ keyUi: 'rememberCapture', tabId: state.tab.id, choice: { readingList: key } }).catch(() => {}); });
      where.append(option);
    }
    where.addEventListener('keydown', e => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); const next = where.querySelector(`[data-reading-list="${String(!draft.readingList)}"]`); next.click(); next.focus(); });
    const drawMode = () => { for (const o of where.children) { const on = o.dataset.readingList === String(!!draft.readingList); o.setAttribute('aria-checked', String(on)); o.tabIndex = on ? 0 : -1; } };
    drawMode(); const headRow = el('div', 'save-to-head'); heading.replaceWith(headRow); headRow.append(heading); if (listOn) headRow.append(where);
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
    // Full text for academic items, a transcript for videos: each a switch, remembered per site.
    const choice = state.captureChoice ?? { fullText: true, transcript: true };
    const captureSwitch = (key, label, detail, glyph) => {
      const toggle = el('label', 'switch-row'); const words = el('span', 'switch-text'); words.append(el('span', '', label), el('span', 'switch-detail', detail));
      const checkbox = el('input', 'switch'); checkbox.type = 'checkbox'; checkbox.name = key; checkbox.setAttribute('role', 'switch');
      checkbox.checked = draft[key] ?? choice[key] ?? true; draft[key] = checkbox.checked;
      checkbox.addEventListener('change', () => { draft[key] = checkbox.checked; persist(); void send({ keyUi: 'rememberCapture', tabId: state.tab.id, choice: { [key]: checkbox.checked } }).catch(() => {}); });
      toggle.append(icon(glyph), words, checkbox); return toggle;
    };
    const captureRows = el('div', 'capture-switches'); destination.append(captureRows);
    function drawSwitches(type) {
      captureRows.replaceChildren();
      if (K.isAcademicType(type)) {
        let host = ''; try { host = new URL(pdfUrl ?? state.tab.url).hostname.replace(/^www\./, ''); } catch {}
        captureRows.append(captureSwitch('fullText', 'Capture full text', `The PDF${host ? ` from ${host}` : ''}, else this page`, 'fullText'));
      } else delete draft.fullText;
      if (K.isVideoType(type)) captureRows.append(captureSwitch('transcript', 'Save transcript', 'Captions from this page, with their language', 'transcript'));
      else delete draft.transcript;
    }
    drawSwitches(chosenType);
    typeChanged = drawSwitches;
    // Plugins' Save-card fields (contributions.js); their values go to the plugin after the save.
    const pluginValues = {}, pluginFields = K.contributions?.createSaveFields({ doc, state, values: pluginValues });
    if (pluginFields) form.append(pluginFields);
    form.append(destination, errorBox);

    const footer = el('div', 'action-bar');
    const submit = button('', { kind: 'primary wide', type: 'submit', shortcut: 'Mod+Enter' });
    function labelSubmit() {
      const name = collectionName(draft.collectionId) ?? state.workspace.name;
      submit.querySelector('.btn-label')?.remove();
      submit.prepend(el('span', 'btn-label', draft.updateId ? 'Update in Key' : draft.readingList ? 'Add to reading list' : `Save to ${name}`));
    }
    labelSubmit(); footer.append(submit); form.append(footer);
    if (state.saveError) errorBox.textContent = state.saveError;
    async function save() {
      if (submit.disabled) return;
      if (!(draft.patch.title ?? candidate.title ?? '').trim()) { errorBox.textContent = 'Add a title before saving.'; title.focus(); return; }
      submit.disabled = true; submit.querySelector('.btn-label').textContent = draft.updateId ? 'Updating…' : 'Saving…'; errorBox.textContent = '';
      const itemType = value('itemType'), sent = K.saveDraft(draft);
      const follows = { fullText: K.isAcademicType(itemType) && sent.fullText === true, transcript: K.isVideoType(itemType) && sent.transcript !== false };
      // With a full text or transcript to follow, the progress lines show at once, the source first.
      if (follows.fullText || follows.transcript) changed(sent, { pending: true, title: value('title'), ...follows, ...(draft.updateId ? { updated: true } : {}), ...(sent.readingList ? { readingList: true } : {}) });
      try {
        const result = await send({ keyUi: 'save', tabId: state.tab.id, url: state.tab.url, workspaceId: state.workspace.id, intent: state.intent, draft: sent, itemType, ...(value('doi') ? { doi: value('doi') } : {}), ...(pdfUrl ? { pdfUrl } : {}) });
        await send({ keyUi: 'rememberTarget', tabId: state.tab.id, target: { workspaceId: state.workspace.id, ...(draft.collectionId ? { collectionId: draft.collectionId } : {}) } }).catch(() => {});
        for (const f of pluginFields?.fields ?? []) {
          const v = pluginValues[`${f.pluginId}/${f.id}`];
          if (v !== undefined && v !== '') void send({ keyUi: 'contribute', tabId: state.tab.id, pluginId: f.pluginId, kind: 'saveField', id: f.id, value: v, sourceId: result?.id, workspaceId: state.workspace.id }).catch(() => {});
        }
        changed(sent, { ...result, ...(draft.updateId ? { updated: true } : {}) });
      } catch (error) {
        if (follows.fullText || follows.transcript) { changed(sent, null, `${error.message} Your edits are kept.`); return; }
        errorBox.textContent = `${error.message} Your edits are kept.`; submit.disabled = false; labelSubmit();
      }
    }
    form.addEventListener('submit', event => { event.preventDefault(); void save(); });
    form.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); void save(); } });
    return form;
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
