import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
const require = createRequire(import.meta.url), K = require('../src/model.js');
for (const file of ['panel-icons.js', 'panel-kit.js', 'panel-cite.js']) require(`../src/${file}`);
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
    f.form.querySelector('.group-head .btn').click(); assert.equal(f.form.querySelector('.citation-group').hidden, true); assert.equal(f.form.querySelector('[type=submit]').disabled, true);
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
