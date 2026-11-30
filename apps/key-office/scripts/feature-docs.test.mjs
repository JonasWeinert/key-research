import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const features = ['media-sources', 'files-and-terminal', 'citation-links', 'browser-extension', 'keyboard'];
const streams = ['a0-db-paging', 'a1-media', 'a2-files', 'a3-citations', 'a4-browser', 'a5-keys'];
const read = name => readFileSync(resolve(root, name), 'utf8');
test('feature guides disclose pending visual verification and have resolvable local links', () => {
  for (const name of [...features.map(f => `docs/${f}.md`), 'apps/key-office/extensions/key-browser/README.md']) {
    const text = read(name);
    assert.match(text.replace(/\s+/g, ' '), /unverified|not.*(?:captured|passed)/i, name);
    assert.match(text, /specimen:shots/, name);
    for (const match of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
      const href = match[1];
      if (/^(?:https?:|#)/.test(href)) continue;
      assert.ok(existsSync(resolve(dirname(resolve(root, name)), href.split('#')[0])), `${name}: ${href}`);
    }
  }
});
test('retired streams retain progress while the active reconciliation keeps its audit', () => {
  for (const stream of streams) {
    const text = read(`docs/program/${stream}.md`);
    assert.match(text, /^## Progress$/m, stream);
    assert.doesNotMatch(text, /^## (?:Plan|Checklist|Dependencies|Headless)/m, stream);
  }
  const active = read('docs/program/a9-reconcile.md');
  assert.match(active, /^## Checklist$/m);
  assert.match(active, /BLOCKED:.*Wave A registrations/);
  assert.match(read('docs/keyboard.md'), /whole-app audit remains open/i);
  assert.match(read('docs/keyboard.md'), /commands\/coverage\.md/);
});
