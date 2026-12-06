/* Cite: search the library, build one citation group, preview it in Rust's formatting and
 * insert it at the editor's saved cursor. */
(function (root) {
  const K = root.KeyBrowser ??= {};
  K.pinnedStyles = ['apa', 'chicago-author-date', 'harvard-cite-them-right', 'modern-language-association', 'ieee', 'vancouver', 'nature'];
  K.citeStyles = (styles, query = '') => {
    const needle = query.trim().toLocaleLowerCase(), pinned = K.pinnedStyles;
    return [...styles].filter(s => !needle || `${s.title} ${s.id}`.toLocaleLowerCase().includes(needle))
      .sort((a, b) => { const rank = s => pinned.includes(s.id) ? pinned.indexOf(s.id) : 100; return rank(a) - rank(b) || a.title.localeCompare(b.title); });
  };
  K.serviceName = kind => ({ overleaf: 'Overleaf', 'google-docs': 'Google Docs', cm6: 'the code editor', cm5: 'the code editor', monaco: 'the code editor', ace: 'the code editor', text: 'the text field', richtext: 'the editor' })[kind] ?? 'the editor';
  /** Settings the page adapters need for this document: LaTeX command and .bib file, Docs mode. */
  K.serviceSettings = (state, documentSettings = state.documentSettings ?? {}) => ({
    ...(state.settings ?? {}),
    ...(state.editor?.overleaf ? { plainFormat: 'latex', citeCommand: documentSettings.citeCommand ?? state.editor.command ?? state.settings?.citeCommand ?? 'cite', bibliography: documentSettings.bibliography ?? state.editor.bibliography ?? state.editor.overleaf.files?.[0] ?? '' } : {}),
  });
  const LABELS = [['page', 'Page'], ['chapter', 'Chapter'], ['section', 'Section'], ['paragraph', 'Paragraph'], ['figure', 'Figure'], ['table', 'Table'], ['line', 'Line'], ['note', 'Note']];
  K.createCiteView = function ({ doc, state, send, changed, notice = () => {} }) {
    const ui = K.panelKit(doc), { el, button, icon, disclosure } = ui;
    const saved = state.citeDraft ?? {}, chosen = new Map((saved.chosen ?? []).map(v => [v.source.id, { source: v.source, options: { ...(v.options ?? {}) } }]));
    const settings = state.documentSettings ?? {};
    let items = [], active = 0, searchRevision = 0, formatRevision = 0, selectionRevision = 0, timer, formatTimer, disposed = false, styles = [], locales = [], collections = [], preview, defaults = {};
    let style = saved.style ?? settings.style ?? '', locale = saved.locale ?? settings.locale ?? '';
    const workspaceId = state.workspace?.id;
    const form = el('form', 'cite-form'); form.noValidate = true; form.setAttribute('aria-label', 'Cite from your library');

    // Where the citation goes.
    const target = el('div', 'editor-strip');
    const editor = state.editor;
    if (editor && editor.kind !== 'unsupported') {
      target.append(icon(editor.overleaf ? 'overleaf' : editor.kind === 'google-docs' ? 'document' : 'cursor'), el('span', '', `Inserts at your cursor in ${K.serviceName(editor.overleaf ? 'overleaf' : editor.kind)}`));
      if (editor.overleaf) target.append(el('code', 'command-chip', `\\${K.serviceSettings(state).citeCommand}{…}`));
    } else {
      target.dataset.tone = 'attention';
      target.append(icon('cursor'), el('span', '', editor?.reason ? `${editor.reason}. Key will copy the citation instead.` : 'Click in your document where the citation goes, then insert.'));
    }

    const searchBox = el('div', 'search-field'); searchBox.append(icon('search'));
    const query = el('input'); query.type = 'search'; query.placeholder = 'Search title, author, DOI, key or tag:…'; query.value = saved.query ?? state.editor?.query ?? '';
    query.setAttribute('aria-label', 'Search library sources'); query.setAttribute('role', 'combobox'); query.setAttribute('aria-controls', 'cite-results'); query.setAttribute('aria-expanded', 'true'); query.setAttribute('aria-autocomplete', 'list'); query.autocomplete = 'off'; query.spellcheck = false;
    searchBox.append(query);
    const results = el('div', 'result-list'); results.id = 'cite-results'; results.setAttribute('role', 'listbox'); results.setAttribute('aria-label', 'Library sources'); results.setAttribute('aria-multiselectable', 'true');
    const status = el('p', 'list-status'); status.setAttribute('role', 'status');
    const group = el('section', 'citation-group'); group.setAttribute('aria-label', 'Citation');
    const outcome = el('p', 'outcome'); outcome.setAttribute('role', 'status'); outcome.hidden = true;
    const error = el('p', 'form-error'); error.setAttribute('role', 'alert');
    const copy = button('Copy', { icon: 'save', onClick: () => void copyCitation() }); copy.disabled = true; copy.querySelector('svg').replaceWith(icon('document'));
    const insert = button('Insert', { kind: 'primary grow', type: 'submit', shortcut: 'Mod+Enter' }); insert.disabled = true;
    const footer = el('div', 'action-bar'); footer.append(copy, insert);
    // The selected sources as chips above the search: in citation order, draggable, each with ×.
    const chipRow = el('div', 'chosen-row'); chipRow.setAttribute('role', 'list'); chipRow.setAttribute('aria-label', 'Selected sources, in citation order');
    // Where the citation goes, the selection and the search stay at the top while results scroll.
    const head = el('div', 'view-head'); head.append(target, chipRow, searchBox);
    form.append(head, results, status, group, outcome, error, footer);

    const persist = () => { ++selectionRevision; changed({ query: query.value, chosen: [...chosen.values()], style, locale }); };
    const wanted = () => [...chosen.values()].map(v => ({ id: v.source.id, ...Object.fromEntries(Object.entries(v.options).filter(([, x]) => x !== '' && x !== false && x !== undefined)) }));
    const familyOf = item => { const c = (item.creators ?? [])[0]; return c?.family || c?.literal || c?.given || ''; };
    /** "Jumper 2021", "Jumper et al. 2021": the chip's short name. */
    const shortName = item => { const n = (item.creators ?? []).length, family = familyOf(item); return [family ? `${family}${n > 2 ? ' et al.' : n === 2 ? ` & ${item.creators[1].family || item.creators[1].literal || ''}` : ''}` : '', item.year].filter(Boolean).join(' ') || (item.title ?? 'Untitled').slice(0, 24); };
    const plainText = html => { const t = doc.createElement('template'); t.innerHTML = String(html ?? ''); return t.content.textContent.replace(/\s+/g, ' ').trim(); };
    let dragging;
    function drawChips() {
      chipRow.replaceChildren(); chipRow.hidden = !chosen.size;
      const order = [...chosen.keys()];
      for (const [id, value] of chosen) {
        const chip = el('span', 'chosen-chip'); chip.setAttribute('role', 'listitem'); chip.draggable = true; chip.dataset.id = id; chip.title = value.source.title || '';
        const open = el('button', 'chosen-name', shortName(value.source)); open.type = 'button';
        open.setAttribute('aria-label', `${shortName(value.source)}: ${value.source.title || 'source'}. Options; Alt and arrow keys move it`);
        if (['locator', 'prefix', 'suffix'].some(k => value.options[k]) || value.options.suppressAuthor) chip.classList.add('has-options');
        open.addEventListener('click', () => openOptions(id));
        open.addEventListener('keydown', event => {
          if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault(); move(id, order.indexOf(id) + (event.key === 'ArrowRight' ? 1 : -1));
          [...chipRow.querySelectorAll('.chosen-chip')].find(c => c.dataset.id === id)?.querySelector('.chosen-name')?.focus();
        });
        const remove = button('', { kind: 'chosen-remove', icon: 'close', title: `Remove ${shortName(value.source)}`, onClick: () => { chosen.delete(id); updateSelection(); query.focus(); } });
        remove.querySelector('svg').setAttribute('width', '10'); remove.querySelector('svg').setAttribute('height', '10');
        chip.append(open, remove);
        chip.addEventListener('dragstart', event => { dragging = id; chip.classList.add('dragging'); event.dataTransfer?.setData('text/plain', id); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; });
        chip.addEventListener('dragend', () => { dragging = undefined; chip.classList.remove('dragging'); });
        chip.addEventListener('dragover', event => { if (dragging && dragging !== id) { event.preventDefault(); chip.classList.add('drop'); } });
        chip.addEventListener('dragleave', () => chip.classList.remove('drop'));
        chip.addEventListener('drop', event => { event.preventDefault(); chip.classList.remove('drop'); if (dragging && dragging !== id) move(dragging, order.indexOf(id)); });
        chipRow.append(chip);
      }
      if (chosen.size) chipRow.append(button('Clear', { kind: 'quiet small chosen-clear', onClick: () => { chosen.clear(); updateSelection(); query.focus(); } }));
    }
    /** Moves a chosen source to a place in the citation group; the order is the citation's. */
    function move(id, to) {
      const entries = [...chosen.entries()], from = entries.findIndex(([k]) => k === id);
      if (from < 0) return; to = Math.max(0, Math.min(entries.length - 1, to)); if (to === from) return;
      const [entry] = entries.splice(from, 1); entries.splice(to, 0, entry);
      chosen.clear(); for (const [k, v] of entries) chosen.set(k, v);
      updateSelection();
    }
    function openOptions(id) {
      const part = [...group.querySelectorAll('.cited-item')].find(n => n.dataset.id === id); if (!part) return;
      for (const other of group.querySelectorAll('.cited-item')) if (other !== part) other.open = false;
      part.open = true; part.scrollIntoView?.({ block: 'nearest' }); part.querySelector('[data-cite-option="locator"]')?.focus();
    }
    const authorsOf = item => { const names = (item.creators ?? []).map(v => v.family || v.literal || v.given || '').filter(Boolean); return names.length > 2 ? `${names[0]} et al.` : names.join(' & '); };

    function drawResults() {
      results.replaceChildren();
      items.forEach((item, i) => {
        const row = el('div', 'result'); row.setAttribute('role', 'option'); row.id = `cite-source-${i}`;
        const selected = chosen.has(item.id); row.setAttribute('aria-selected', String(selected)); row.dataset.active = String(i === active);
        const mark = el('span', 'select-mark'); if (selected) mark.append(icon('check', 12));
        const text = el('span', 'result-text'); text.append(el('span', 'result-title', item.title || 'Untitled source'));
        const meta = el('span', 'result-meta'); const who = authorsOf(item);
        if (who) meta.append(el('span', '', who)); if (item.year) meta.append(el('span', '', String(item.year)));
        const where = (item.collections ?? []).map(id => collections.find(c => c.id === id)?.name).filter(Boolean)[0];
        if (where) { const c = el('span', 'result-collection'); c.append(icon('folder', 12), el('span', '', where)); meta.append(c); }
        text.append(meta);
        // Where a passage or a note matched, its words, so the match is plain to see.
        if (item.match?.context) { const context = el('span', 'result-context', plainText(item.match.context)); context.title = item.match.via === 'meaning' ? 'Matched by meaning' : 'Matched in the text'; text.append(context); }
        row.append(mark, text);
        row.addEventListener('mousedown', e => e.preventDefault());
        row.addEventListener('click', () => { active = i; toggle(); query.focus(); });
        results.append(row);
      });
      if (items[active]) query.setAttribute('aria-activedescendant', `cite-source-${active}`); else query.removeAttribute('aria-activedescendant');
      results.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
      insert.disabled = !chosen.size; copy.disabled = !chosen.size;
      insert.querySelector('.btn-label').textContent = chosen.size > 1 ? `Insert ${chosen.size}` : 'Insert';
    }
    function optionField(value, name, label, { placeholder = '', className = '' } = {}) {
      const wrap = el('label', `mini-field ${className}`.trim()); wrap.append(el('span', 'field-label', label));
      const input = el('input'); input.value = value.options[name] ?? ''; input.maxLength = 500; input.placeholder = placeholder; input.dataset.citeOption = name;
      input.addEventListener('input', () => { value.options[name] = input.value; if (name === 'locator' && !value.options.label) value.options.label = 'page'; persist(); scheduleFormat(); });
      wrap.append(input); return wrap;
    }
    function drawGroup() {
      group.replaceChildren(); group.hidden = !chosen.size;
      if (!chosen.size) return;
      const head = el('div', 'group-head'); head.append(el('h2', 'section-title', chosen.size === 1 ? 'Citation' : `Citation · ${chosen.size} sources`));
      group.append(head); // Clear is on the chip row above the search.
      for (const [id, value] of chosen) {
        const has = ['locator', 'prefix', 'suffix'].some(k => value.options[k]) || value.options.suppressAuthor;
        const short = [authorsOf(value.source), value.source.year].filter(Boolean).join(', ');
        const part = disclosure(short || value.source.title || 'Untitled source', { open: has, className: 'cited-item', meta: short ? value.source.title : '' }); part.dataset.id = id;
        part.querySelector('summary').append(button('', { kind: 'icon small', icon: 'close', title: `Remove ${value.source.title || 'source'}`, onClick: event => { event.preventDefault(); chosen.delete(id); updateSelection(); } }));
        const fields = el('div', 'option-grid');
        const label = el('label', 'mini-field'); label.append(el('span', 'field-label', 'Locator'));
        const kind = ui.select({ label: 'Locator type', options: LABELS, value: value.options.label ?? 'page', onChange: v => { value.options.label = v; persist(); scheduleFormat(); } });
        const locatorRow = el('span', 'locator'); locatorRow.append(kind);
        const locator = optionField(value, 'locator', 'Locator', { placeholder: '12–14' }).querySelector('input'); locator.setAttribute('aria-label', 'Locator'); locatorRow.append(locator);
        label.append(locatorRow); fields.append(label, optionField(value, 'prefix', 'Prefix', { placeholder: 'see' }), optionField(value, 'suffix', 'Suffix', { placeholder: 'emphasis added' }));
        const suppress = el('label', 'check-row'); const box = el('input'); box.type = 'checkbox'; box.checked = value.options.suppressAuthor === true;
        box.addEventListener('change', () => { value.options.suppressAuthor = box.checked; persist(); scheduleFormat(); }); suppress.append(box, el('span', '', 'Omit author'));
        fields.append(suppress); part.append(fields); group.append(part);
      }
      const card = el('div', 'preview-card'); card.setAttribute('aria-label', 'Formatted citation');
      const text = el('p', 'preview-text', preview?.text ?? ''); text.setAttribute('aria-live', 'polite'); if (!preview) text.append(el('span', 'skeleton inline'));
      const chips = el('div', 'preview-chips');
      chips.append(styleButton(), localeChip()); card.append(text, chips); group.append(card, stylePanel);
    }
    // Style picker: the pinned styles first, then a search across every installed CSL style.
    const stylePanel = el('div', 'style-panel'); stylePanel.hidden = true;
    const styleSearch = el('input'); styleSearch.type = 'search'; styleSearch.placeholder = 'Search all citation styles'; styleSearch.setAttribute('aria-label', 'Search citation styles');
    const styleList = el('div', 'style-list'); styleList.setAttribute('role', 'listbox'); styleList.setAttribute('aria-label', 'Citation styles');
    stylePanel.append(styleSearch, styleList); styleSearch.addEventListener('input', drawStyles);
    styleSearch.addEventListener('keydown', e => { if (e.key === 'Escape') { stylePanel.hidden = true; } if (e.key === 'ArrowDown') { e.preventDefault(); styleList.querySelector('button')?.focus(); } });
    styleList.addEventListener('keydown', e => { const all = [...styleList.querySelectorAll('button')], i = all.indexOf(doc.activeElement); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); (all[i + (e.key === 'ArrowDown' ? 1 : -1)] ?? styleSearch).focus(); } if (e.key === 'Escape') stylePanel.hidden = true; });
    const styleTitle = id => styles.find(s => s.id === id)?.title ?? (id || 'Library default');
    function styleButton() {
      const b = button(styleTitle(style || defaults.style), { kind: 'chip', icon: 'quote', onClick: () => { stylePanel.hidden = !stylePanel.hidden; b.setAttribute('aria-expanded', String(!stylePanel.hidden)); if (!stylePanel.hidden) { drawStyles(); styleSearch.focus(); } } });
      b.append(icon('chevronDown', 12)); b.setAttribute('aria-expanded', String(!stylePanel.hidden)); b.title = 'Citation style'; return b;
    }
    function localeChip() {
      const options = [['', 'Style language'], ...locales.map(l => [l.code, l.name])];
      return ui.chipSelect({ label: 'Citation language', icon: 'globe', options, value: locale, className: 'chip', onChange: v => { locale = v; persist(); scheduleFormat(); } });
    }
    function drawStyles() {
      styleList.replaceChildren();
      const all = K.citeStyles(styles, styleSearch.value), pinned = styleSearch.value.trim() ? [] : all.filter(s => K.pinnedStyles.includes(s.id));
      const rest = all.filter(s => !pinned.includes(s)).slice(0, 200);
      const add = s => {
        const o = el('button', 'style-option'); o.type = 'button'; o.setAttribute('role', 'option'); o.setAttribute('aria-selected', String((style || defaults.style) === s.id));
        o.append(el('span', '', s.title)); if ((style || defaults.style) === s.id) o.append(icon('check'));
        o.addEventListener('click', () => { style = s.id; stylePanel.hidden = true; persist(); scheduleFormat(); drawGroup(); });
        styleList.append(o);
      };
      if (pinned.length) { styleList.append(el('p', 'list-heading', 'Common')); pinned.forEach(add); styleList.append(el('p', 'list-heading', 'All styles')); }
      rest.forEach(add);
      if (!all.length) styleList.append(el('p', 'empty-line', 'No style matches. Install more styles in Key’s settings.'));
    }
    function updateSelection() { preview = undefined; ++formatRevision; drawResults(); drawChips(); drawGroup(); persist(); scheduleFormat(); }
    /** After a confirmed insertion: a clean slate for the next citation. */
    function ready() { chosen.clear(); query.value = ''; updateSelection(); clearTimeout(timer); void search(); query.focus(); }
    function toggle() {
      const source = items[active]; if (!source) return; error.textContent = '';
      if (chosen.has(source.id)) chosen.delete(source.id);
      else if (chosen.size < 64) chosen.set(source.id, { source, options: {} });
      else { error.textContent = 'A citation can group up to 64 sources.'; return; }
      updateSelection();
    }
    async function search() {
      const request = ++searchRevision; results.setAttribute('aria-busy', 'true');
      if (!items.length) { results.replaceChildren(ui.skeleton(['row', 'row', 'row'])); }
      try {
        const result = await send({ keyUi: 'search', workspaceId, query: query.value.slice(0, 500) });
        if (disposed || request !== searchRevision) return;
        items = result.items ?? []; active = 0; drawResults();
        // Filters typed as in Key's search field ("tag:thesis year:2015..2020") are applied by
        // Key; the answer says which, in words, above the results.
        const filtered = typeof result.filters === 'string' && result.filters ? result.filters.slice(0, 300) : '';
        status.textContent = items.length ? (filtered || (query.value.trim() ? '' : 'Recently added')) : filtered ? `${filtered}. Nothing matches.` : query.value.trim() ? 'Nothing in your library matches. Try a title, an author, a DOI or a filter like tag:thesis.' : 'Your library is empty. Save a page first.';
        status.dataset.kind = items.length ? 'heading' : 'empty';
        if (items.length && (filtered || !query.value.trim())) results.before(status); else results.after(status);
      } catch (e) { if (!disposed && request === searchRevision) { items = []; drawResults(); status.dataset.kind = 'empty'; status.textContent = `${e.message} Try again when Key is open.`; } }
      finally { if (request === searchRevision) results.setAttribute('aria-busy', 'false'); }
    }
    async function format() {
      const request = ++formatRevision; if (!chosen.size) return;
      try {
        const result = await send({ keyUi: 'cite', workspaceId, items: wanted(), ...(style ? { style } : {}), ...(locale ? { locale } : {}) });
        if (disposed || request !== formatRevision) return;
        result.href = K.citationHref(result); preview = result; drawGroup();
      } catch (e) { if (!disposed && request === formatRevision) { preview = undefined; error.textContent = e.message; drawGroup(); group.querySelector('.preview-text').textContent = 'Preview unavailable'; } }
    }
    function scheduleFormat() { clearTimeout(formatTimer); ++formatRevision; if (chosen.size) formatTimer = setTimeout(() => void format(), 120); }
    async function initialize() {
      try {
        const [styleData, destinations] = await Promise.all([send({ keyUi: 'styles', workspaceId }), send({ keyUi: 'targets', workspaceId }).catch(() => ({}))]);
        if (disposed) return;
        styles = styleData.styles ?? []; locales = styleData.locales ?? []; defaults = { style: styleData.style, locale: styleData.locale }; collections = destinations.collections ?? [];
        drawGroup(); await search(); if (chosen.size) scheduleFormat();
      } catch (e) { if (!disposed) { status.dataset.kind = 'empty'; status.textContent = `${e.message} Open Key and try again.`; } }
    }
    query.addEventListener('input', event => { if (event.isComposing) return; persist(); clearTimeout(timer); ++searchRevision; timer = setTimeout(() => void search(), 120); });
    query.addEventListener('compositionend', () => { persist(); clearTimeout(timer); ++searchRevision; timer = setTimeout(() => void search(), 120); });
    query.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); active = Math.max(0, Math.min(items.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))); drawResults(); }
      else if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) { event.preventDefault(); toggle(); }
      // Backspace in an empty search takes the last chosen source off.
      else if (event.key === 'Backspace' && !query.value && chosen.size) { event.preventDefault(); chosen.delete([...chosen.keys()].at(-1)); updateSelection(); }
    });
    form.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void submit(); }
      else if (event.key === 'Enter' && event.target.dataset?.citeOption) event.preventDefault();
    });
    function report(text, tone) { outcome.hidden = !text; outcome.dataset.tone = tone; outcome.replaceChildren(icon(tone === 'success' ? 'checkCircle' : tone === 'pending' ? 'refresh' : 'alert'), el('span', '', text)); }
    // Docs confirms a paste later, from its own export of the document.
    form.documentEvent = event => { if (event.op !== 'insert' || outcome.dataset.tone !== 'pending') return; if (event.keyDocumentEvent === 'confirmed') { report('Google Docs shows the citation.', 'success'); ready(); } else report('Google Docs did not show the citation. Click in the document and insert again, or use Copy.', 'attention'); };
    async function submit() {
      if (!chosen.size || insert.disabled) return;
      insert.disabled = true; error.textContent = ''; report('');
      const selection = selectionRevision;
      try {
        const citation = await send({ keyUi: 'cite', workspaceId, items: wanted(), ...(style ? { style } : {}), ...(locale ? { locale } : {}) });
        if (disposed) return; if (selection !== selectionRevision) throw Error('The selected sources changed. Insert again.');
        citation.href = K.citationHref(citation);
        const result = await send({ keyUi: 'page', op: 'insert', tabId: state.tab.id, url: state.tab.url, args: { citation, settings: K.serviceSettings(state) } });
        if (result.fallback) report(result.notice || 'The editor refused the citation. It is on the clipboard; paste it.', 'attention');
        else if (result.confirming) report(result.notice || 'Sent to Google Docs. Key is checking that the citation appears.', 'pending');
        else { report(result.notice || 'Citation inserted', 'success'); notice(''); ready(); }
      } catch (e) { error.textContent = `${e.message} Your sources are kept; you can also copy the citation.`; }
      finally { if (!disposed) insert.disabled = !chosen.size; }
    }
    async function copyCitation() {
      try {
        if (!preview) await format(); if (!preview) return;
        // One link per work, as Key wrote them, when it did; else the citation's one link.
        const written = K.citationWritten(preview), a = el('a', '', preview.text); a.href = preview.href;
        const clipboard = doc.defaultView.navigator.clipboard, Item = doc.defaultView.ClipboardItem;
        if (clipboard.write && Item) await clipboard.write([new Item({ 'text/html': new Blob([written ? written.html : a.outerHTML], { type: 'text/html' }), 'text/plain': new Blob([preview.text], { type: 'text/plain' }) })]);
        else await clipboard.writeText(`${preview.text} ${preview.href}`);
        report('Citation copied with its Key link', 'success');
      } catch { error.textContent = 'The browser refused clipboard access. Use Insert after clicking in your document.'; }
    }
    form.addEventListener('submit', event => { event.preventDefault(); void submit(); });
    form.dispose = () => { disposed = true; ++searchRevision; ++formatRevision; clearTimeout(timer); clearTimeout(formatTimer); };
    drawResults(); drawChips(); drawGroup(); void initialize();
    root.requestAnimationFrame?.(() => { if (!disposed && doc.activeElement === doc.body) query.focus({ preventScroll: true }); });
    return form;
  };
  if (typeof module !== 'undefined') module.exports = K;
})(globalThis);
