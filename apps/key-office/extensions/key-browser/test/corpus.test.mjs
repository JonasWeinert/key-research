import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { options, capturePlan, capturePage } from '../scripts/refresh-page-corpus';
const { entries } = JSON.parse(await readFile(new URL('./corpus/inventory.json', import.meta.url)));
test('inventory preserves every observed capture, including failures and missing files', async () => {
  const names = new Set();
  for (const e of entries) {
    assert.match(e.name, /^[a-z][a-z0-9-]+$/); assert.ok(!names.has(e.name)); names.add(e.name);
    assert.match(e.url || e.finalUrl, /^https:\/\//); assert.ok(['page', 'capture-failed', 'not-found', 'bot-check', 'access-denied', 'section', 'paywall'].includes(e.outcome));
    if (e.error) assert.equal(e.outcome, 'capture-failed');
  }
  const local = new URL('../../../../../target/page-corpus/index.json', import.meta.url);
  let observed; try { observed = JSON.parse(await readFile(local)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (observed) {
    assert.deepEqual(entries.map(e => e.name), observed.map(e => e.name));
    for (const e of entries) for (const [flag, suffix] of [['htmlPresent','html'],['screenshotPresent','png']]) {
      const present = await access(new URL(`${e.name}.${suffix}`, local)).then(() => true, () => false); assert.equal(e[flag], present, `${e.name}.${suffix}`);
    }
  }
  assert.ok(entries.length >= 59);
});
test('refresh is headless by construction and validates its explicit capture plan', () => {
  assert.equal(capturePlan(entries).length, entries.length);
  assert.equal(capturePlan(entries, ['nature-article'])[0].url, entries.find(e => e.name === 'nature-article').url);
  assert.throws(() => capturePlan(entries, ['missing']), /Unknown corpus/);
  assert.throws(() => options(['--headed']), /Unknown/);
  assert.throws(() => options(['--out']), /Missing/);
  assert.throws(() => options(['--timeout','0']), /Timeout/);
  assert.equal(options(['--plan','--only','nature-article']).plan, true);
});
test('failed navigation is recorded, never substituted with invented article metadata', async () => {
  const out = await mkdtemp(join(tmpdir(), 'key-corpus-test-'));
  let closed = false;
  const context = { newPage: async () => ({ goto: async () => { throw Error('Network unavailable'); }, url: () => 'about:blank', title: async () => '', close: async () => { closed = true; } }) };
  try { const result = await capturePage(context, { name: 'failed', url: 'https://example.test/' }, out, 1000); assert.equal(result.outcome, 'capture-failed'); assert.equal(result.htmlPresent, false); assert.equal(result.title, ''); assert.equal(result.error, 'Network unavailable'); assert.equal(closed, true); }
  finally { await rm(out, { recursive: true, force: true }); }
});
