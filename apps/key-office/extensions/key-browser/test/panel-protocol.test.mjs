import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { panelProtocol: P } = createRequire(import.meta.url)('../src/panel-protocol.js');
test('requests carry one known operation and cannot be re-targeted by their arguments', () => {
  assert.deepEqual(P.request('scan'), { keyPanel: 'scan' });
  assert.deepEqual(P.request('reveal', { citationId: 'c1', keyPanel: 'insert' }), { keyPanel: 'reveal', citationId: 'c1' });
  assert.throws(() => P.request('eval'), /Unknown page request/);
});
test('scanned documents are bounded, typed and keep page strings as text', () => {
  const doc = P.normalizeDocument({ service: 'overleaf', citations: [
    { id: 'a', text: '\\cite{doe2024}', items: [{ key: 'doe2024', locator: '12', evil: 1 }] },
    { id: 'a', text: 'duplicate', items: [{ key: 'x' }] },
    { id: 'b', text: 'no sources', items: [{}] },
    { id: 'c', text: '(Roe, 2020)', href: 'javascript:alert(1)', items: [{ id: 's1', suppressAuthor: true }] },
  ], bibliography: { entries: ['Doe, J. (2024).', 3] }, bibFiles: ['refs.bib', '../x.tex'] });
  assert.equal(doc.service, 'overleaf');
  assert.deepEqual(doc.citations.map(c => c.id), ['a', 'c']);
  assert.deepEqual(doc.citations[0].items, [{ key: 'doe2024', locator: '12' }]);
  assert.equal(doc.citations[1].href, undefined); assert.equal(doc.citations[1].items[0].suppressAuthor, true);
  assert.deepEqual(doc.bibliography, { present: true, entries: ['Doe, J. (2024).'] });
  assert.deepEqual(doc.bibFiles, ['refs.bib']);
  assert.equal(P.normalizeDocument(null).service, 'editor');
});
test('responses without ok:true become errors with a next step', () => {
  assert.equal(P.normalizeResponse('insert', undefined).ok, false);
  assert.equal(P.normalizeResponse('insert', { ok: false, error: 'Read-only' }).error, 'Read-only');
  assert.deepEqual(P.normalizeResponse('insert', { ok: true, fallback: true, notice: 'Copied' }), { ok: true, fallback: true, notice: 'Copied' });
  assert.equal(P.normalizeResponse('refresh', { ok: true, updated: -1 }).updated, 0);
  assert.equal(P.normalizeResponse('scan', { ok: true }).document.citations.length, 0);
  assert.deepEqual(P.normalizeResponse('bibliography', { ok: true, needsSelection: true, notice: 'Select it' }), { ok: true, needsSelection: true, notice: 'Select it' });
  assert.deepEqual(P.normalizeResponse('insert', { ok: true, verified: false, confirming: true }), { ok: true, verified: false, confirming: true });
});
