import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), { JSDOM } = require('jsdom');
globalThis.KeyCitationLinks ??= require('../src/citation-links.ts');
const K = require('../src/model.js'); require('../src/editor.js'); require('../src/google-docs.js'); require('../src/adapters.js'); require('../src/document-scan.js');
const citation = { text: '(Doe <&>, 2024)', href: 'https://cite.test/r/-?k=s&w=w&m=e30', ids: ['s'], bibliography: { text: 'Doe (2024). Evidence.\nLee (2023). Research.', entries: [{ id: 's', text: 'Doe (2024). Evidence.' }, { id: 's2', text: 'Lee (2023). Research.' }], html: '<div class="csl-bib-body"><p onclick="bad()"><i>Evidence</i><script>bad()</script></p><p><a href="javascript:bad()">Research</a></p></div>' } };
function fixture(acknowledge = true) {
  const dom = new JSDOM(readFileSync(new URL('fixtures/google-docs.html', import.meta.url), 'utf8'), { url: 'https://docs.google.com/document/d/fixture/edit' });
  const doc = dom.window.document, inner = doc.querySelector('iframe').contentDocument;
  inner.body.innerHTML = '<div contenteditable="true">input sink</div>';
  const target = inner.querySelector('div'), received = [];
  inner.defaultView.DataTransfer = class { values = new Map(); setData(type, value) { this.values.set(type, value); } getData(type) { return this.values.get(type) ?? ''; } };
  inner.defaultView.ClipboardEvent = class extends inner.defaultView.Event { constructor(type, init) { super(type, init); this.clipboardData = init.clipboardData; } };
  target.addEventListener('paste', event => { if (acknowledge) event.preventDefault(); received.push({ html: event.clipboardData.getData('text/html'), text: event.clipboardData.getData('text/plain'), focused: inner.activeElement === target }); });
  return { dom, doc, target, received, before: doc.querySelector('.kix-appview-editor').innerHTML };
}
test('Docs receives one rich/plain linked citation through its focused hidden input', () => {
  const f = fixture();
  try {
    const saved = K.adapterOperation('save', {}, f.doc); assert.equal(saved.kind, 'google-docs');
    assert.deepEqual(K.adapterOperation('insert', { handle: saved.handle, citation, settings: {} }, f.doc), { ok: true, service: 'google-docs', acknowledged: true, verified: false });
    assert.equal(f.received.length, 1); assert.equal(f.received[0].focused, true); assert.equal(f.received[0].text, citation.text);
    const html = new JSDOM(f.received[0].html); assert.equal(html.window.document.querySelector('a').href, citation.href); assert.equal(html.window.document.querySelector('a').textContent, citation.text); html.window.close();
    assert.equal(f.doc.querySelector('.kix-appview-editor').innerHTML, f.before);
  } finally { f.dom.window.close(); }
});
test('bibliography paste preserves formatted reference text, strips active HTML and leaves existing lists alone', () => {
  const f = fixture();
  try {
    const saved = K.adapterOperation('save', {}, f.doc); K.adapterOperation('insert', { handle: saved.handle, mode: 'bibliography', bibliography: citation.bibliography, settings: {} }, f.doc);
    assert.equal(f.received[0].text, `\nReferences\n${citation.bibliography.entries.map(e => e.text).join('\n')}`); assert.match(f.received[0].html, /^<p><\/p><h2>References<\/h2>/); assert.match(f.received[0].html, /<i>Evidence<\/i>/); assert.doesNotMatch(f.received[0].html, /script|onclick|javascript:/);
    assert.equal(f.doc.querySelector('.kix-reference-list').textContent, 'Existing reference list'); assert.equal(f.doc.querySelector('.kix-appview-editor').innerHTML, f.before);
  } finally { f.dom.window.close(); }
});
test('stale inputs and invalid links are refused; an unacknowledged paste is reported for confirmation', () => {
  const f = fixture();
  try {
    let saved = K.adapterOperation('save', {}, f.doc); assert.throws(() => K.adapterOperation('insert', { handle: saved.handle, citation: { ...citation, href: 'javascript:bad()' } }, f.doc), /invalid/); assert.equal(f.received.length, 0);
    saved = K.adapterOperation('save', {}, f.doc); f.target.remove(); assert.throws(() => K.adapterOperation('insert', { handle: saved.handle, citation }, f.doc), /replaced/);
    assert.equal(f.doc.querySelector('.kix-appview-editor').innerHTML, f.before);
  } finally { f.dom.window.close(); }
  const unhandled = fixture(false); try { const saved = K.adapterOperation('save', {}, unhandled.doc); assert.equal(K.adapterOperation('insert', { handle: saved.handle, citation }, unhandled.doc).acknowledged, false); } finally { unhandled.dom.window.close(); }
});
test('a selected Key citation in Docs is read through a synthetic copy and removed through a synthetic cut', () => {
  const f = fixture(), wrapped = `https://www.google.com/url?q=${encodeURIComponent(citation.href)}&sa=D`, cuts = [];
  f.target.addEventListener('copy', event => { event.preventDefault(); event.clipboardData.setData('text/html', `<span><a href="${wrapped}">(Doe, 2024</a>; <a href="${citation.href}">2025)</a></span>`); event.clipboardData.setData('text/plain', '(Doe, 2024; 2025)'); });
  f.target.addEventListener('cut', event => { event.preventDefault(); cuts.push(true); });
  try {
    const saved = K.adapterOperation('save', {}, f.doc);
    assert.equal(saved.kind, 'google-docs'); assert.equal(saved.at.format, 'link'); assert.equal(saved.at.text, '(Doe, 2024; 2025)'); assert.deepEqual(saved.at.items.map(i => i.id), ['s']);
    assert.deepEqual(K.adapterOperation('remove', { handle: saved.handle }, f.doc), { ok: true, removed: true, service: 'google-docs', acknowledged: true, verified: false });
    assert.equal(cuts.length, 1); assert.equal(f.doc.querySelector('.kix-appview-editor').innerHTML, f.before);
  } finally { f.dom.window.close(); }
});
test('a Docs selection without a Key link is no citation; an unanswered copy leaves the cursor insert as before', () => {
  const f = fixture();
  try {
    assert.equal(K.docsCitationIn({ html: '<a href="https://example.com/x">x</a>', text: 'x' }, f.doc), null);
    assert.equal(K.docsCitationIn({ html: '<a href="javascript:bad()">x</a>' }, f.doc), null);
    const saved = K.adapterOperation('save', {}, f.doc); assert.equal(saved.at, undefined);
    K.adapterOperation('insert', { handle: saved.handle, citation, settings: {} }, f.doc); assert.equal(f.received.length, 1);
  } finally { f.dom.window.close(); }
});
