import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
globalThis.KeyCitationLinks = require('../src/citation-links.ts');
const K = require('../src/model.js'); require('../src/editor.js'); require('../src/trigger.js'); require('../src/overleaf.js'); require('../src/google-docs.js'); require('../src/adapters.js'); require('../src/document-scan.js'); require('../src/google-docs-read.js'); require('../src/document-api.js');

// A review output as `review.output.insert` answers it (crates/key-review outputs/insert.rs).
const block = { html: '<table data-key-review="key://review/rv/output/sof"><tr><td>Pain</td></tr></table>', text: 'Pain: SMD −0.42', latex: '% key-review:rv/sof\n\\begin{tabular}{l}Pain\\end{tabular}', marker: 'key-review:rv/sof', link: 'key://review/rv/output/sof' };

test('a review block: rich editors get its HTML, code editors (Overleaf) its LaTeX with the marker line', () => {
  const { payload } = K.adapterInternals;
  const rich = payload({ mode: 'block', block }, true);
  assert.equal(rich.html, block.html);
  assert.equal(rich.text, block.text);
  const code = payload({ mode: 'block', block }, false);
  assert.match(code.text, /^% key-review:rv\/sof\n\\begin\{tabular\}/);
  assert.throws(() => payload({ mode: 'block', block: {} }, true), /empty block/);
  assert.equal(payload({ mode: 'block', block: { text: 'Methods <text>' } }, true).html, '<p>Methods &lt;text&gt;</p>');
});

test('the document API inserts a review block through the page insert, and refuses an empty one', async () => {
  const inserted = [];
  const host = { location: () => new URL('https://example.org/editor'), insert: async (args) => { inserted.push(args); return { ok: true, verified: true }; }, editor: async () => ({}), event: () => {}, unconfirmed: () => {} };
  const api = K.createDocumentApi(host);
  const ok = await api.handle('block', { block });
  assert.equal(ok.ok, true); assert.equal(ok.verified, true);
  assert.deepEqual(inserted, [{ mode: 'block', block }]);
  const bad = await api.handle('block', {});
  assert.equal(bad.ok, false); assert.match(bad.error, /no review output/);
});
