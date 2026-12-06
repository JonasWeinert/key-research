import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url), source = require('../src/citation-links.ts');
const fixtures = JSON.parse(readFileSync(new URL('../../../../../sites/cite/shared/fixtures.json', import.meta.url)));
test('the source and both packaged extension ports pass every shared Rust/D1 fixture', () => {
  const output = mkdtempSync(join(tmpdir(), 'key-link-package-'));
  try {
  execFileSync(process.execPath, [new URL('../build.mjs', import.meta.url).pathname], { env: { ...process.env, KEY_BROWSER_BUILD_DIR: output } });
  const ports = [source];
  for (const browser of ['chrome', 'firefox']) {
    const context = vm.createContext({ URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa });
    vm.runInContext(readFileSync(join(output, browser, 'citation-links.js'), 'utf8'), context);
    ports.push(context.KeyCitationLinks);
  }
  for (const port of ports) for (const fixture of fixtures) {
    assert.equal(port.build(fixture.origin, fixture.link), fixture.href);
    assert.deepEqual(JSON.parse(JSON.stringify(port.parse(fixture.origin, fixture.href))), fixture.link);
    assert.equal(port.citationHref({ href: fixture.href }), fixture.href);
    assert.throws(() => port.citationHref({ href: fixture.href + '&k=duplicate' }));
    assert.throws(() => port.citationHref({ href: fixture.href, ids: ['wrong'] }));
  }
  } finally { rmSync(output, { recursive: true, force: true }); }
});
test('normalization preserves citation groups and locator data', () => {
  const fixture = fixtures[0], items = [{ id: fixture.link.keyId, locator: '12', prefix: 'see' }, { id: 'second', suffix: '!' }];
  const href = fixture.href + '&cite=' + encodeURIComponent(JSON.stringify(items)).replace(/!/g, '%21');
  assert.equal(source.citationHref({ href, ids: items.map(i => i.id), workspace: { id: fixture.link.workspaceId } }), href);
  assert.throws(() => source.citationHref({ href, workspace: { id: 'wrong' } }));
});
test('a citation of one link per work keeps each link\'s group and works, and comes as Key wrote it', () => {
  const groups = JSON.parse(readFileSync(new URL('../../../../../sites/cite/shared/group-fixtures.json', import.meta.url)));
  const href = groups[0].href;
  assert.equal(source.citationHref({ href }), href);
  assert.throws(() => source.citationHref({ href: href.replace(/n=1/, 'n=0') }));
  const pieces = [{ text: '(Another; ', href: href.replace(/n=1/, 'n=0').replace(/k=[^&]+/, 'k=another') }, { text: 'Source 1, p. 12)', href }];
  const citation = { text: '(Another; Source 1, p. 12)', pieces: [{ text: pieces[1].text, href }], html: '<a>x</a>', markdown: '[x](y)' };
  assert.equal(source.citationWritten({ ...citation, text: 'Source 1, p. 12)' }).html, '<a>x</a>');
  assert.equal(source.citationWritten({ ...citation, text: 'different' }), undefined, 'pieces that do not make the text are not used');
  assert.equal(source.citationWritten({ text: 'x' }), undefined);
  assert.throws(() => source.citationWritten({ text: 'x', pieces: [{ text: 'x', href: 'https://evil.test/r/x' }], html: '', markdown: '' }));
});
