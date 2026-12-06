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
  const state = { tab: { id: 1, url: 'https://editor.test/doc' }, workspace: { id: 'w', name: 'Research' }, settings: { plainFormat: 'markdown' }, editor: { kind: 'richtext', frameId: 0 }, ...extra };
  const send = async m => {
    calls.push(m); const value = custom?.(m); if (value !== undefined) return value;
    if (m.keyUi === 'styles') return { styles: [{ id: 'custom', title: 'Custom' }, { id: 'apa', title: 'APA 7th edition' }], locales: [{ code: 'en-GB', name: 'English (UK)' }], style: 'apa' };
    if (m.keyUi === 'targets') return { workspaces: [state.workspace], collections: [{ id: 'c', name: 'Papers' }] };
    if (m.keyUi === 'search') return { workspace: state.workspace, items: sources };
    if (m.keyUi === 'cite') return citation(m.items);
    if (m.keyUi === 'page') return { ok: true, notice: 'Citation inserted' };
    throw Error(m.keyUi);
  };
  const form = K.createCiteView({ doc: dom.window.document, state, send, changed: d => drafts.push(d) });
  dom.window.document.querySelector('main').append(form); await tick(); await tick();
  const key = (target, init) => target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  return { dom, form, calls, drafts, key, state, close() { form.dispose(); dom.window.close(); } };
}
test('results show title, authors, year and collection, and the keyboard builds a multi-source group', async () => {
  const f = await fixture();
  try {
    const first = f.form.querySelector('[role=option]'); assert.equal(first.querySelector('.result-title').textContent, 'Evidence'); assert.equal(first.querySelector('.result-meta').textContent, 'Doe2024Papers');
    const q = f.form.querySelector('[role=combobox]');
    f.key(q, { key: 'Enter' }); f.key(q, { key: 'ArrowDown' }); assert.equal(q.getAttribute('aria-activedescendant'), 'cite-source-1'); f.key(q, { key: 'Enter' });
    assert.equal(f.form.querySelectorAll('[role=option][aria-selected=true]').length, 2); assert.match(f.form.querySelector('.group-head').textContent, /Citation · 2 sources/);
    const locator = f.form.querySelector('[data-cite-option=locator]'); locator.value = '12'; locator.dispatchEvent(new f.dom.window.Event('input'));
    f.form.querySelector('.preview-chips .btn.chip').click();
    const styles = [...f.form.querySelectorAll('.style-option')]; assert.equal(styles[0].textContent, 'APA 7th edition');
    styles.find(s => s.textContent === 'Custom').click();
    const language = f.form.querySelector('[aria-label="Citation language"]'); language.value = 'en-GB'; language.dispatchEvent(new f.dom.window.Event('change'));
    f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick();
    const request = f.calls.find(m => m.keyUi === 'page'); assert.equal(request.op, 'insert'); assert.equal(request.args.citation.text, '(Doe, 2024, p. 12; Smith, 2023)');
    const formatting = f.calls.filter(m => m.keyUi === 'cite').at(-1);
    assert.deepEqual(formatting.items, [{ id: 's', locator: '12', label: 'page' }, { id: 't' }]); assert.equal(formatting.style, 'custom'); assert.equal(formatting.locale, 'en-GB');
    assert.match(f.form.querySelector('.outcome').textContent, /Citation inserted/);
  } finally { f.close(); }
});
test('the preview shows Rust formatting and per-item options persist in the draft', async () => {
  const f = await fixture();
  try {
    f.form.querySelector('[role=option]').click(); await delay();
    assert.equal(f.form.querySelector('.preview-text').textContent, '(Doe, 2024, p. 12; Smith, 2023)');
    const suppress = f.form.querySelector('.cited-item input[type=checkbox]'); suppress.checked = true; suppress.dispatchEvent(new f.dom.window.Event('change'));
    const prefix = f.form.querySelector('[data-cite-option=prefix]'); prefix.value = 'see'; prefix.dispatchEvent(new f.dom.window.Event('input'));
    assert.deepEqual(f.drafts.at(-1).chosen[0].options, { suppressAuthor: true, prefix: 'see' });
    f.form.querySelector('.chosen-clear').click(); assert.equal(f.form.querySelector('.citation-group').hidden, true); assert.equal(f.form.querySelector('[type=submit]').disabled, true);
  } finally { f.close(); }
});
test('a stale search cannot overwrite the latest results', async () => {
  const pending = [];
  const f = await fixture(m => m.keyUi === 'search' ? new Promise(resolve => pending.push(resolve)) : undefined);
  try {
    const q = f.form.querySelector('[role=combobox]'); q.value = 'latest'; q.dispatchEvent(new f.dom.window.Event('input')); await delay();
    pending[1]({ workspace: { id: 'w' }, items: [{ id: 'latest', title: 'Latest result' }] }); await tick();
    pending[0]({ workspace: { id: 'w' }, items: [{ id: 'old', title: 'Stale result' }] }); await tick();
    assert.match(f.form.textContent, /Latest result/); assert.doesNotMatch(f.form.textContent, /Stale result/);
  } finally { f.close(); }
});
test('refused insertion keeps the selection and gives a clear next step; a copied fallback says so', async () => {
  let answer = () => Promise.reject(Error('The editor is read-only.'));
  const f = await fixture(m => m.keyUi === 'page' ? answer() : undefined);
  try {
    f.form.querySelector('[role=option]').click(); f.key(f.form, { key: 'Enter', ctrlKey: true }); await tick(); await tick();
    assert.match(f.form.querySelector('[role=alert]').textContent, /read-only\. Your sources are kept/); assert.equal(f.form.querySelector('[type=submit]').disabled, false);
    assert.equal(f.form.querySelectorAll('[role=option][aria-selected=true]').length, 1);
    answer = async () => ({ ok: true, fallback: true, notice: 'Notion refused the edit. Citation copied; paste it.' });
    f.key(f.form, { key: 'Enter', ctrlKey: true }); await tick(); await tick();
    assert.equal(f.form.querySelector('.outcome').dataset.tone, 'attention'); assert.match(f.form.querySelector('.outcome').textContent, /copied/);
  } finally { f.close(); }
});
test('Overleaf inserts with the document’s command and .bib file; no editor asks for the cursor', async () => {
  const f = await fixture(undefined, { editor: { kind: 'cm6', overleaf: { files: ['refs.bib', 'extra.bib'] }, command: 'citep' }, documentSettings: { bibliography: 'extra.bib' } });
  try {
    assert.match(f.form.querySelector('.editor-strip').textContent, /Overleaf/); assert.equal(f.form.querySelector('.command-chip').textContent, '\\citep{…}');
    f.form.querySelector('[role=option]').click(); f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick();
    const settings = f.calls.find(m => m.keyUi === 'page').args.settings; assert.equal(settings.plainFormat, 'latex'); assert.equal(settings.citeCommand, 'citep'); assert.equal(settings.bibliography, 'extra.bib');
  } finally { f.close(); }
  const g = await fixture(undefined, { editor: undefined });
  try { assert.equal(g.form.querySelector('.editor-strip').dataset.tone, 'attention'); assert.match(g.form.querySelector('.editor-strip').textContent, /Click in your document/); } finally { g.close(); }
});
test('style search spans the whole catalogue and pins the common styles', () => {
  assert.deepEqual(K.citeStyles([{ id: 'custom', title: 'Custom' }, { id: 'nature', title: 'Nature' }, { id: 'apa', title: 'APA' }]).map(s => s.id), ['apa', 'nature', 'custom']);
  assert.deepEqual(K.citeStyles([{ id: 'custom-long-id', title: 'Special journal' }], 'long-id').map(s => s.id), ['custom-long-id']);
});
test('IME Enter leaves query text and selection alone', async () => {
  const f = await fixture();
  try {
    const q = f.form.querySelector('[role=combobox]'); q.value = '研究'; f.key(q, { key: 'Enter', isComposing: true });
    assert.equal(f.form.querySelectorAll('[role=option][aria-selected=true]').length, 0); assert.equal(q.value, '研究');
  } finally { f.close(); }
});
test('a Docs paste is reported as pending until the export confirms it', async () => {
  const f = await fixture(m => m.keyUi === 'page' ? { ok: true, confirming: true, verified: false } : undefined, { editor: { kind: 'google-docs' } });
  try {
    f.form.querySelector('[role=option]').click(); f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick();
    assert.equal(f.form.querySelector('.outcome').dataset.tone, 'pending');
    f.form.documentEvent({ keyDocumentEvent: 'unconfirmed', op: 'insert', tabId: 1 }); assert.equal(f.form.querySelector('.outcome').dataset.tone, 'attention');
  } finally { f.close(); }
});

const three = [...sources, { id: 'u', title: 'Third evidence', creators: [{ family: 'Lee' }, { family: 'Park' }, { family: 'Kim' }], year: 2021, match: { via: 'text', context: '…the <b>evidence</b> in the methods…' } }];
const chips = f => [...f.form.querySelectorAll('.chosen-chip')].map(c => c.querySelector('.chosen-name').textContent);
test('chosen sources show as chips above the search: short name, title on hover, ×, Clear, and the count on Insert', async () => {
  const f = await fixture(m => m.keyUi === 'search' ? { items: three } : undefined);
  try {
    assert.equal(f.form.querySelector('.chosen-row').hidden, true, 'hidden while nothing is chosen');
    const q = f.form.querySelector('[role=combobox]');
    for (const i of [0, 1, 2]) f.form.querySelectorAll('[role=option]')[i].click();
    assert.deepEqual(chips(f), ['Doe 2024', 'Smith 2023', 'Lee et al. 2021']);
    assert.equal(f.form.querySelector('.chosen-chip').title, 'Evidence');
    assert.equal(f.form.querySelector('[type=submit] .btn-label').textContent, 'Insert 3');
    // The match's context shows under a result found in the text, as plain text.
    assert.equal(f.form.querySelectorAll('[role=option]')[2].querySelector('.result-context').textContent, '…the evidence in the methods…');
    // A chosen row is plainly marked, and clicking it again unselects it.
    const row = f.form.querySelectorAll('[role=option]')[1]; assert.equal(row.getAttribute('aria-selected'), 'true');
    row.click(); assert.deepEqual(chips(f), ['Doe 2024', 'Lee et al. 2021']);
    f.form.querySelector('.chosen-chip .chosen-remove').click(); assert.deepEqual(chips(f), ['Lee et al. 2021']);
    assert.equal(f.dom.window.document.activeElement, q);
    f.form.querySelector('.chosen-clear').click(); assert.equal(f.form.querySelector('.chosen-row').hidden, true);
    assert.equal(f.form.querySelectorAll('[role=option][aria-selected=true]').length, 0);
  } finally { f.close(); }
});
test('Backspace in an empty search removes the last chip; typed text is never eaten', async () => {
  const f = await fixture(m => m.keyUi === 'search' ? { items: three } : undefined);
  try {
    const q = f.form.querySelector('[role=combobox]');
    for (const i of [0, 1]) f.form.querySelectorAll('[role=option]')[i].click();
    q.value = 'ev'; f.key(q, { key: 'Backspace' }); assert.deepEqual(chips(f), ['Doe 2024', 'Smith 2023']);
    q.value = ''; f.key(q, { key: 'Backspace' }); assert.deepEqual(chips(f), ['Doe 2024']);
    f.key(q, { key: 'Backspace' }); assert.deepEqual(chips(f), []);
  } finally { f.close(); }
});
test('chips reorder by drag and by Alt+arrows, and that order is the citation group’s', async () => {
  const f = await fixture(m => m.keyUi === 'search' ? { items: three } : undefined);
  try {
    for (const i of [0, 1, 2]) f.form.querySelectorAll('[role=option]')[i].click();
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
  const f = await fixture(m => m.keyUi === 'search' ? { items: three } : undefined);
  try {
    for (const i of [0, 1]) f.form.querySelectorAll('[role=option]')[i].click();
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
test('a confirmed insertion clears the selection and the search, ready for the next; a fallback keeps them', async () => {
  let answer = { ok: true, notice: 'Citation inserted' };
  const f = await fixture(m => m.keyUi === 'search' ? { items: m.query ? three.slice(0, 1) : three } : m.keyUi === 'page' ? answer : undefined);
  try {
    const q = f.form.querySelector('[role=combobox]');
    q.value = 'evi'; q.dispatchEvent(new f.dom.window.Event('input')); await delay(); f.form.querySelector('[role=option]').click();
    f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick(); await tick();
    assert.equal(q.value, ''); assert.deepEqual(chips(f), []); assert.equal(f.dom.window.document.activeElement, q);
    assert.match(f.form.querySelector('.outcome').textContent, /Citation inserted/);
    answer = { ok: true, fallback: true, notice: 'Copied instead' };
    f.form.querySelector('[role=option]').click(); f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick(); await tick();
    assert.deepEqual(chips(f), ['Doe 2024'], 'kept for a retry');
    answer = { ok: true, confirming: true };
    f.key(f.form, { key: 'Enter', metaKey: true }); await tick(); await tick(); await tick();
    assert.deepEqual(chips(f), ['Doe 2024'], 'kept until Docs confirms');
    f.form.documentEvent({ op: 'insert', keyDocumentEvent: 'confirmed' });
    assert.deepEqual(chips(f), []);
  } finally { f.close(); }
});
test('filters typed as in Key\'s search field are sent as typed and shown in words above the results', async () => {
  const f = await fixture(m => m.keyUi === 'search' && m.query.startsWith('tag:') ? { workspace: { id: 'w' }, items: m.query.includes('none') ? [] : [sources[1]], filters: 'Only sources: Tag thesis, then searches “evidence”' } : undefined);
  try {
    const q = f.form.querySelector('[role=combobox]');
    q.value = 'tag:thesis evidence'; q.dispatchEvent(new f.dom.window.Event('input')); await delay();
    assert.equal(f.calls.filter(m => m.keyUi === 'search').at(-1).query, 'tag:thesis evidence');
    assert.deepEqual([...f.form.querySelectorAll('.result-title')].map(n => n.textContent), ['More evidence']);
    const status = f.form.querySelector('.list-status');
    assert.match(status.textContent, /Only sources: Tag thesis/); assert.equal(status.nextElementSibling, f.form.querySelector('.result-list'));
    q.value = 'tag:none'; q.dispatchEvent(new f.dom.window.Event('input')); await delay();
    assert.match(f.form.querySelector('.list-status').textContent, /Tag thesis.*Nothing matches/);
  } finally { f.close(); }
});
