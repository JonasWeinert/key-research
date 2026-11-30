import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { worker } from './worker.mjs';
const require = createRequire(import.meta.url), { JSDOM } = require('jsdom');
const K = require('../src/model.js'); require('../src/editor.js'); require('../src/overleaf.js'); require('../src/adapters.js');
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
