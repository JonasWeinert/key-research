// Every insertion adapter against the real editor library, in headless Chromium.
// Pages come from test/editors (npm ci there); Chrome comes from KEY_EXTENSION_CHROMIUM_EXECUTABLE.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { buildPages } from './editors/build-pages.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const executable = process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE;
const skip = !executable || !existsSync(executable) ? 'KEY_EXTENSION_CHROMIUM_EXECUTABLE is not set' : !existsSync(join(root, 'test/editors/node_modules/lexical')) ? 'run npm ci in test/editors' : false;
const citation = { text: '(Doe, 2024)', href: 'https://cite.test/r/-?k=s&w=w&m=e30', ids: ['s'], keys: ['doe2024'] };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
let browser, pages, scripts;

before(async () => {
  if (skip) return;
  execFileSync(process.execPath, [join(root, 'build.mjs')], { env: { ...process.env, KEY_BROWSER_BUILD_DIR: join(root, 'dist') }, stdio: 'ignore' });
  pages = await buildPages();
  scripts = await Promise.all(['citation-links.js', 'model.js', 'editor.js', 'trigger.js', 'overleaf.js', 'google-docs.js', 'adapters.js', 'document-scan.js'].map(f => readFile(join(root, 'dist/chrome', f), 'utf8')));
  browser = await chromium.launch({ executablePath: executable, headless: true, args: ['--headless=new', '--disable-background-networking'] });
});
after(async () => { await browser?.close(); });

async function open(name, query = '') {
  const context = await browser.newContext({ viewport: { width: 900, height: 600 } });
  await context.route('https://editors.test/**', async route => {
    const file = join(pages, new URL(route.request().url()).pathname.slice(1));
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : file.endsWith('.ttf') ? 'font/ttf' : 'text/javascript';
    return route.fulfill({ status: 200, contentType: type, body: await readFile(file) });
  });
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`https://editors.test/${name}.html${query}`);
  await page.waitForFunction(() => !!globalThis.fixture, null, { timeout: 15000 });
  for (const s of scripts) await page.addScriptTag({ content: s });
  return { page, errors, close: () => context.close() };
}
const text = page => page.evaluate(() => fixture.text());
const save = page => page.evaluate(() => KeyBrowser.adapterOperation('save'));
const insert = (page, handle, args = {}) => page.evaluate(([handle, args]) => KeyBrowser.adapterOperation('insert', { handle, ...args }), [handle, { citation, settings: { plainFormat: 'latex' }, ...args }]);
const settle = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))));

// Select "replace" (offsets 7–14) in the editor, insert, check the text and link, undo once.
async function roundTrip(name, { focus, expected, link = true, query = '', kind, beforeUndo } = {}) {
  const { page, errors, close } = await open(name, query);
  try {
    if (focus) await page.click(focus);
    await page.evaluate(() => fixture.select(7, 14)); await settle(page);
    const saved = await save(page);
    if (kind) assert.equal(saved.kind, kind);
    assert.equal(saved.prefix, 'Before ');
    const result = await insert(page, saved.handle); await settle(page);
    assert.equal(result.ok, true); assert.equal(result.verified, true);
    assert.equal(await text(page), expected);
    if (link) assert.match(await page.evaluate(() => fixture.html()), /href="https:\/\/cite\.test\/r\/-\?k=s&amp;w=w&amp;m=e30"/);
    await beforeUndo?.(page);
    await page.keyboard.press(`${MOD}+z`); await settle(page);
    assert.equal(await text(page), 'Before replace after', `${name}: one undo removes exactly the citation`);
    assert.deepEqual(errors, []);
  } finally { await close(); }
}
const RICH = 'Before (Doe, 2024) after', CODE = 'Before \\cite{doe2024} after';

test('ProseMirror via Tiptap: linked citation through its transaction API, one undo step', { skip }, () => roundTrip('tiptap', { focus: '.ProseMirror', expected: RICH, kind: 'prosemirror' }));
test('ProseMirror without an instance handle: linked citation through its own paste handling', { skip }, () => roundTrip('prosemirror', { focus: '.ProseMirror', expected: RICH, kind: 'prosemirror-dom' }));
test('Lexical: linked citation through its paste command and history', { skip }, () => roundTrip('lexical', { focus: '[data-lexical-editor]', expected: RICH, kind: 'lexical' }));
test('Slate: citation through beforeinput insertFromPaste and slate-history', { skip }, () => roundTrip('slate', { focus: '[data-slate-editor]', expected: RICH, kind: 'slate', link: false }));
test('Draft.js: citation through its paste handler and undo stack', { skip }, () => roundTrip('draft', { focus: '.public-DraftEditor-content', expected: RICH, kind: 'draft', link: false }));
test('Quill: linked citation through its clipboard module and history', { skip }, () => roundTrip('quill', { focus: '.ql-editor', expected: RICH, kind: 'quill' }));
test('CKEditor 5: linked citation through model.change with linkHref, one undo step', { skip }, () => roundTrip('ckeditor', { focus: '.ck-editor__editable', expected: RICH, kind: 'ckeditor5' }));
test('CodeMirror 6: cite command through a transaction, one undo step', { skip }, () => roundTrip('cm6', { focus: '.cm-content', expected: CODE, kind: 'cm6', link: false }));
test('CodeMirror 5: cite command through replaceRange, one undo step', { skip }, () => roundTrip('cm5', { focus: '.CodeMirror', expected: CODE, kind: 'cm5', link: false }));
test('Monaco: cite command through executeEdits with undo stops', { skip }, () => roundTrip('monaco', { focus: '.monaco-editor', expected: CODE, kind: 'monaco', link: false }));
test('Ace: cite command through session.replace, one undo step', { skip }, () => roundTrip('ace', { focus: '.ace_editor', expected: CODE, kind: 'ace', link: false }));

test('a plain contenteditable keeps surrounding formatting and native undo', { skip }, async () => {
  const { page, close } = await open('native');
  try {
    await page.evaluate(() => { const e = document.querySelector('[contenteditable]'); e.focus(); const r = document.createRange(); r.selectNodeContents(e.querySelector('p').childNodes[1]); getSelection().removeAllRanges(); getSelection().addRange(r); });
    const saved = await save(page); assert.equal(saved.kind, 'contenteditable');
    assert.equal((await insert(page, saved.handle)).verified, true);
    assert.equal((await page.evaluate(() => fixture.rich())).replaceAll(' ', ' '), RICH);
    assert.equal(await page.locator('[contenteditable] a').getAttribute('href'), citation.href);
    assert.equal((await page.locator('[contenteditable] b').textContent()).replaceAll(' ', ' '), 'Before ');
    await page.keyboard.press(`${MOD}+z`);
    assert.equal(await page.evaluate(() => fixture.rich()), 'Before replace after');
  } finally { await close(); }
});
test('a textarea inserts as a native edit that one undo removes', { skip }, async () => {
  const { page, close } = await open('native');
  try {
    await page.locator('textarea').focus();
    await page.evaluate(() => { document.querySelector('textarea').setSelectionRange(7, 14); globalThis.s = KeyBrowser.saveEditor(document.querySelector('textarea')); });
    await page.evaluate(c => KeyBrowser.insertCitation(s, c, { plainFormat: 'latex' }), citation);
    assert.equal(await text(page), CODE);
    await page.keyboard.press(`${MOD}+z`);
    assert.equal(await text(page), 'Before replace after');
  } finally { await close(); }
});

// Typed triggers are replaced, and undo brings the typed trigger back (not a half state).
for (const [name, focus, typed, expected, settings] of [
  ['cm6', '.cm-content', '\\cite{', 'Before replace after\\cite{doe2024}', { plainFormat: 'latex' }],
  ['tiptap', '.ProseMirror', '@key/', 'Before replace after(Doe, 2024)', {}],
  ['lexical', '[data-lexical-editor]', '@key/', 'Before replace after(Doe, 2024)', {}],
  ['quill', '.ql-editor', '@key/', 'Before replace after(Doe, 2024)', {}],
]) {
  test(`${name}: an inline trigger is replaced by the citation`, { skip }, async () => {
    const { page, close } = await open(name);
    try {
      await page.click(focus); await page.evaluate(() => fixture.select(20, 20)); await settle(page);
      await page.keyboard.type(typed, { delay: 20 }); await settle(page);
      // A person then picks a source in the panel; Quill's history groups edits within 1 s.
      await page.waitForTimeout(1100);
      const saved = await save(page);
      const trigger = await page.evaluate(p => KeyBrowser.citationTrigger(p), saved.prefix);
      assert.equal(trigger.remove, typed.length);
      await insert(page, saved.handle, { settings, removePrefix: trigger.remove, consumeBrace: !!trigger.command }); await settle(page);
      assert.equal(await text(page), expected);
      await page.keyboard.press(`${MOD}+z`); await settle(page);
      assert.equal(await text(page), `Before replace after${typed}`);
    } finally { await close(); }
  });
}

test('stale cursors, read-only editors and editors without an API are refused, never half-applied', { skip }, async () => {
  let t = await open('cm6');
  try {
    await t.page.click('.cm-content'); await t.page.evaluate(() => fixture.select(7, 14));
    const saved = await save(t.page);
    await t.page.keyboard.type('x');
    await assert.rejects(insert(t.page, saved.handle), /changed/);
    assert.equal(await text(t.page), 'Before x after');
    await assert.rejects(insert(t.page, saved.handle), /expired/);
  } finally { await t.close(); }
  t = await open('monaco', '?noglobal');
  try {
    await t.page.click('.monaco-editor'); await settle(t.page);
    await assert.rejects(save(t.page), /does not let extensions write into it/);
  } finally { await t.close(); }
  t = await open('lexical');
  try {
    await t.page.click('[data-lexical-editor]'); await t.page.evaluate(() => { fixture.select(7, 14); document.querySelector('[data-lexical-editor]').__lexicalEditor.setEditable(false); });
    await assert.rejects(save(t.page), /read-only/);
  } finally { await t.close(); }
});

test('the page keeps its own shortcuts after an insertion (bold, undo, redo)', { skip }, async () => {
  const { page, close } = await open('prosemirror');
  try {
    await page.click('.ProseMirror'); await page.evaluate(() => fixture.select(0, 6));
    const saved = await save(page); await insert(page, saved.handle); await settle(page);
    await page.evaluate(() => fixture.select(0, 6));
    await page.keyboard.press(`${MOD}+b`);
    assert.match(await page.evaluate(() => fixture.html()), /<strong>\(Doe,<\/strong>/);
    await page.keyboard.press(`${MOD}+z`); await page.keyboard.press(`${MOD}+z`); await settle(page);
    assert.equal(await text(page), 'Before replace after');
    await page.keyboard.press(`${MOD}+Shift+z`);
    assert.equal(await text(page), '(Doe, 2024) replace after');
  } finally { await close(); }
});

test('scan, reveal and refresh read the citations an editor holds', { skip }, async () => {
  const { page, close } = await open('tiptap');
  try {
    await page.click('.ProseMirror'); await page.evaluate(() => fixture.select(7, 14));
    await insert(page, (await save(page)).handle); await settle(page);
    const scan = await page.evaluate(() => KeyBrowser.adapterOperation('scan'));
    assert.equal(scan.citations.length, 1); assert.equal(scan.citations[0].text, '(Doe, 2024)'); assert.equal(scan.citations[0].items[0].id, 's');
    await page.evaluate(() => fixture.select(0, 0));
    await page.evaluate(id => KeyBrowser.adapterOperation('reveal', { citationId: id }), scan.citations[0].id); await settle(page);
    assert.equal(await page.evaluate(() => getSelection().toString()), '(Doe, 2024)');
    const refreshed = await page.evaluate(id => KeyBrowser.adapterOperation('refresh', { updates: [{ id, text: '[1]' }] }), scan.citations[0].id); await settle(page);
    assert.equal(refreshed.updated, 1); assert.equal(await text(page), 'Before [1] after');
    await assert.rejects(page.evaluate(id => KeyBrowser.adapterOperation('reveal', { citationId: id }), scan.citations[0].id), /no longer/);
  } finally { await close(); }
  const cm = await open('cm6');
  try {
    await cm.page.click('.cm-content');
    await cm.page.evaluate(() => fixture.select(20, 20)); await cm.page.keyboard.type(' \\citep[p. 4]{doe2024, roe2020} and [@doe2024; @roe2020, p. 3].');
    const scan = await cm.page.evaluate(() => KeyBrowser.adapterOperation('scan'));
    assert.deepEqual(scan.citations.map(c => c.items.map(i => i.key)), [['doe2024', 'roe2020'], ['doe2024', 'roe2020']]);
    await cm.page.evaluate(id => KeyBrowser.adapterOperation('reveal', { citationId: id }), scan.citations[1].id);
    assert.equal(await cm.page.evaluate(() => { const v = KeyBrowser.cm6View(document.querySelector('.cm-content')); return v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to); }), '[@doe2024; @roe2020, p. 3]');
  } finally { await cm.close(); }
});

test('a reference list goes in at the cursor through each rich editor', { skip }, async () => {
  const bibliography = { entries: ['Doe, J. (2024). New evidence. Journal, 1.', 'Roe, R. (2020). Older evidence.'] };
  for (const [name, focus] of [['tiptap', '.ProseMirror'], ['lexical', '[data-lexical-editor]'], ['ckeditor', '.ck-editor__editable'], ['quill', '.ql-editor']]) {
    const { page, close } = await open(name);
    try {
      await page.click(focus); await page.evaluate(() => fixture.select(20, 20)); await settle(page);
      const saved = await save(page);
      const result = await insert(page, saved.handle, { mode: 'bibliography', bibliography }); await settle(page);
      assert.equal(result.ok, true, name);
      const t = await text(page);
      assert.ok(t.includes('References') && t.includes('Doe, J. (2024). New evidence.') && t.includes('Roe, R. (2020)'), `${name}: ${t}`);
    } finally { await close(); }
  }
});
