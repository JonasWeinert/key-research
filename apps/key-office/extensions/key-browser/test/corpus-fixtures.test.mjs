import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { JSDOM, VirtualConsole } from 'jsdom';
import { trim } from '../scripts/trim-page-corpus.mjs';
const root = new URL('./corpus/fixtures/', import.meta.url);
const { entries } = JSON.parse(await readFile(new URL('./corpus/inventory.json', import.meta.url)));
const provenance = JSON.parse(await readFile(new URL('provenance.json', root)));
test('every corpus record has a reviewed expected-metadata file and capture failures stay explicit', async () => {
  for (const entry of entries) {
    const e = JSON.parse(await readFile(new URL(`${entry.name}.expected.json`, root)));
    assert.equal(e.name, entry.name); assert.equal(e.outcome, entry.outcome); assert.ok(e.audit);
    if (entry.htmlPresent) {
      assert.ok(e.expected.fields.itemType); assert.ok(Array.isArray(e.expected.authors)); assert.equal(typeof e.expected.identifiers, 'object');
      for (const key of ['title','containerTitle','date','abstract']) assert.ok(key in e.expected.fields, `${entry.name}: ${key}`);
      for (const key of ['title','authors','containerTitle','date','abstract','identifiers']) assert.ok(key in e.evidence, `${entry.name}: evidence ${key}`);
    } else { assert.equal(e.expected, null); assert.match(e.audit, /no article link found/); }
  }
});
test('committed fixtures contain only bounded metadata, bylines and identifiers', async () => {
  const files = (await readdir(root)).filter(f => f.endsWith('.html'));
  assert.equal(files.length, entries.filter(e => e.htmlPresent).length);
  for (const name of files) {
    const html = await readFile(new URL(name, root), 'utf8');
    const proof = provenance.find(e => `${e.name}.html` === name); assert.ok(proof);
    assert.equal(createHash('sha256').update(html).digest('hex'), proof.fixtureSha256);
    const w = new JSDOM(html, { virtualConsole: new VirtualConsole() }).window;
    try {
      for (const script of w.document.scripts) { assert.equal(script.type, 'application/ld+json'); const data = JSON.parse(script.textContent); assert.doesNotMatch(JSON.stringify(data), /"(?:articleBody|transcript|comment|review)":/); }
      assert.equal(w.document.querySelectorAll('iframe,form,input,style,video,audio').length, 0, name);
      assert.ok(html.length < 70000, `${name} too large`);
      assert.ok(w.document.body.textContent.length < 18000, `${name} has too much prose`);
      for (const m of w.document.querySelectorAll('meta')) assert.doesNotMatch(m.name, /csrf|token|session|api.?key/i);
    } finally { w.close(); }
  }
});
test('trimmer strips executable/session/body content while preserving bibliographic evidence', () => {
  const html = trim('<html><head><meta name="csrf-token" content="private"><meta name="citation_title" content="Work"><script>private()</script><script type="application/ld+json">{"@type":"Article","headline":"Work","articleBody":"Copyright body","author":{"name":"Jane Doe"}}</script></head><body><article><h1>Work</h1><p>Copyright body</p><div class="byline">Jane Doe</div><form><input value="private"></form></article></body></html>');
  assert.doesNotMatch(html, /private|Copyright body|articleBody/); assert.match(html, /citation_title/); assert.match(html, /Jane Doe/);
});
