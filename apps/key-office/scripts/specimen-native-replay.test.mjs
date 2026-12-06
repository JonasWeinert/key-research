import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, readdir, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReplay, tokenBlocks, replaySources, makeReplayDirectory, mockChrome, nativeMetrics } from './specimen-native-replay.mjs';
import { JSDOM } from 'jsdom';

test('native replay refuses baseline paths and symlink descendants before creating files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'key-native-replay-path-'));
  try {
    const baseline = join(root, 'baseline'), link = join(root, 'alias');
    await mkdir(baseline); await symlink(baseline, link);
    for (const output of [baseline, join(baseline, 'new'), join(link, 'new', 'child')]) await assert.rejects(makeReplayDirectory(output, baseline), /immutable baseline/);
    assert.deepEqual(await readdir(baseline), []);
    const output = await makeReplayDirectory(join(root, 'safe', 'nested'), baseline);
    assert.deepEqual(await readdir(output), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('native replay uses the real options page and matching fixture state in both themes', async () => {
  const html = await readFile(new URL('../extensions/key-browser/src/options.html', import.meta.url), 'utf8');
  const model = await readFile(new URL('../extensions/key-browser/src/model.js', import.meta.url), 'utf8');
  const options = await readFile(new URL('../extensions/key-browser/src/options.js', import.meta.url), 'utf8');
  for (const theme of ['light', 'dark']) {
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://key-extension.test/options.html' });
    try {
      dom.window.eval(`(${mockChrome.toString()})(${JSON.stringify({ theme })})`);
      dom.window.eval(model); await dom.window.eval(options);
      const doc = dom.window.document;
      await new Promise(resolve => dom.window.setTimeout(resolve, 0));
      assert.equal(doc.querySelector('#connection-label').textContent, 'Connected');
      assert.equal(doc.querySelector('#pair-detail').textContent, 'Connected to Key, library Research.');
      assert.equal(doc.documentElement.dataset.theme, theme);
      // Plain text format is a segmented radio group since the settings page redesign.
      doc.querySelector('#plainFormat [data-value="latex"]').click();
      await new Promise(resolve => dom.window.setTimeout(resolve, 0));
      assert.equal(doc.querySelector('#notice').textContent, 'Saved');
      assert.equal(doc.querySelector('#plainFormat [data-value="latex"]').getAttribute('aria-checked'), 'true');
      dom.window.matchMedia = () => ({ matches: theme === 'dark' });
      Object.defineProperty(dom.window.document, 'fonts', { value: { status: 'loaded' } });
      const before = dom.serialize();
      const metrics = dom.window.eval(`(${nativeMetrics.toString()})()`);
      assert.equal(metrics.dark, theme === 'dark');
      assert.equal(metrics.fonts, 'loaded');
      assert.deepEqual(Array.from(metrics.controls, control => [control.id, control.value]), [['defaultWorkspace', 'w'], ['defaultCollection', ''], ['citeCommand', 'cite']]);
      assert.equal(dom.serialize(), before, 'Reading metrics must not mutate DOM or styles');
    } finally { dom.window.close(); }
  }
});

test('native replay builds the original page files and token-only stylesheet without executing scripts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'key-native-replay-test-'));
  const native = ':root { --text: black; }\n:root[data-theme="dark"] { --text: white; }\n@media (prefers-color-scheme: dark) {\n  :root { --text: white; }\n}\nbody { margin: 0; }';
  const source = Object.fromEntries(replaySources.map(path => [path, path.endsWith('native.css') ? native : path.endsWith('.js') ? 'throw Error("Source must be copied, never executed during build");' : `Original ${path}\né 🦀\n`]));
  try {
    const report = await buildReplay(async file => source[file], root);
    assert.equal(report.length, 5);
    assert.deepEqual((await readdir(root)).sort(), ['model.js','options.html','options.js','tokens.css','ui.css']);
    for (const entry of report) {
      assert.match(entry.sourceSha256, /^[a-f0-9]{64}$/);
      if (entry.file === 'tokens.css') {
        const css = await readFile(join(root, entry.file), 'utf8');
        assert.ok(css.includes('@media (prefers-color-scheme: dark)'));
        assert.ok(css.endsWith('\n}'));
        assert.ok(!css.includes('body'));
        assert.notEqual(entry.sourceSha256, entry.renderedSha256);
      } else {
        assert.equal(await readFile(join(root, entry.file), 'utf8'), source[entry.path]);
        assert.equal(entry.sourceSha256, entry.renderedSha256);
      }
    }
    assert.throws(() => tokenBlocks('body { color: red; }'), /token blocks/);
    assert.throws(() => tokenBlocks('@media (prefers-color-scheme: dark) {'), /token blocks/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
