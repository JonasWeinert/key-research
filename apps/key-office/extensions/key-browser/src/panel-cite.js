(function (root) {
  const K = root.KeyBrowser ??= {};
  const pinned = ['apa', 'chicago-author-date', 'harvard-cite-them-right', 'modern-language-association', 'ieee', 'vancouver', 'nature'];
  K.citeStyles = (styles, query = '') => {
    const needle = query.trim().toLocaleLowerCase();
    return [...styles].filter(s => !needle || `${s.title} ${s.id}`.toLocaleLowerCase().includes(needle))
      .sort((a,b) => { const rank = s => pinned.includes(s.id) ? pinned.indexOf(s.id) : 100; return rank(a) - rank(b) || a.title.localeCompare(b.title); });
  };
  K.createCiteView = function ({ doc, state, send, changed }) {
    const element = (tag, text, cls) => { const n = doc.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
    const saved = state.citeDraft ?? {}, chosen = new Map((saved.chosen ?? []).map(v => [v.source.id, v]));
    let items = [], active = 0, searchRevision = 0, formatRevision = 0, selectionRevision = 0, initializationRevision = 0, timer, formatTimer, disposed = false, styles = [], targets = {}, preview;
    let workspaceId = saved.workspaceId ?? state.workspace?.id, style = saved.style ?? '', locale = saved.locale ?? '';
    let bibliography = saved.bibliography ?? state.editor?.bibliography ?? '', citeCommand = saved.citeCommand ?? state.editor?.command ?? state.settings?.citeCommand ?? 'cite', docsMode = saved.docsMode ?? 'citation';
    const form = element('form', '', 'cite-form');
    const query = element('input'); query.type = 'search'; query.placeholder = 'Search your library'; query.value = saved.query ?? state.editor?.query ?? state.saved?.title ?? '';
    query.setAttribute('aria-label', 'Search library sources'); query.setAttribute('role', 'combobox'); query.setAttribute('aria-controls', 'cite-results'); query.setAttribute('aria-expanded', 'true'); query.autocomplete = 'off';
    const results = element('div', '', 'cite-results'); results.id = 'cite-results'; results.role = 'listbox'; results.setAttribute('aria-label', 'Library sources'); results.setAttribute('aria-multiselectable', 'true');
    const status = element('p', '', 'detail'); status.role = 'status'; const selected = element('section', '', 'cite-selected');
    const preferences = element('details', '', 'metadata-details'); preferences.append(element('summary', 'Style & language'));
    const styleSearch = element('input'); styleSearch.type = 'search'; styleSearch.placeholder = 'Find a citation style'; styleSearch.setAttribute('aria-label', 'Find a citation style');
    const styleSelect = element('select'); styleSelect.setAttribute('aria-label', 'Citation style'); styleSelect.size = 5;
    const localeSelect = element('select'); localeSelect.setAttribute('aria-label', 'Citation language');
    const defaultLocale = element('option', 'Style default'); defaultLocale.value = ''; localeSelect.append(defaultLocale);
    const workspaceSelect = element('select'); workspaceSelect.setAttribute('aria-label', 'Citation library');
    const previewBox = element('div', '', 'citation-preview'); previewBox.setAttribute('aria-label', 'Formatted citation'); previewBox.append(element('p', 'Choose sources to preview their citation.', 'detail'));
    const error = element('p', '', 'form-error'); error.role = 'alert';
    const insert = element('button', 'Insert citation', 'primary'); insert.type = 'submit'; insert.disabled = true;
    const copy = element('button', 'Copy', 'quiet'); copy.type = 'button'; copy.disabled = true;
    const actions = element('div', '', 'cite-actions'); actions.append(copy, insert);
    preferences.append(styleSearch, styleSelect, localeSelect);
    const serviceSettings = () => ({ ...(state.settings ?? {}), ...(state.editor?.overleaf ? { plainFormat: 'latex', citeCommand, bibliography } : {}), ...(state.editor?.kind === 'google-docs' ? { docsMode } : {}) });
    const serviceChoice = (label, choices, current, change) => {
      const wrapper = element('label', '', 'edit-field'); wrapper.append(element('span', label)); const select = element('select'); select.setAttribute('aria-label',label);
      for (const [value,label] of choices) { const option = element('option',label); option.value=value; select.append(option); }
      select.value = current; select.onchange = () => { change(select.value); persist(); }; wrapper.append(select); preferences.append(wrapper);
    };
    if (state.editor?.overleaf) {
      serviceChoice('Cite command', ['cite','citep','citet','parencite','textcite','autocite'].map(c=>[c,`\\${c}{…}`]), citeCommand, value=>{citeCommand=value;});
      serviceChoice('Overleaf bibliography', state.editor.overleaf.files?.length ? state.editor.overleaf.files.map(f=>[f,f]) : [['','No .bib file — copy BibTeX']], bibliography || state.editor.overleaf.files?.[0] || '', value=>{bibliography=value;});
      if (!bibliography) bibliography=state.editor.overleaf.files?.[0] ?? '';
    }
    if (state.editor?.kind === 'google-docs') serviceChoice('Insert into Google Docs', [['citation','Linked citation'],['bibliography','Reference list at cursor']], docsMode, value=>{docsMode=value;});

    form.append(workspaceSelect, query, results, status, selected, preferences, previewBox, error, actions, element('p', '↑ ↓ navigate · Enter select · ⌘ / Ctrl + Enter insert', 'shortcut-help'));
    const persist = () => { ++selectionRevision; changed({ workspaceId, query: query.value, chosen: [...chosen.values()], style, locale, bibliography, citeCommand, docsMode }); };
    const wanted = () => [...chosen.values()].map(v => ({ id: v.source.id, ...v.options }));
    function drawResults() {
      results.replaceChildren();
      items.forEach((item, i) => {
        const row = element('button', '', 'cite-result'); row.type = 'button'; row.role = 'option'; row.id = `cite-source-${i}`;
        row.setAttribute('aria-selected', String(chosen.has(item.id))); row.dataset.active = String(i === active);
        row.append(element('span', item.title || 'Untitled source', 'result-title'));
        const authors = (item.creators ?? []).map(v => v.family || v.literal || '').filter(Boolean).join(', ');
        const collections = (item.collections ?? []).map(id => targets.collections?.find(c => c.id === id)?.name).filter(Boolean).join(', ');
        row.append(element('span', [authors, item.year, collections].filter(Boolean).join(' · '), 'detail'));
        row.onclick = () => { active = i; toggle(); }; results.append(row);
      });
      if (items[active]) query.setAttribute('aria-activedescendant', `cite-source-${active}`); else query.removeAttribute('aria-activedescendant');
      results.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
      insert.disabled = !chosen.size; copy.disabled = !preview;
    }
    function drawSelected() {
      selected.replaceChildren();
      if (!chosen.size) return;
      selected.append(element('h2', `${chosen.size} ${chosen.size === 1 ? 'source' : 'sources'} in this citation`));
      for (const [id, value] of chosen) {
        const group = element('div', '', 'citation-item'); group.role = 'group'; group.setAttribute('aria-label', `Options for ${value.source.title || 'Untitled source'}`); const heading = element('div', '', 'citation-item-title'); heading.append(element('span', value.source.title || 'Untitled'));
        const remove = element('button', '×', 'quiet'); remove.type = 'button'; remove.setAttribute('aria-label', `Remove ${value.source.title}`); remove.onclick = () => { chosen.delete(id); updateSelection(); }; heading.append(remove); group.append(heading);
        const fields = element('div', '', 'field-grid');
        for (const [name, label] of [['locator','Page or locator'], ['prefix','Prefix'], ['suffix','Suffix']]) {
          const wrap = element('label', '', 'edit-field'); wrap.append(element('span', label)); const input = element('input'); input.value = value.options[name] ?? ''; input.maxLength = 500; input.dataset.citeOption = name;
          input.oninput = () => { value.options[name] = input.value; if (name === 'locator') value.options.label = 'page'; persist(); scheduleFormat(); }; wrap.append(input); fields.append(wrap);
        }
        const suppress = element('label', '', 'check-field'); const checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.checked = value.options.suppressAuthor === true;
        checkbox.onchange = () => { value.options.suppressAuthor = checkbox.checked; persist(); scheduleFormat(); }; suppress.append(checkbox, element('span', 'Suppress author')); group.append(fields, suppress); selected.append(group);
      }
    }
    function updateSelection() { preview = undefined; ++formatRevision; drawResults(); drawSelected(); persist(); scheduleFormat(); }
    function toggle() {
      const source = items[active]; if (!source) return;
      if (chosen.has(source.id)) chosen.delete(source.id); else if (chosen.size < 64) chosen.set(source.id, { source, options: {} }); else { error.textContent = 'A citation group can contain up to 64 sources.'; return; }
      updateSelection();
    }
    async function search() {
      const request = ++searchRevision; results.setAttribute('aria-busy', 'true'); status.textContent = 'Searching your library…';
      try {
        const result = await send({ keyUi: 'search', workspaceId, query: query.value.slice(0,500) });
        if (disposed || request !== searchRevision) return;
        workspaceId = result.workspace.id; items = result.items; active = 0; drawResults(); status.textContent = items.length ? '' : 'No matching sources. Try a title, author or identifier.';
      } catch (e) { if (!disposed && request === searchRevision) { items = []; drawResults(); status.textContent = `${e.message} Retry your search when Key is available.`; } }
      finally { if (request === searchRevision) results.setAttribute('aria-busy', 'false'); }
    }
    async function format() {
      const request = ++formatRevision; if (!chosen.size) { previewBox.textContent = 'Choose sources to preview their citation.'; return; }
      previewBox.setAttribute('aria-busy', 'true');
      try {
        const result = await send({ keyUi: 'cite', workspaceId, items: wanted(), ...(style ? { style } : {}), ...(locale ? { locale } : {}) });
        if (disposed || request !== formatRevision) return;
        result.href = K.citationHref(result); preview = result; previewBox.textContent = result.text; copy.disabled = false;
      } catch (e) { if (!disposed && request === formatRevision) { preview = undefined; previewBox.textContent = 'Citation preview is unavailable.'; error.textContent = e.message; } }
      finally { if (request === formatRevision) previewBox.setAttribute('aria-busy','false'); }
    }
    function scheduleFormat() { clearTimeout(formatTimer); ++formatRevision; if (!chosen.size) { preview = undefined; previewBox.textContent = 'Choose sources to preview their citation.'; copy.disabled = true; } else formatTimer = setTimeout(() => void format(), 120); }
    function drawStyles() {
      styleSelect.replaceChildren(); const automatic = element('option', 'Library default'); automatic.value = ''; styleSelect.append(automatic);
      const shown = K.citeStyles(styles, styleSearch.value).slice(0,300);
      if (style && !shown.some(s => s.id === style)) { const current = styles.find(s => s.id === style); if (current) shown.unshift(current); }
      for (const s of shown) { const option = element('option', s.title); option.value = s.id; styleSelect.append(option); } styleSelect.value = style;
    }
    async function initialize() {
      const initialization = ++initializationRevision;
      try {
        const [styleData, destinations] = await Promise.all([send({ keyUi: 'styles', workspaceId }), send({ keyUi: 'targets', workspaceId })]);
        if (disposed || initialization !== initializationRevision) return; styles = styleData.styles ?? []; targets = destinations; drawStyles();
        workspaceSelect.replaceChildren(); for (const w of targets.workspaces ?? [state.workspace]) { const option = element('option', w.name); option.value = w.id; workspaceSelect.append(option); } workspaceSelect.value = workspaceId;
        localeSelect.replaceChildren(defaultLocale);
        for (const l of styleData.locales ?? []) { const option = element('option', l.name); option.value = l.code; localeSelect.append(option); } localeSelect.value = locale;
        await search(); if (chosen.size) scheduleFormat();
      } catch (e) { if (!disposed) { status.textContent = `${e.message} Open Key and retry.`; } }
    }
    query.oninput = event => { if (event.isComposing) return; persist(); clearTimeout(timer); ++searchRevision; timer = setTimeout(() => void search(),120); };
    query.oncompositionend = () => { persist(); clearTimeout(timer); ++searchRevision; timer = setTimeout(() => void search(),120); };
    query.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); active = Math.max(0,Math.min(items.length-1,active+(event.key==='ArrowDown'?1:-1))); drawResults(); }
      else if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) { event.preventDefault(); toggle(); }
    };
    form.onkeydown = event => { if (event.isComposing) return; if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void submit(); } else if (event.key === 'Enter' && event.target.dataset?.citeOption) event.preventDefault(); };
    styleSearch.oninput = drawStyles;
    styleSelect.onchange = () => { style = styleSelect.value; persist(); scheduleFormat(); };
    localeSelect.onchange = () => { locale = localeSelect.value; persist(); scheduleFormat(); };
    workspaceSelect.onchange = () => { ++searchRevision; workspaceId = workspaceSelect.value; chosen.clear(); items = []; preview = undefined; updateSelection(); void initialize(); };
    async function submit() {
      if (!chosen.size || insert.disabled) return;
      insert.disabled = true; error.textContent = ''; const selection = selectionRevision;
      try {
        const citation = await send({ keyUi: 'cite', workspaceId, items: wanted(), ...(style ? { style } : {}), ...(locale ? { locale } : {}) });
        if (disposed) return; if (selection !== selectionRevision) throw Error('Selected citations changed. Insert again.');
        citation.href = K.citationHref(citation);
        const result = await send({ keyUi: 'panelInsert', tabId: state.tab.id, url: state.tab.url, citation, settings: serviceSettings() });
        status.textContent = result?.notice || 'Citation inserted';
      } catch (e) { error.textContent = `${e.message} Your selected sources are kept. Place the cursor again or copy the citation.`; }
      finally { insert.disabled = !chosen.size; }
    }
    form.onsubmit = event => { event.preventDefault(); void submit(); };
    copy.onclick = async () => {
      try { if (!preview) await format(); if (!preview) return; const a = element('a', preview.text); a.href = preview.href;
        const clipboard = doc.defaultView.navigator.clipboard, Item = doc.defaultView.ClipboardItem;
        if (clipboard.write && Item) await clipboard.write([new Item({ 'text/html': new Blob([a.outerHTML],{type:'text/html'}), 'text/plain': new Blob([preview.text],{type:'text/plain'}) })]); else await clipboard.writeText(`${preview.text} ${preview.href}`);
        status.textContent = 'Citation copied';
      } catch { error.textContent = 'Clipboard access was refused. Use Insert citation after placing the cursor in your document.'; }
    };
    form.dispose = () => { disposed = true; ++searchRevision; ++formatRevision; clearTimeout(timer); clearTimeout(formatTimer); };
    void initialize(); return form;
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
