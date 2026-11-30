// The real editors in test/editors are test fixtures only. Lead decision (2026-11-30): ckeditor5
// (GPL-2.0-or-later) may stay as a test-only devDependency and must never be bundled, copied
// from or shipped. Both built packages are checked for any trace of a fixture editor's code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const walk = dir => readdirSync(dir).flatMap(f => statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]);
test('the built extension packages contain no CKEditor or other fixture-editor code', () => {
  const out = mkdtempSync(join(tmpdir(), 'key-extension-shipped-'));
  try {
    execFileSync(process.execPath, [join(root, 'build.mjs')], { env: { ...process.env, KEY_BROWSER_BUILD_DIR: out }, stdio: 'pipe' });
    const pkg = JSON.parse(readFileSync(join(root, 'test/editors/package.json'), 'utf8'));
    assert.equal(pkg.private, true); assert.equal(pkg.dependencies, undefined, 'fixture editors are devDependencies only');
    for (const browser of ['chrome', 'firefox']) for (const file of walk(join(out, browser))) {
      const text = readFileSync(file, 'utf8');
      assert.doesNotMatch(file, /node_modules|ckeditor|lexical|slate|quill|draft|monaco|ace-builds/i);
      // CKEditor's sources and builds carry this banner; its engine has these class names.
      assert.doesNotMatch(text, /CKSource|@ckeditor\/|class\s+(ClassicEditor|DowncastWriter|UpcastDispatcher)\b/, `${browser}: ${file}`);
      assert.doesNotMatch(text, /\$createParagraphNode|ReactEditor\.insertData|draft-js|monaco-editor\/esm|ace\/range/, `${browser}: ${file}`);
    }
    // The extension's own build never resolves imports from test/editors.
    assert.doesNotMatch(readFileSync(join(root, 'build.mjs'), 'utf8'), /test\/editors/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});
