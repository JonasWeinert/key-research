import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
const require = createRequire(import.meta.url), K = require('../src/model.js');
for (const file of ['item-types.js', 'panel-icons.js', 'panel-kit.js', 'panel-cite.js']) require(`../src/${file}`);
const tick = () => new Promise(setImmediate), delay = (ms = 150) => new Promise(r => setTimeout(r, ms));
const sources = [{ id: 's', title: 'Evidence', creators: [{ family: 'Doe' }], year: 2024, collections: ['c'] }, { id: 't', title: 'More evidence', creators: [{ family: 'Smith' }], year: 2023 }];
const citation = items => ({ text: '(Doe, 2024, p. 12; Smith, 2023)', ids: items.map(i => i.id), workspace: { id: 'w' }, href: `https://cite.test/r/-?k=${items[0].id}&w=w&m=e30&cite=${encodeURIComponent(JSON.stringify(items))}` });
async function fixture(custom, extra = {}) {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true }), calls = [], drafts = [];
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { picked, ...rest } = extra; extra = { picked };
  const state = { tab: { id: 1, url: 'https://editor.test/doc' }, workspace: { id: 'w', name: 'Research' }, settings: { plainFormat: 'markdown' }, editor: { kind: 'richtext', frameId: 0 }, ...rest };
  const send = async m => {
    calls.push(m); const value = custom?.(m); if (value !== undefined) return value;
    if (m.keyUi === 'styles') return { styles: [{ id: 'custom', title: 'Custom' }, { id: 'apa', title: 'APA 7th edition' }], locales: [{ code: 'en-GB', name: 'English (UK)' }], style: 'apa' };
    if (m.keyUi === 'pick') return { workspace: state.workspace, items: (extra.picked ?? sources).map(source => ({ source, options: {} })) };
    if (m.keyUi === 'cite') return citation(m.items);
    if (m.keyUi === 'page') return { ok: true, notice: 'Citation inserted' };
    throw Error(m.keyUi);
  };
  const form = K.createCiteView({ doc: dom.window.document, state, send, changed: d => drafts.push(d) });
  dom.window.document.querySelector('main').append(form); await tick(); await tick();
  const key = (target, init) => target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  return { dom, form, calls, drafts, key, state, close() { form.dispose(); dom.window.close(); } };
}
const chosenDraft = list => ({ chosen: list.map(source => ({ source, options: {} })) });
const findIn = async f => { f.form.querySelector('.find-row .btn').click(); await tick(); await tick(); await tick(); await tick(); };
const chips = f => [...f.form.querySelectorAll('.chosen-chip')].map(c => c.querySelector('.chosen-name').textContent);
const three = [...sources, { id: 'u', title: 'Third evidence', creators: [{ family: 'Lee' }, { family: 'Park' }, { family: 'Kim' }], year: 2021 }];

test('Find opens Key’s finder; its picks, with their options, are cited and inserted at once', async () => {
  const f = await fixture(m => m.keyUi === 'pick' ? { items: [{ source: sources[0], options: { locator: '12', label: 'page', prefix: 'see' } }, { source: sources[1], options: {} }] } : undefined, { editor: { kind: 'richtext', frameId: 0, query: 'evid' } });
  try {
    assert.equal(f.form.querySelector('.find-row .btn-label').textContent, 'Find in Key…');
    await findIn(f);
    const asked = f.calls.find(m => m.keyUi === 'pick'); assert.deepEqual(asked, { keyUi: 'pick', workspaceId: 'w', query: 'evid' });
    const formatting = f.calls.filter(m => m.keyUi === 'cite').at(-1);
    assert.deepEqual(formatting.items, [{ id: 's', locator: '12', label: 'page', prefix: 'see' }, { id: 't' }]);
    const request = f.calls.find(m => m.keyUi === 'page'); assert.equal(request.op, 'insert'); assert.equal(request.args.citation.text, '(Doe, 2024, p. 12; Smith, 2023)');
    assert.match(f.form.querySelector('.outcome').textContent, /Citation inserted/);
    assert.deepEqual(chips(f), [], 'ready for the next citation');
  } finally { f.close(); }
});
test('a closed finder changes nothing; works picked into a group join it without inserting', async () => {
  let answer = { items: null };
  const f = await fixture(m => m.keyUi === 'pick' ? answer : undefined, { citeDraft: chosenDraft([sources[0]]) });
  try {
    await findIn(f); assert.deepEqual(chips(f), ['Doe 2024']); assert.equal(f.calls.some(m => m.keyUi === 'page'), false);
    answer = { items: [{ source: sources[1], options: { suffix: 'emphasis added' } }] };
    assert.equal(f.form.querySelector('.find-row .btn-label').textContent, 'Add from Key…');
    await findIn(f); assert.deepEqual(chips(f), ['Doe 2024', 'Smith 2023']); assert.equal(f.calls.some(m => m.keyUi === 'page'), false);
    assert.deepEqual(f.drafts.at(-1).chosen[1].options, { suffix: 'emphasis added' });
    assert.equal(f.form.querySelector('[type=submit] .btn-label').textContent, 'Insert 2');
  } finally { f.close(); }
});
test('Key’s finder opens once for each Cite request, and a view drawn again takes its answer', async () => {
  let answer; const pending = new Promise(r => { answer = r; });
  const f = await fixture(m => m.keyUi === 'pick' ? pending : undefined, { find: 3 });
  try {
    assert.equal(f.calls.filter(m => m.keyUi === 'pick').length, 1);
    assert.equal(f.drafts.at(-1).found, 3);
    // The panel draws the view again (the page changed) while the finder is open.
    const again = K.createCiteView({ doc: f.dom.window.document, state: { ...f.state, citeDraft: f.drafts.at(-1) }, send: async m => { f.calls.push(m); return m.keyUi === 'pick' ? pending : m.keyUi === 'styles' ? { styles: [] } : m.keyUi === 'cite' ? citation(m.items) : { ok: true, notice: 'Citation inserted' }; }, changed: d => f.drafts.push(d) });
    f.form.dispose(); f.form.replaceWith(again); f.form = again;
    assert.equal(f.calls.filter(m => m.keyUi === 'pick').length, 1, 'the same finder, not a second');
    answer({ items: [{ source: sources[0], options: {} }] }); await tick(); await tick(); await tick(); await tick();
    assert.equal(f.calls.filter(m => m.keyUi === 'page').length, 1);
  } finally { f.close(); }
});
test('refused insertion keeps the selection and gives a clear next step; a copied fallback says so', async () => {
  let answer = () => Promise.reject(Error('The editor is read-only.'));
  const f = await fixture(m => m.keyUi === 'page' ? answer() : undefined, { citeDraft: chosenDraft([sources[0]]) });
  try {
    f.key(f.form, { key: 'Enter', ctrlKey: true }); await tick(); await tick();
    assert.match(f.form.querySelector('[role=alert]').textContent, /read-only\. Your sources are kept/); assert.equal(f.form.querySelector('[type=submit]').disabled, false);
    assert.deepEqual(chips(f), ['Doe 2024']);
    answer = async () => ({ ok: true, fallback: true, notice: 'Notion refused the edit. Citation copied; paste it.' });
    f.key(f.form, { key: 'Enter', ctrlKey: true }); await tick(); await tick();
    assert.equal(f.form.querySelector('.outcome').dataset.tone, 'attention'); assert.match(f.form.querySelector('.outcome').textContent, /copied/);
  } finally { f.close(); }
});
test('Overleaf inserts with the document’s command and .bib file; no editor asks for the cursor', async () => {
  const f = await fixture(undefined, { editor: { kind: 'cm6', overleaf: { files: ['refs.bib', 'extra.bib'] }, command: 'citep' }, documentSettings: { bibliography: 'extra.bib' } });
  try {
    assert.match(f.form.querySelector('.editor-strip').textContent, /Overleaf/); assert.equal(f.form.querySelector('.command-chip').textContent, '\\citep{…}');
    await findIn(f);
    const settings = f.calls.find(m => m.keyUi === 'page').args.settings; assert.equal(settings.plainFormat, 'latex'); assert.equal(settings.citeCommand, 'citep'); assert.equal(settings.bibliography, 'extra.bib');
  } finally { f.close(); }
  const g = await fixture(undefined, { editor: undefined });
  try {
    assert.equal(g.form.querySelector('.editor-strip').dataset.tone, 'attention'); assert.match(g.form.querySelector('.editor-strip').textContent, /Click in your document/);
    await findIn(g); assert.equal(g.calls.some(m => m.keyUi === 'page'), false, 'nowhere to insert: the picks wait'); assert.deepEqual(chips(g), ['Doe 2024', 'Smith 2023']);
  } finally { g.close(); }
});
test('style search spans the whole catalogue and pins the common styles', () => {
  assert.deepEqual(K.citeStyles([{ id: 'custom', title: 'Custom' }, { id: 'nature', title: 'Nature' }, { id: 'apa', title: 'APA' }]).map(s => s.id), ['apa', 'nature', 'custom']);
  assert.deepEqual(K.citeStyles([{ id: 'custom-long-id', title: 'Special journal' }], 'long-id').map(s => s.id), ['custom-long-id']);
});
test('a Docs paste is reported as pending until the export confirms it', async () => {
  const f = await fixture(m => m.keyUi === 'page' ? { ok: true, confirming: true, verified: false } : undefined, { editor: { kind: 'google-docs' } });
  try {
    await findIn(f);
    assert.equal(f.form.querySelector('.outcome').dataset.tone, 'pending');
    f.form.documentEvent({ keyDocumentEvent: 'unconfirmed', op: 'insert', tabId: 1 }); assert.equal(f.form.querySelector('.outcome').dataset.tone, 'attention');
  } finally { f.close(); }
});
test('the preview shows Rust formatting and per-item options persist in the draft', async () => {
  const f = await fixture(undefined, { citeDraft: chosenDraft([sources[0]]) });
  try {
    await delay();
    assert.equal(f.form.querySelector('.preview-text').textContent, '(Doe, 2024, p. 12; Smith, 2023)');
    const suppress = f.form.querySelector('.cited-item input[type=checkbox]'); suppress.checked = true; suppress.dispatchEvent(new f.dom.window.Event('change'));
    const prefix = f.form.querySelector('[data-cite-option=prefix]'); prefix.value = 'see'; prefix.dispatchEvent(new f.dom.window.Event('input'));
    assert.deepEqual(f.drafts.at(-1).chosen[0].options, { suppressAuthor: true, prefix: 'see' });
    f.form.querySelector('.preview-chips .btn.chip').click();
    const styles = [...f.form.querySelectorAll('.style-option')]; assert.equal(styles[0].textContent, 'APA 7th edition');
    styles.find(s => s.textContent === 'Custom').click();
    const language = f.form.querySelector('[aria-label="Citation language"]'); language.value = 'en-GB'; language.dispatchEvent(new f.dom.window.Event('change'));
    f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick();
    const formatting = f.calls.filter(m => m.keyUi === 'cite').at(-1); assert.equal(formatting.style, 'custom'); assert.equal(formatting.locale, 'en-GB');
    f.form.querySelector('.chosen-clear')?.click();
  } finally { f.close(); }
});
test('chosen sources show as chips: short name, title on hover, ×, Clear, and the count on Insert', async () => {
  const f = await fixture(undefined, { citeDraft: chosenDraft(three) });
  try {
    assert.deepEqual(chips(f), ['Doe 2024', 'Smith 2023', 'Lee et al. 2021']);
    assert.equal(f.form.querySelector('.chosen-chip').title, 'Evidence');
    assert.equal(f.form.querySelector('[type=submit] .btn-label').textContent, 'Insert 3');
    f.form.querySelector('.chosen-chip .chosen-remove').click(); assert.deepEqual(chips(f), ['Smith 2023', 'Lee et al. 2021']);
    assert.equal(f.dom.window.document.activeElement, f.form.querySelector('.find-row .btn'));
    f.form.querySelector('.chosen-clear').click(); assert.equal(f.form.querySelector('.chosen-row').hidden, true);
    assert.equal(f.form.querySelector('[type=submit]').disabled, true);
  } finally { f.close(); }
});
test('chips reorder by drag and by Alt+arrows, and that order is the citation group’s', async () => {
  const f = await fixture(undefined, { citeDraft: chosenDraft(three) });
  try {
    const [a, , c] = f.form.querySelectorAll('.chosen-chip'), drag = (type, target) => target.dispatchEvent(new f.dom.window.Event(type, { bubbles: true, cancelable: true }));
    drag('dragstart', c); drag('dragover', a); drag('drop', a); drag('dragend', c);
    assert.deepEqual(chips(f), ['Lee et al. 2021', 'Doe 2024', 'Smith 2023']);
    const name = [...f.form.querySelectorAll('.chosen-name')].find(n => n.textContent === 'Doe 2024');
    f.key(name, { key: 'ArrowRight', altKey: true });
    assert.deepEqual(chips(f), ['Lee et al. 2021', 'Smith 2023', 'Doe 2024']);
    assert.equal(f.dom.window.document.activeElement.textContent, 'Doe 2024', 'focus follows the moved chip');
    f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick();
    const cite = f.calls.filter(m => m.keyUi === 'cite').at(-1);
    assert.deepEqual(cite.items.map(i => i.id), ['u', 't', 's']);
  } finally { f.close(); }
});
test('clicking a chip opens that source’s options: locator, prefix, suffix, omit author', async () => {
  const f = await fixture(undefined, { citeDraft: chosenDraft(sources) });
  try {
    f.form.querySelectorAll('.chosen-name')[1].click();
    const parts = [...f.form.querySelectorAll('.cited-item')];
    assert.deepEqual(parts.map(p => p.open), [false, true]);
    const locator = f.dom.window.document.activeElement; assert.equal(locator.dataset.citeOption, 'locator');
    locator.value = '7'; locator.dispatchEvent(new f.dom.window.Event('input'));
    assert.equal(f.form.querySelectorAll('.chosen-chip')[1].classList.contains('has-options'), false, 'drawn again on the next change');
    f.form.querySelector('.chosen-remove').click();
    assert.equal(f.form.querySelector('.chosen-chip').classList.contains('has-options'), true);
  } finally { f.close(); }
});
test('a confirmed insertion clears the selection, ready for the next; a fallback keeps it', async () => {
  let answer = { ok: true, fallback: true, notice: 'Copied instead' };
  const f = await fixture(m => m.keyUi === 'page' ? answer : undefined, { citeDraft: chosenDraft([sources[0]]) });
  try {
    f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick(); await tick();
    assert.deepEqual(chips(f), ['Doe 2024'], 'kept for a retry');
    answer = { ok: true, confirming: true };
    f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick(); await tick();
    assert.deepEqual(chips(f), ['Doe 2024'], 'kept until Docs confirms');
    f.form.documentEvent({ op: 'insert', keyDocumentEvent: 'confirmed' });
    assert.deepEqual(chips(f), []);
    assert.equal(f.dom.window.document.activeElement, f.form.querySelector('.find-row .btn'));
  } finally { f.close(); }
});
test('Cite in a citation opens it in Key’s finder; the answer replaces it, and Remove citation takes it out', async () => {
  const at = { format: 'link', text: '(Doe, 2024)', items: [{ id: 's', locator: '4' }] };
  const f = await fixture(undefined, { editor: { kind: 'richtext', frameId: 0, at } });
  try {
    assert.equal(f.form.querySelector('.find-row .btn-label').textContent, 'Edit in Key…');
    assert.match(f.form.querySelector('.editor-strip').textContent, /Edits the citation at your cursor/);
    await findIn(f);
    assert.deepEqual(f.calls.find(m => m.keyUi === 'pick'), { keyUi: 'pick', workspaceId: 'w', at });
    const request = f.calls.find(m => m.keyUi === 'page'); assert.equal(request.op, 'insert'); assert.equal(request.args.edit, true);
    assert.match(f.form.querySelector('.outcome').textContent, /Citation updated|Citation inserted/);
  } finally { f.close(); }
  const g = await fixture(m => m.keyUi === 'pick' ? { items: [], removed: true } : m.keyUi === 'page' ? { ok: true, removed: true, notice: 'Citation removed' } : undefined, { editor: { kind: 'cm6', frameId: 0, at: { format: 'latex', text: '\\cite{a}', keys: ['a'] } } });
  try {
    await findIn(g);
    const request = g.calls.find(m => m.keyUi === 'page'); assert.equal(request.op, 'remove');
    assert.match(g.form.querySelector('.outcome').textContent, /Citation removed/);
    assert.equal(g.calls.some(m => m.keyUi === 'cite'), false);
  } finally { g.close(); }
});
test('the citation at the cursor shows its works, with Read for those in the library', async () => {
  const at = { format: 'latex', text: '\\citep[p.~4]{doe,gone}', keys: ['doe', 'gone'] };
  const f = await fixture(m => m.keyUi === 'cited' ? { works: [{ source: { ...sources[0], containerTitle: 'Nature' }, key: 'doe', options: {} }, { source: null, key: 'gone', options: {} }] } : undefined, { editor: { kind: 'cm6', frameId: 0, at } });
  try {
    await tick(); await tick();
    assert.deepEqual(f.calls.find(m => m.keyUi === 'cited'), { keyUi: 'cited', workspaceId: 'w', at });
    const card = f.form.querySelector('.at-card'); assert.equal(card.hidden, false);
    assert.equal(card.querySelector('.at-text').textContent, at.text);
    const rows = [...card.querySelectorAll('.at-work')];
    assert.equal(rows[0].querySelector('.at-title').textContent, 'Evidence');
    assert.equal(rows[0].querySelector('.at-meta').textContent, 'Doe · 2024 · Nature');
    assert.equal(rows[0].querySelector('a.btn').getAttribute('href'), 'key://source/s?w=w');
    assert.match(rows[1].textContent, /gone isn’t in your library/); assert.equal(rows[1].querySelector('a'), null);
    await findIn(f);
  } finally { f.close(); }
  const g = await fixture(m => m.keyUi === 'cited' ? { works: [{ source: sources[1], options: { locator: '12', label: 'page' } }] } : undefined, { editor: { kind: 'richtext', frameId: 0, at: { format: 'link', text: '(Smith, 2023, p. 12)', items: [{ id: 't', locator: '12' }] } } });
  try { await tick(); await tick(); assert.equal(g.form.querySelector('.at-meta').textContent, 'Smith · 2023 · page 12'); }
  finally { g.close(); }
  const h = await fixture(undefined, {});
  try { assert.equal(h.form.querySelector('.at-card').hidden, true); assert.equal(h.calls.some(m => m.keyUi === 'cited'), false); }
  finally { h.close(); }
});
test('a selected Docs citation opens in Key’s finder only when the whole citation is selected', async () => {
  const at = { format: 'link', text: '(Doe, 20', items: [{ id: 's' }] }, scan = { document: { citations: [{ text: '(Doe, 2024)', items: [{ id: 's' }] }] } };
  const f = await fixture(m => m.keyUi === 'page' && m.op === 'scan' ? scan : undefined, { editor: { kind: 'google-docs', at } });
  try {
    assert.match(f.form.querySelector('.editor-strip').textContent, /Edits the selected citation in Google Docs/);
    await findIn(f);
    assert.equal(f.calls.some(m => m.keyUi === 'pick'), false); assert.match(f.form.textContent, /Select the whole citation, \(Doe, 2024\), then choose Cite again/);
  } finally { f.close(); }
  const g = await fixture(m => m.keyUi === 'page' && m.op === 'scan' ? scan : undefined, { editor: { kind: 'google-docs', at: { ...at, text: '(Doe, 2024)' } } });
  try { await findIn(g); assert.equal(g.calls.find(m => m.keyUi === 'pick').at.text, '(Doe, 2024)'); } finally { g.close(); }
});
