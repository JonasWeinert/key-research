import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { worker } from './worker.mjs';
const require = createRequire(import.meta.url), { JSDOM } = require('jsdom');
const K = require('../src/model.js'); require('../src/editor.js'); require('../src/overleaf.js'); require('../src/adapters.js'); require('../src/document-scan.js');
const citation = { text: '(Doe, 2024)', keys: ['doe2024'], bibtex: '@article{doe2024,title={New evidence}}', workspace: { id: 'w' } };
async function fixture({ readOnly = false } = {}) {
  const dom = new JSDOM(readFileSync(new URL('fixtures/overleaf.html', import.meta.url), 'utf8'), { url: 'https://www.overleaf.com/project/fixture', pretendToBeVisual: true });
  const previous = new Map();
  for (const key of ['window', 'document', 'MutationObserver', 'getComputedStyle']) { previous.set(key, globalThis[key]); globalThis[key] = key === 'window' ? dom.window : key === 'document' ? dom.window.document : key === 'getComputedStyle' ? dom.window.getComputedStyle.bind(dom.window) : dom.window[key]; }
  dom.window.Range.prototype.getClientRects = () => []; dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();
  const { EditorState } = await import('@codemirror/state'), { EditorView } = await import('@codemirror/view'), { history, undo } = await import('@codemirror/commands');
  const doc = dom.window.document, documents = JSON.parse(doc.querySelector('#fixture-documents').textContent), states = new Map(Object.entries(documents).map(([name, text]) => [name, EditorState.create({ doc: text, extensions: [history(), EditorState.readOnly.of(readOnly && name === 'references.bib')] })]));
  const view = new EditorView({ state: states.get('main.tex'), parent: doc.querySelector('#editor') }); let current = 'main.tex', transactions = 0;
  const dispatch = view.dispatch.bind(view); view.dispatch = (...args) => { if (args[0]?.changes) transactions++; dispatch(...args); };
  for (const node of doc.querySelectorAll('[data-file-name]')) node.querySelector('button').onclick = () => {
    states.set(current, view.state); current = node.dataset.fileName;
    for (const row of doc.querySelectorAll('[data-file-name]')) row.setAttribute('aria-selected', String(row === node));
    view.setState(states.get(current));
  };
  view.dispatch({ selection: { anchor: 7 } }); view.focus(); view.scrollDOM.scrollTop = 137; view.scrollDOM.scrollLeft = 21;
  return { dom, doc, view, documents, undo, current: () => current, transactions: () => transactions, close() { view.destroy(); dom.window.close(); for (const [key, value] of previous) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } } };
}
test('real CM6 source and bibliography transactions preserve unsaved documents, cursor, scroll and undo', async () => {
  const f = await fixture();
  try {
    const saved = K.adapterOperation('save', {}, f.doc); assert.deepEqual(saved.overleaf.files, ['references.bib', 'extra.bib']);
    const pending = await K.adapterOperation('insert', { handle: saved.handle, citation, settings: { citeCommand: 'citep', bibliography: 'references.bib' } }, f.doc);
    assert.equal(f.current(), 'references.bib'); assert.equal(pending.existing, f.documents['references.bib']); assert.equal(pending.incoming, citation.bibtex);
    const patched = '% unsaved bibliography\n@article{existing,title={An unsaved reference}}\n' + citation.bibtex;
    assert.deepEqual(await K.adapterOperation('bibliography', { handle: saved.handle, text: patched }, f.doc), { ok: true });
    assert.equal(f.current(), 'main.tex'); assert.equal(f.view.state.doc.toString(), 'Before \\citep{doe2024}' + f.documents['main.tex'].slice(7));
    assert.equal(f.view.state.selection.main.anchor, 7 + '\\citep{doe2024}'.length); assert.equal(f.view.scrollDOM.scrollTop, 137); assert.equal(f.view.scrollDOM.scrollLeft, 21);
    assert.equal(f.transactions(), 2, 'one source transaction and one bibliography transaction');
    f.doc.querySelector('[data-file-name="references.bib"] button').click(); assert.equal(f.view.state.doc.toString(), patched);
    assert.equal(f.undo(f.view), true); assert.equal(f.view.state.doc.toString(), f.documents['references.bib']);
  } finally { f.close(); }
});
for (const condition of ['missing', 'read-only', 'stale']) test(`${condition} bibliography preserves its text and returns clipboard fallback with restored source`, async () => {
  const f = await fixture({ readOnly: condition === 'read-only' });
  try {
    const saved = K.adapterOperation('save', {}, f.doc);
    const result = await K.adapterOperation('insert', { handle: saved.handle, citation, settings: { bibliography: condition === 'missing' ? 'missing.bib' : 'references.bib' } }, f.doc);
    let final = result;
    if (condition === 'stale') {
      f.view.dispatch({ changes: { from: 0, insert: '% concurrent unsaved edit\n' } });
      final = await K.adapterOperation('bibliography', { handle: saved.handle, text: 'must not overwrite' }, f.doc);
    }
    assert.equal(final.clipboardText, citation.bibtex); assert.ok(final.notice); assert.equal(f.current(), 'main.tex');
    assert.equal(f.view.state.selection.main.anchor, 7 + '\\cite{doe2024}'.length); assert.equal(f.view.scrollDOM.scrollTop, 137);
    f.doc.querySelector('[data-file-name="references.bib"] button').click();
    assert.equal(f.view.state.doc.toString(), (condition === 'stale' ? '% concurrent unsaved edit\n' : '') + f.documents['references.bib']);
  } finally { f.close(); }
});
test('the worker sends bibliography text only through the narrow authenticated Rust route and remembers the project choice', async () => {
  const calls = [], w = worker({ token: 'secret', fetch: async (url, init) => { calls.push([url, JSON.parse(init.body)]); assert.equal(init.headers.authorization, 'Bearer secret'); return { ok: true, json: async () => ({ text: 'patched by Rust' }) }; }, setup(api) {
    api.scripting = { executeScript: async options => { if (options.files) return []; const [operation, args] = options.args; calls.push([operation, args]); return [{ result: { result: operation === 'insert' ? { pendingBibliography: true, existing: 'old', incoming: 'new' } : { ok: true } } }]; } };
  } });
  const sender = { id: 'key-test', tab: { id: 4 }, frameId: 0, url: 'https://www.overleaf.com/project/fixture' };
  const result = await new Promise(resolve => w.events.get('message')({ keyContent: true, action: 'editor', operation: 'insert', args: { handle: 'h', citation, settings: { bibliography: 'references.bib' } } }, sender, resolve));
  assert.equal(result.ok, true); assert.deepEqual(calls.find(([url]) => url.endsWith('/bibtex'))[1], { existing: 'old', incoming: 'new', workspaceId: 'w' });
  assert.equal(calls.find(([operation]) => operation === 'bibliography')[1].text, 'patched by Rust'); assert.equal(w.local.overleafBibliographies['https://www.overleaf.com/project/fixture'], 'references.bib');
});

// The file tree as overleaf.com renders it today (checked in a signed-in project, 2026-11-30).
const realTree = `<ul class="list-unstyled file-tree-folder-list file-tree-list" role="tree" data-testid="file-tree-list-root"><div class="file-tree-folder-list-inner">
 <li role="treeitem" class="" aria-selected="false" aria-label="Jonas_MRDRAFT_V2CW.tex" tabindex="0"><div class="entity" role="presentation" draggable="true" data-file-id="a" data-file-type="doc"><div class="entity-name entity-name-react" role="presentation"><div class="file-tree-entity-details"><span class="material-symbols file-tree-icon unfilled" aria-hidden="true">description</span><div class="item-name"><span>Jonas_MRDRAFT_V2CW.tex</span></div></div></div></div></li>
 <li role="treeitem" class="selected" aria-selected="true" aria-label="main.tex" tabindex="0"><div class="entity" role="presentation" data-file-id="b" data-file-type="doc"><div class="entity-name entity-name-react" role="presentation"><div class="file-tree-entity-details"><span class="material-symbols file-tree-icon unfilled" aria-hidden="true">description</span><div class="item-name"><span>main.tex</span></div></div><button type="button" class="entity-menu-toggle" aria-label="Menu"><span class="material-symbols" aria-hidden="true">more_vert</span><span class="visually-hidden">Menu</span></button></div></div></li>
 <li role="treeitem" class="" aria-selected="false" aria-label="name.bib" tabindex="0"><div class="entity" role="presentation" data-file-id="c" data-file-type="doc"><div class="entity-name entity-name-react" role="presentation"><div class="file-tree-entity-details"><span class="material-symbols file-tree-icon unfilled" aria-hidden="true">book_5</span><div class="item-name"><span>name.bib</span></div></div></div></div></li>
 <li role="treeitem" aria-expanded="true" aria-selected="false" aria-label="chapters" tabindex="0"><div class="entity" role="presentation"><div class="entity-name entity-name-react" role="presentation"><div class="file-tree-entity-details"><span class="material-symbols file-tree-icon" aria-hidden="true">folder</span><div class="item-name"><span>chapters</span></div></div></div></div>
  <ul class="list-unstyled file-tree-folder-list" role="group"><li role="treeitem" aria-selected="false" aria-label="main.tex" tabindex="0"><div class="entity" role="presentation"><div class="entity-name entity-name-react" role="presentation"><div class="file-tree-entity-details"><span class="material-symbols file-tree-icon unfilled" aria-hidden="true">description</span><div class="item-name"><span>main.tex</span></div></div></div></div></li>
  <li role="treeitem" aria-selected="false" aria-label="name.bib" tabindex="0"><div class="entity" role="presentation"><div class="entity-name entity-name-react" role="presentation"><div class="file-tree-entity-details"><span class="material-symbols file-tree-icon unfilled" aria-hidden="true">book_5</span><div class="item-name"><span>name.bib</span></div></div></div></div></li></ul></li>
</div></ul><div class="ide-react-editor-content"><div class="editor-pane"></div></div>`;
async function realFixture() {
  const dom = new JSDOM(`<!doctype html><body>${realTree}</body>`, { url: 'https://www.overleaf.com/project/0123456789abcdef01234567', pretendToBeVisual: true });
  const previous = new Map();
  for (const key of ['window', 'document', 'MutationObserver', 'getComputedStyle']) { previous.set(key, globalThis[key]); globalThis[key] = key === 'window' ? dom.window : key === 'document' ? dom.window.document : key === 'getComputedStyle' ? dom.window.getComputedStyle.bind(dom.window) : dom.window[key]; }
  dom.window.Range.prototype.getClientRects = () => []; dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();
  const { EditorState } = await import('@codemirror/state'), { EditorView } = await import('@codemirror/view');
  const doc = dom.window.document, texts = { 'main.tex': 'Hello \n', 'name.bib': '' }, states = new Map(Object.entries(texts).map(([n, t]) => [n, EditorState.create({ doc: t })]));
  const view = new EditorView({ state: states.get('main.tex'), parent: doc.querySelector('.editor-pane') });
  let current = 'main.tex', menu = 0;
  // Overleaf's store and tree flip at once; the shared view gets one more transaction on the old
  // document, then takes the new one ~100 ms later (measured on overleaf.com).
  const items = new Map([['editor.open_doc_id', { value: 'b' }], ['editor.open_doc_name', { value: 'main.tex' }]]);
  dom.window.overleaf = { unstable: { store: { items } } };
  for (const li of doc.querySelectorAll('li[role=treeitem]')) li.querySelector('.entity').addEventListener('click', event => {
    if (event.target.closest('.entity-menu-toggle')) { menu++; return; }
    const name = li.getAttribute('aria-label'); if (!texts[name] && texts[name] !== '' || li.closest('[role=group]')) return;
    states.set(current, view.state);
    for (const other of doc.querySelectorAll('li[role=treeitem]')) { other.setAttribute('aria-selected', String(other === li)); other.classList.toggle('selected', other === li); }
    items.set('editor.open_doc_id', { value: li.querySelector('[data-file-id]').getAttribute('data-file-id') }); items.set('editor.open_doc_name', { value: name });
    setTimeout(() => view.dispatch({ selection: view.state.selection }), 20);
    setTimeout(() => { current = name; view.setState(states.get(name)); }, 120);
  });
  view.dispatch({ selection: { anchor: 6 } }); view.focus();
  return { doc, view, current: () => current, menu: () => menu, close() { view.destroy(); dom.window.close(); for (const [key, value] of previous) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } } };
}
test('the real Overleaf tree: names and selection come from aria-label, never icon or menu text, each file once', async () => {
  const f = await realFixture();
  try {
    const { files, nameOf, selected } = K.overleafTree;
    assert.deepEqual(files(f.doc).map(nameOf), ['Jonas_MRDRAFT_V2CW.tex', 'main.tex', 'name.bib', 'chapters/main.tex', 'chapters/name.bib']);
    assert.equal(nameOf(selected(f.doc)), 'main.tex');
    assert.deepEqual(K.overleafInfo(f.doc), { original: 'main.tex', files: ['name.bib', 'chapters/name.bib'] });
    for (const name of files(f.doc).map(nameOf)) assert.doesNotMatch(name, /description|book_5|more_vert|Menu|folder/);
  } finally { f.close(); }
});
test('the real Overleaf tree: opening the .bib clicks its name, not the selected file’s menu, and insertion completes', async () => {
  const f = await realFixture();
  try {
    const saved = K.adapterOperation('save', {}, f.doc); assert.deepEqual(saved.overleaf.files, ['name.bib', 'chapters/name.bib']);
    const pending = await K.adapterOperation('insert', { handle: saved.handle, citation, settings: { bibliography: 'name.bib' } }, f.doc);
    assert.equal(f.current(), 'name.bib'); assert.equal(f.menu(), 0, 'the menu button was never clicked');
    assert.deepEqual([pending.existing, pending.incoming], ['', citation.bibtex]);
    assert.deepEqual(await K.adapterOperation('bibliography', { handle: saved.handle, text: citation.bibtex }, f.doc), { ok: true });
    assert.equal(f.current(), 'main.tex'); assert.equal(f.view.state.doc.toString(), 'Hello \\cite{doe2024}\n');
    // The entry went into the .bib, never into the .tex that the shared view still held.
    f.doc.querySelector('li[aria-label="name.bib"] .entity-name').click(); await new Promise(r => setTimeout(r, 200));
    assert.equal(f.view.state.doc.toString(), citation.bibtex);
  } finally { f.close(); }
});
test('the real Overleaf tree: nothing is written when the store says another file is open', async () => {
  const f = await realFixture();
  try {
    const saved = K.adapterOperation('save', {}, f.doc);
    await K.adapterOperation('insert', { handle: saved.handle, citation, settings: { bibliography: 'name.bib' } }, f.doc);
    // Overleaf moved on to another document before Key's merge came back.
    f.doc.defaultView.overleaf.unstable.store.items.set('editor.open_doc_id', { value: 'a' });
    const answer = await K.adapterOperation('bibliography', { handle: saved.handle, text: citation.bibtex }, f.doc);
    assert.equal(answer.clipboardText, citation.bibtex); assert.match(answer.notice, /nothing was written/);
  } finally { f.close(); }
});

test('Cite in a \\cite command edits it: its keys go to Key, the command and notes stay, Remove takes it out', async () => {
  const f = await fixture();
  try {
    f.view.dispatch({ selection: { anchor: 12 } });
    const saved = K.adapterOperation('save', {}, f.doc);
    assert.deepEqual(saved.at, { format: 'latex', text: '\\cite{existing}', command: 'cite', keys: ['existing'] });
    const pending = await K.adapterOperation('insert', { handle: saved.handle, edit: true, citation: { ...citation, keys: ['existing', 'doe2024'] }, settings: { citeCommand: 'citep', bibliography: 'references.bib' } }, f.doc);
    await K.adapterOperation('bibliography', { handle: saved.handle, text: pending.existing }, f.doc);
    assert.equal(f.view.state.doc.toString().split('\n')[0], 'Before \\cite{existing,doe2024} after');
    f.view.dispatch({ changes: { from: 7, to: 30, insert: '\\citep[see][p.~4]{a,b}' }, selection: { anchor: 25 } });
    const again = K.adapterOperation('save', {}, f.doc);
    assert.deepEqual(again.at.keys, ['a', 'b']);
    assert.equal(await K.adapterOperation('remove', { handle: again.handle }, f.doc).then(r => r.removed), true);
    assert.equal(f.view.state.doc.toString().split('\n')[0], 'Before  after');
  } finally { f.close(); }
});
test('a cursor outside any citation is not in one; the notes of a citation are kept when it is edited', () => {
  const text = 'See \\citep[see][p.~4]{a,b} and [@doe2024; @roe2020, p. 3].';
  assert.equal(K.citationAt(text, 2), null);
  assert.equal(K.citationAt(text, 4), null, 'at its edge the cursor is beside the citation, not in it');
  const at = K.citationAt(text, 10);
  assert.deepEqual([at.from, at.to, at.head, at.keys], [4, 26, '\\citep[see][p.~4]', ['a', 'b']]);
  assert.equal(K.citationText({ keys: ['a', 'c'] }, { plainFormat: 'latex', latexHead: at.head }), '\\citep[see][p.~4]{a,c}');
  assert.equal(K.citationText({ keys: ['a'] }, { plainFormat: 'latex', latexHead: '\\input{x}\\cite' }), '\\cite{a}', 'only a cite head is kept');
  assert.deepEqual(K.citationAt(text, 40).keys, ['doe2024', 'roe2020']);
});
