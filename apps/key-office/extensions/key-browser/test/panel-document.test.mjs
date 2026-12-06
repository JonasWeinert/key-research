import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
const require = createRequire(import.meta.url), K = require('../src/model.js');
for (const file of ['save-model.js', 'panel-protocol.js', 'item-types.js', 'panel-icons.js', 'panel-kit.js', 'panel-cite.js', 'panel-document.js']) require(`../src/${file}`);
const tick = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise(setImmediate); };
const scanned = { service: 'google-docs', title: 'Thesis draft', citations: [
  { id: 'c1', text: '(Doe, 2024)', items: [{ id: 's1' }] },
  { id: 'c2', text: '(Roe, 2020; WHO)', items: [{ id: 's2' }, { id: 'gone' }] },
], bibliography: { present: true, entries: ['Doe (2024). Evidence.'] } };
const resolved = { citations: [
  { id: 'c1', text: '(Doe, 2024)', changed: false, items: [{ id: 's1', title: 'Evidence', authors: ['Doe'], year: 2024 }] },
  { id: 'c2', text: '(Roe, 2020)', changed: true, href: 'https://cite.test/c2', items: [{ id: 's2', title: 'Methods', authors: ['Roe'], year: 2020 }, { id: 'gone', missing: true }] },
], missing: ['gone'], bibliography: { text: 'Doe… Roe…', html: '<p>Doe</p>', entries: ['Doe (2024). Evidence.', 'Roe (2020). Methods.'] }, changes: { citations: 1, bibliography: 1 }, style: { id: 'apa', title: 'APA 7th edition' } };
async function fixture({ page = {}, state: extra = {}, document = () => resolved, importBib } = {}) {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true }), calls = [], patches = [], cites = [];
  const state = { tab: { id: 1, url: 'https://docs.google.com/document/d/abc/edit', title: 'Thesis draft - Google Docs' }, workspace: { id: 'w', name: 'Research' }, settings: {}, editor: { kind: 'google-docs' }, ...extra };
  const send = async m => {
    calls.push(m);
    if (m.keyUi === 'page') { const answer = page[m.op]; if (answer instanceof Error) throw answer; const value = typeof answer === 'function' ? answer(m) : answer ?? { ok: true, document: scanned }; if (value.ok === false) throw Error(value.error ?? 'The page did not answer. Reload it, then try again.'); return value; }
    if (m.keyUi === 'document') return document(m);
    if (m.keyUi === 'styles') return { styles: [{ id: 'apa', title: 'APA 7th edition' }, { id: 'ieee', title: 'IEEE' }], locales: [{ code: 'de-DE', name: 'German' }] };
    if (m.keyUi === 'documentSettings') return { ok: true, settings: m.settings };
    if (m.keyUi === 'importBib' && importBib) return importBib(m);
    throw Error(m.keyUi);
  };
  const view = K.createDocumentView({ doc: dom.window.document, state, send, changed: p => patches.push(p), cite: q => cites.push(q) });
  dom.window.document.querySelector('main').append(view); await tick();
  return { dom, view, calls, patches, cites, close() { view.dispose(); dom.window.close(); } };
}
test('citations appear in document order with what each part resolves to, and reveal on click', async () => {
  const f = await fixture();
  try {
    assert.equal(f.view.querySelector('.doc-title').textContent, 'Thesis draft'); assert.match(f.view.querySelector('.doc-meta').textContent, /2 citations · 3 sources/);
    const rows = [...f.view.querySelectorAll('.citation-row')];
    assert.deepEqual(rows.map(r => r.querySelector('.citation-text').textContent), ['(Doe, 2024)', '(Roe, 2020; WHO)']);
    assert.match(rows[0].textContent, /Evidence.*Doe, 2024/); assert.match(rows[1].textContent, /Will update/);
    assert.match(rows[1].querySelector('.citation-part.missing').textContent, /Not in your library/);
    rows[1].querySelector('.citation-part.missing .btn').click(); assert.deepEqual(f.cites, ['']);
    rows[1].querySelector('.citation-reveal').click(); await tick();
    assert.deepEqual(f.calls.find(m => m.op === 'reveal').args, { citationId: 'c2' });
    const request = f.calls.find(m => m.keyUi === 'document');
    assert.deepEqual(request.document.bibliography, ['Doe (2024). Evidence.']); assert.equal(request.document.citations[1].items[1].id, 'gone');
    assert.match(f.view.textContent, /1 source isn’t in this library/);
    assert.equal(f.patches.at(-1).documentState.url, 'https://docs.google.com/document/d/abc/edit');
  } finally { f.close(); }
});
test('bibliography state: insert when absent, update with a change count, up to date otherwise', async () => {
  let f = await fixture();
  try { assert.match(f.view.querySelector('.bib-card .btn.primary').textContent, /Update bibliography \(1 change\)/); } finally { f.close(); }
  f = await fixture({ page: { scan: { ok: true, document: { ...scanned, bibliography: { present: false, entries: [] } } } } });
  try {
    const insert = f.view.querySelector('.bib-card .btn.primary'); assert.equal(insert.textContent, 'Insert bibliography'); insert.click(); await tick(6);
    const request = f.calls.find(m => m.op === 'bibliography'); assert.equal(request.args.mode, 'insert'); assert.deepEqual(request.args.bibliography.entries, resolved.bibliography.entries);
    assert.match(f.view.querySelector('.doc-outcome').textContent, /Bibliography inserted/);
  } finally { f.close(); }
  f = await fixture({ document: () => ({ ...resolved, changes: { citations: 0, bibliography: 0 } }) });
  try { assert.match(f.view.querySelector('.bib-detail').textContent, /Up to date/); assert.equal(f.view.querySelector('.bib-card .btn.primary'), null); assert.equal(f.view.querySelector('.bib-card .btn').disabled, true); } finally { f.close(); }
});
test('refresh sends only changed citations, rescans, and reports a partial failure honestly', async () => {
  const f = await fixture({ page: { refresh: { ok: true, updated: 0, notice: 'Docs refused one edit.' } } });
  try {
    const refresh = [...f.view.querySelectorAll('.bib-card .btn')].find(b => /Refresh/.test(b.textContent)); assert.match(refresh.textContent, /Refresh 1 citation/);
    refresh.click(); await tick(6);
    assert.deepEqual(f.calls.find(m => m.op === 'refresh').args.updates, [{ id: 'c2', text: '(Roe, 2020)', href: 'https://cite.test/c2' }]);
    assert.equal(f.calls.filter(m => m.op === 'scan').length, 2);
    assert.match(f.view.querySelector('.doc-outcome').textContent, /Updated 0 of 1 citation\. Docs refused one edit\./);
  } finally { f.close(); }
});
test('a refused write leaves the document alone and says so', async () => {
  const f = await fixture({ page: { bibliography: Error('Select the old bibliography, then paste.') } });
  try {
    f.view.querySelector('.bib-card .btn.primary').click(); await tick(6);
    assert.match(f.view.querySelector('.doc-outcome').textContent, /Select the old bibliography, then paste\. The document was not changed\./);
    assert.equal(f.view.querySelector('.bib-card .btn.primary').disabled, false);
  } finally { f.close(); }
});
test('changing the document style is saved per document and formats again without rescanning', async () => {
  const f = await fixture();
  try {
    f.view.querySelector('.doc-settings').open = true; await tick();
    const style = f.view.querySelector('.doc-settings select'); style.value = 'ieee'; style.dispatchEvent(new f.dom.window.Event('change')); await tick(6);
    assert.deepEqual(f.calls.find(m => m.keyUi === 'documentSettings').settings, { style: 'ieee' });
    assert.equal(f.calls.filter(m => m.keyUi === 'document').at(-1).style, 'ieee'); assert.equal(f.calls.filter(m => m.op === 'scan').length, 1);
  } finally { f.close(); }
});
test('Overleaf shows cite keys, .bib entries to add and its command and file settings', async () => {
  const overleaf = { service: 'overleaf', citations: [{ id: 'a', text: '\\citep{doe2024,nobody}', items: [{ key: 'doe2024' }, { key: 'nobody' }] }], bibliography: { present: true, entries: [] }, bibFiles: ['refs.bib', 'extra.bib'] };
  // The project's .bib has no entry for "nobody": Key adds nothing and Cite looks for it.
  const f = await fixture({ state: { tab: { id: 1, url: 'https://www.overleaf.com/project/p', title: 'Paper' }, editor: { kind: 'cm6', overleaf: { files: ['refs.bib'] }, command: 'citep' } }, page: { scan: { ok: true, document: overleaf }, bibRead: { ok: true, text: '@article{doe2024, title={Evidence}}', file: 'refs.bib' } },
    importBib: () => ({ total: 0, added: 0, merged: 0, skipped: 0, notInFile: 1 }),
    document: () => ({ citations: [{ id: 'a', text: '\\citep{doe2024,nobody}', changed: false, items: [{ id: 's1', key: 'doe2024', title: 'Evidence', authors: ['Doe'] }, { key: 'nobody', missing: true }] }], missing: ['nobody'], bibliography: { text: '@article{doe2024}', entries: ['doe2024'] }, changes: { citations: 0, bibliography: 1 } }) });
  try {
    assert.match(f.view.querySelector('.bib-card h2').textContent, /refs\.bib/); assert.match(f.view.querySelector('.bib-detail').textContent, /1 entry missing/);
    assert.equal(f.view.querySelector('.bib-card .btn.primary').textContent, 'Add 1 entry'); assert.doesNotMatch(f.view.querySelector('.bib-card').textContent, /Refresh/);
    assert.match(f.view.querySelector('.citation-part.missing').textContent, /nobody isn’t in your library/);
    f.view.querySelector('.citation-part.missing .btn').click(); await tick(6); assert.deepEqual(f.cites, ['nobody']);
    assert.deepEqual(f.calls.find(m => m.keyUi === 'importBib').keys, ['nobody']);
    const selects = f.view.querySelectorAll('.doc-settings select'); assert.equal(selects[0].value, 'citep'); assert.deepEqual([...selects[1].options].map(o => o.value), ['refs.bib', 'extra.bib']);
  } finally { f.close(); }
});
test('Add takes a missing LaTeX citation from the project’s .bib into the library, and Add all takes every key', async () => {
  const overleaf = { service: 'overleaf', citations: [{ id: 'a', text: '\\cite{roe2020,poe2021}', items: [{ key: 'roe2020' }, { key: 'poe2021' }] }], bibliography: { present: true, entries: ['roe2020', 'poe2021'] }, bibFiles: ['refs.bib'] };
  const bib = '@article{roe2020, title={Methods}}\n@misc{poe2021, title={Data}}';
  let added = false;
  const f = await fixture({ state: { tab: { id: 1, url: 'https://www.overleaf.com/project/p', title: 'Paper' }, editor: { kind: 'cm6', overleaf: { files: ['refs.bib'] }, command: 'cite', bibliography: 'refs.bib' } },
    page: { scan: { ok: true, document: overleaf }, bibRead: { ok: true, text: bib, file: 'refs.bib' } },
    importBib: m => { added = true; return { total: m.keys.length, added: m.keys.length, merged: 0, skipped: 0, notInFile: 0 }; },
    document: () => added ? { citations: [{ id: 'a', text: '\\cite{roe2020,poe2021}', items: [{ id: 'r', key: 'roe2020', title: 'Methods' }, { id: 'p', key: 'poe2021', title: 'Data' }] }], missing: [], bibliography: { text: '', entries: [] }, changes: { citations: 0, bibliography: 0 } }
      : { citations: [{ id: 'a', text: '\\cite{roe2020,poe2021}', items: [{ key: 'roe2020', missing: true }, { key: 'poe2021', missing: true }] }], missing: ['roe2020', 'poe2021'], bibliography: { text: '', entries: [] }, changes: { citations: 0, bibliography: 0 } } });
  try {
    assert.equal(f.view.querySelector('.citation-part.missing .btn').title, 'Add it from the project’s .bib file');
    const all = [...f.view.querySelectorAll('.inline-note .btn')].find(b => /from the \.bib file/.test(b.textContent));
    assert.equal(all.textContent, 'Add 2 from the .bib file');
    all.click(); await tick(8);
    const read = f.calls.find(m => m.op === 'bibRead'); assert.equal(read.args.settings.bibliography, 'refs.bib');
    const request = f.calls.find(m => m.keyUi === 'importBib');
    assert.deepEqual({ keys: request.keys, text: request.text, fileName: request.fileName, workspaceId: request.workspaceId }, { keys: ['roe2020', 'poe2021'], text: bib, fileName: 'refs.bib', workspaceId: 'w' });
    assert.equal(f.view.querySelectorAll('.citation-part.missing').length, 0, 'resolved again: both are in the library now');
    assert.match(f.view.querySelector('.doc-outcome').textContent, /Added 2 sources from refs\.bib/);
    assert.deepEqual(f.cites, []);
  } finally { f.close(); }
});
test('Add in an editor without a readable .bib looks for the source in Cite', async () => {
  const f = await fixture();
  try {
    f.view.querySelector('.citation-part.missing .btn').click(); await tick();
    assert.deepEqual(f.cites, ['']); assert.equal(f.calls.some(m => m.op === 'bibRead' || m.keyUi === 'importBib'), false);
  } finally { f.close(); }
});
test('no editor and empty documents each offer a next step', async () => {
  let f = await fixture({ page: { scan: { ok: false } }, state: { editor: undefined } });
  try { assert.match(f.view.textContent, /Couldn’t read this document|Click in your document/); assert.ok(f.view.querySelector('.btn.primary')); } finally { f.close(); }
  f = await fixture({ page: { scan: Error('Click in your document where the citation goes, then try again.') }, state: { editor: undefined } });
  try { assert.match(f.view.textContent, /Click in your document/); assert.equal(f.view.querySelectorAll('.btn.primary').length, 1); } finally { f.close(); }
  f = await fixture({ page: { scan: { ok: true, document: { ...scanned, citations: [] } } } });
  try { assert.match(f.view.textContent, /No citations yet/); f.view.querySelector('.state .btn.primary').click(); assert.deepEqual(f.cites, [undefined]); assert.equal(f.calls.some(m => m.keyUi === 'document'), false); } finally { f.close(); }
});
test('Docs without its API guides the person to select the old list, then replaces the selection', async () => {
  let calls = 0;
  const f = await fixture({ page: { bibliography: () => (++calls === 1 ? { ok: true, needsSelection: true, notice: 'Select the old bibliography in Google Docs.' } : { ok: true, notice: 'Bibliography replaced' }) } });
  try {
    f.view.querySelector('.bib-card .btn.primary').click(); await tick(6);
    assert.equal(f.view.querySelectorAll('.guide .steps li').length, 2); assert.match(f.view.querySelector('.guide').textContent, /Select the old bibliography/);
    f.view.querySelector('.guide .btn.primary').click(); await tick(6);
    const requests = f.calls.filter(m => m.op === 'bibliography'); assert.equal(requests.length, 2); assert.equal(requests[1].args.selected, true); assert.equal(requests[1].args.mode, 'replace');
    assert.match(f.view.querySelector('.doc-outcome').textContent, /Bibliography replaced/);
  } finally { f.close(); }
});
test('a page that is no editor says so', async () => {
  const f = await fixture({ page: { scan: Error('Click in your document where the citation goes, then try again.') }, state: { editor: undefined, tab: { id: 1, url: 'https://example.org/article', title: 'Article' } } });
  try { assert.match(f.view.textContent, /No document here yet/); } finally { f.close(); }
});
