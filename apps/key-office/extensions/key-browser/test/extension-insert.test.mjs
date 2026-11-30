// The built extension, loaded in headless Chromium, inserting through its real worker → content
// script → MAIN-world path into real editors, an Overleaf CM6 replica and a Google Docs replica.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, basename } from 'node:path';
import { withExtension } from './extension-harness.mjs';
import { buildPages } from './editors/build-pages.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const executable = process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE;
const skip = !executable || !existsSync(executable) ? 'KEY_EXTENSION_CHROMIUM_EXECUTABLE is not set' : !existsSync(join(root, 'test/editors/node_modules/lexical')) ? 'run npm ci in test/editors' : false;
const shots = process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-a10-insert';
const citation = { text: '(Doe, 2024)', href: 'https://cite.test/r/-?k=s&w=w&m=e30', ids: ['s'], keys: ['doe2024'], bibtex: '@article{doe2024,\n  title = {New evidence},\n  year = {2024}\n}\n', workspace: { id: 'w' } };
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const DOC_ID = '1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcdEF';
let pages;
before(async () => {
  if (skip) return;
  execFileSync(process.execPath, [join(root, 'build.mjs')], { stdio: 'ignore' });
  pages = await buildPages(); await mkdir(shots, { recursive: true });
});

const type = f => f.endsWith('.html') ? 'text/html' : f.endsWith('.css') ? 'text/css' : 'text/javascript';
async function serve(context) {
  const file = async (route, name) => { const path = join(pages, name); return existsSync(path) ? route.fulfill({ status: 200, contentType: type(name), body: await readFile(path) }) : route.fulfill({ status: 404, body: '' }); };
  await context.route('https://editors.test/**', route => file(route, new URL(route.request().url()).pathname.slice(1)));
  await context.route('https://www.overleaf.com/**', route => { const p = new URL(route.request().url()).pathname; return file(route, /^\/project\/[0-9a-f]{24}$/.test(p) ? 'overleaf.html' : basename(p)); });
  await context.route('https://docs.google.com/**', async route => {
    const u = new URL(route.request().url());
    if (u.pathname === `/document/d/${DOC_ID}/export` && u.search === '?format=html') {
      const page = context.pages().find(p => p.url().startsWith('https://docs.google.com/'));
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: await page.evaluate(() => docsFixture.exportHtml()) });
    }
    return file(route, u.pathname.endsWith('/edit') ? 'docs.html' : basename(u.pathname));
  });
}
// The worker: a paired, mocked Key (only /bibtex is used here) and a record of panel opens.
async function prepare(worker, theme = 'light') {
  await worker.evaluate(async theme => {
    globalThis.fetch = async (input, init = {}) => {
      const path = new URL(String(input)).pathname;
      if (path === '/bibtex') { const { existing, incoming } = JSON.parse(init.body); const key = /@\w+\{([^,]+),/.exec(incoming)[1]; return Response.json({ text: existing.includes(`{${key},`) ? existing : `${existing.trimEnd()}\n\n${incoming}` }); }
      if (path === '/next') return new Response(null, { status: 204 });
      return Response.json({});
    };
    globalThis.opens = []; globalThis.events = [];
    const open = chrome.sidePanel.open.bind(chrome.sidePanel);
    chrome.sidePanel.open = options => { opens.push(options); return open(options).catch(() => undefined); };
    chrome.runtime.onMessage.addListener(m => { if (m?.keyDocumentEvent) events.push(m); });
    await chrome.storage.local.set({ token: 'fixture-token', settings: { theme, plainFormat: 'markdown', citeCommand: 'cite', floatingButton: true } });
  }, theme);
}
const tabOf = (worker, prefix) => worker.evaluate(async prefix => (await chrome.tabs.query({})).find(t => t.url.startsWith(prefix)).id, prefix);
const ask = (worker, tabId, message) => worker.evaluate(([t, m]) => chrome.tabs.sendMessage(t, m, { frameId: 0 }), [tabId, message]);
const settle = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))));

test('rich editors: the panel inserts at the saved cursor through the worker, with a small button that keeps focus', { skip }, () => withExtension(async (context, worker) => {
  await serve(context); await prepare(worker);
  for (const [name, focus] of [['tiptap', '.ProseMirror'], ['lexical', '[data-lexical-editor]'], ['slate', '[data-slate-editor]'], ['ckeditor', '.ck-editor__editable'], ['quill', '.ql-editor'], ['draft', '.public-DraftEditor-content']]) {
    const page = await context.newPage(); await page.goto(`https://editors.test/${name}.html`); await page.waitForFunction(() => !!globalThis.fixture);
    await page.click(focus); await page.evaluate(() => fixture.select(7, 14));
    await page.locator('[data-key-browser="button"]').waitFor();
    // The button keeps the editor's focus and selection when pressed.
    const box = await page.locator('[data-key-browser="button"]').boundingBox();
    await page.mouse.click(box.x + 12, box.y + 12); await settle(page);
    assert.ok(await page.evaluate(f => document.activeElement.closest(f) !== null, focus), `${name}: focus stays in the editor`);
    assert.ok((await worker.evaluate(() => opens.length)) > 0, `${name}: the click asked for the side panel`);
    const tab = await tabOf(worker, `https://editors.test/${name}`);
    const result = await ask(worker, tab, { keyPanel: 'insert', citation, settings: {} }); await settle(page);
    assert.equal(result.ok, true, `${name}: ${result.error ?? result.notice}`); assert.notEqual(result.fallback, true, `${name}: ${result.notice}`);
    assert.equal(await page.evaluate(() => fixture.text()), 'Before (Doe, 2024) after', name);
    const scan = await ask(worker, tab, { keyPanel: 'scan' });
    if (!['slate', 'draft'].includes(name)) assert.equal(scan.document.citations[0]?.items[0]?.id, 's', `${name}: scan finds the linked citation`);
    await page.close();
  }
}));

test('code editors and text fields insert plain citations; editors that refuse are copied with a notice', { skip }, () => withExtension(async (context, worker) => {
  await serve(context); await prepare(worker);
  for (const [name, focus, expected] of [['cm6', '.cm-content', 'Before [(Doe, 2024)](https://cite.test/r/-?k=s&w=w&m=e30) after'], ['monaco', '.monaco-editor', 'Before [@doe2024] after'], ['ace', '.ace_editor', 'Before \\cite{doe2024} after'], ['cm5', '.CodeMirror', 'Before \\cite{doe2024} after']]) {
    const settings = name === 'monaco' ? { plainFormat: 'pandoc' } : name === 'cm6' ? {} : { plainFormat: 'latex' };
    const page = await context.newPage(); await page.goto(`https://editors.test/${name}.html`); await page.waitForFunction(() => !!globalThis.fixture);
    await page.click(focus); await page.evaluate(() => fixture.select(7, 14)); await settle(page);
    const tab = await tabOf(worker, `https://editors.test/${name}`);
    const result = await ask(worker, tab, { keyPanel: 'insert', citation, settings }); await settle(page);
    assert.equal(result.ok, true); assert.notEqual(result.fallback, true, `${name}: ${result.notice}`);
    assert.equal(await page.evaluate(() => fixture.text()), expected, name);
    await page.close();
  }
  const page = await context.newPage(); await page.goto('https://editors.test/native.html'); await page.waitForFunction(() => !!globalThis.fixture);
  await page.locator('textarea').focus(); await page.evaluate(() => document.querySelector('textarea').setSelectionRange(7, 14)); await settle(page);
  const tab = await tabOf(worker, 'https://editors.test/native');
  assert.equal((await ask(worker, tab, { keyPanel: 'insert', citation, settings: { plainFormat: 'latex' } })).ok, true);
  assert.equal(await page.evaluate(() => fixture.text()), 'Before \\cite{doe2024} after');
  await page.close();
  const refusing = await context.newPage(); await refusing.goto('https://editors.test/monaco.html?noglobal'); await refusing.waitForFunction(() => !!globalThis.fixture);
  await refusing.click('.monaco-editor'); await settle(refusing);
  const refused = await ask(worker, await tabOf(worker, 'https://editors.test/monaco.html?noglobal'), { keyPanel: 'insert', citation, settings: { plainFormat: 'latex' } });
  assert.equal(refused.fallback, true); assert.match(refused.notice, /does not let extensions write into it/);
  assert.equal(await refusing.evaluate(() => fixture.text()), 'Before replace after');
  await refusing.locator('[data-key-browser="notice"]').waitFor();
  await refusing.close();
}));

test('typing, IME composition, undo and page shortcuts are untouched by the content script', { skip }, () => withExtension(async (context, worker) => {
  await serve(context); await prepare(worker);
  for (const [name, focus] of [['tiptap', '.ProseMirror'], ['lexical', '[data-lexical-editor]'], ['cm6', '.cm-content']]) {
    const page = await context.newPage(); await page.goto(`https://editors.test/${name}.html`); await page.waitForFunction(() => !!globalThis.fixture);
    await page.click(focus); await page.evaluate(() => fixture.select(20, 20)); await page.locator('[data-key-browser="button"]').waitFor();
    const cdp = await context.newCDPSession(page);
    await worker.evaluate(() => { opens.length = 0; });
    // Compose "@key/" through an IME: nothing may open or capture before it is committed.
    for (const partial of ['@', '@k', '@ke', '@key', '@key/']) { await cdp.send('Input.imeSetComposition', { text: partial, selectionStart: partial.length, selectionEnd: partial.length }); await page.waitForTimeout(30); }
    assert.equal(await worker.evaluate(() => opens.length), 0, `${name}: no panel during composition`);
    await cdp.send('Input.insertText', { text: '@key/' }); await settle(page);
    assert.equal(await page.evaluate(() => fixture.text()), 'Before replace after@key/', `${name}: the composed text is intact`);
    await page.keyboard.type(' plain', { delay: 10 });
    assert.equal(await page.evaluate(() => fixture.text()), 'Before replace after@key/ plain', `${name}: typing is intact`);
    await page.waitForTimeout(600);
    await page.keyboard.press(`${MOD}+z`); await settle(page);
    assert.notEqual(await page.evaluate(() => fixture.text()), 'Before replace after@key/ plain', `${name}: the page's undo still works`);
    if (name === 'tiptap') { await page.evaluate(() => fixture.select(0, 6)); await page.keyboard.press(`${MOD}+b`); assert.match(await page.evaluate(() => fixture.html()), /<strong>Before<\/strong>/); }
    await page.close();
  }
  // A typed trigger opens the panel once, without consuming the keystroke.
  const page = await context.newPage(); await page.goto('https://editors.test/native.html'); await page.waitForFunction(() => !!globalThis.fixture);
  await page.locator('textarea').focus(); await page.evaluate(() => document.querySelector('textarea').setSelectionRange(20, 20));
  await worker.evaluate(() => { opens.length = 0; });
  await page.keyboard.type('@key/', { delay: 15 }); await settle(page);
  assert.equal(await page.evaluate(() => fixture.text()), 'Before replace after@key/');
  assert.equal(await worker.evaluate(() => opens.length), 1);
  await page.close();
}));

test('Overleaf: cite command at the cursor, .bib upserted through the editor, scan and reveal', { skip }, () => withExtension(async (context, worker) => {
  await serve(context); await prepare(worker);
  const page = await context.newPage(); await page.goto('https://www.overleaf.com/project/0123456789abcdef01234567'); await page.waitForFunction(() => !!globalThis.fixture);
  await page.click('.editor-pane .cm-content'); await page.evaluate(() => { const v = fixture.view, at = v.state.doc.toString().indexOf('New evidence ') + 13; v.dispatch({ selection: { anchor: at } }); }); await settle(page);
  const tab = await tabOf(worker, 'https://www.overleaf.com/project/');
  const context1 = await ask(worker, tab, { keyPanel: 'capture' });
  assert.deepEqual(context1.context.overleaf.files, ['references.bib']);
  const inserted = await ask(worker, tab, { keyPanel: 'insert', citation, settings: { plainFormat: 'latex', citeCommand: 'citep', bibliography: 'references.bib' } });
  assert.equal(inserted.ok, true); assert.notEqual(inserted.fallback, true, inserted.notice);
  await page.waitForFunction(() => fixture.current() === 'main.tex');
  assert.ok((await page.evaluate(() => fixture.text('main.tex'))).includes('New evidence \\citep{doe2024}'));
  assert.ok((await page.evaluate(() => fixture.text('references.bib'))).includes('@article{doe2024,'));
  assert.ok((await page.evaluate(() => fixture.text('references.bib'))).startsWith('@article{roe2020,'));
  assert.equal(await page.evaluate(() => fixture.menuOpened()), 0, 'the file was opened by its name, never through its menu');
  // One undo in the source removes the citation only.
  await page.keyboard.press(`${MOD}+z`); await settle(page);
  assert.ok(!(await page.evaluate(() => fixture.text('main.tex'))).includes('doe2024'));
  await page.keyboard.press(`${MOD}+Shift+z`); await settle(page);
  const scan = await ask(worker, tab, { keyPanel: 'scan', settings: { bibliography: 'references.bib' } });
  assert.equal(scan.document.service, 'overleaf');
  assert.deepEqual(scan.document.citations.map(c => c.items.map(i => i.key)), [['roe2020'], ['doe2024']]);
  assert.deepEqual(scan.document.bibliography.entries, ['roe2020', 'doe2024']);
  assert.deepEqual((await ask(worker, tab, { keyPanel: 'reveal', citationId: scan.document.citations[0].id })).ok, true);
  assert.equal(await page.evaluate(() => { const s = fixture.view.state.selection.main; return fixture.view.state.sliceDoc(s.from, s.to); }), '\\citep[p.~4]{roe2020}');
  const bib = await ask(worker, tab, { keyPanel: 'bibliography', mode: 'insert', bibliography: { text: '@book{lee2023,\n  title = {Research}\n}\n', entries: ['lee2023'] }, settings: { bibliography: 'references.bib' } });
  assert.equal(bib.ok, true, bib.error);
  await page.waitForFunction(() => fixture.current() === 'main.tex');
  assert.ok((await page.evaluate(() => fixture.text('references.bib'))).includes('@book{lee2023,'));
  await page.close();
  // A read-only .bib and a project without one keep every text and copy the BibTeX instead.
  for (const query of ['?readonly', '?nobib']) {
    const p = await context.newPage(); await p.goto(`https://www.overleaf.com/project/0123456789abcdef0123456${query === '?readonly' ? 8 : 9}${query}`); await p.waitForFunction(() => !!globalThis.fixture);
    await p.click('.editor-pane .cm-content'); await settle(p);
    const t = await tabOf(worker, `https://www.overleaf.com/project/0123456789abcdef0123456${query === '?readonly' ? 8 : 9}`);
    const answer = await ask(worker, t, { keyPanel: 'insert', citation, settings: { plainFormat: 'latex', bibliography: 'references.bib' } });
    assert.equal(answer.ok, true); assert.match(answer.notice, query === '?readonly' ? /read-only/ : /no \.bib file/);
    await p.waitForFunction(() => fixture.current() === 'main.tex');
    assert.ok((await p.evaluate(() => fixture.text('main.tex'))).includes('\\cite{doe2024}'), 'the citation itself is kept');
    if (query === '?readonly') assert.ok(!(await p.evaluate(() => fixture.text('references.bib'))).includes('doe2024'));
    await p.close();
  }
}));

test('Google Docs: linked citations and reference lists go through the text event iframe and are confirmed from the export', { skip }, () => withExtension(async (context, worker) => {
  await serve(context);
  for (const theme of ['light', 'dark']) {
    await prepare(worker, theme);
    const page = await context.newPage(); await page.emulateMedia({ colorScheme: theme });
    await page.goto(`https://docs.google.com/document/d/${DOC_ID}/edit`); await page.waitForFunction(() => !!globalThis.docsFixture);
    await page.click('.kix-appview-editor'); await settle(page);
    assert.equal(await page.evaluate(() => document.activeElement.className), 'docs-texteventtarget-iframe');
    await page.locator('[data-key-browser="button"]').waitFor(); await settle(page);
    await page.screenshot({ path: join(shots, `docs-trigger-${theme}.png`) });
    const tab = await tabOf(worker, 'https://docs.google.com/document/');
    const scan0 = await ask(worker, tab, { keyPanel: 'scan' });
    assert.deepEqual(scan0.document.citations.map(c => [c.text, c.items[0].id]), [['(Roe, 2020)', 'r']]);
    assert.equal(scan0.document.bibliography.present, false);
    const inserted = await ask(worker, tab, { keyPanel: 'insert', citation, settings: {} });
    assert.equal(inserted.ok, true); assert.equal(inserted.confirming, true, inserted.notice);
    const pasted = await page.evaluate(() => docsFixture.model.pastes.at(-1));
    assert.equal(pasted.focused, true); assert.equal(pasted.text, '(Doe, 2024)'); assert.match(pasted.html, /<a href="https:\/\/cite\.test\/r\/-\?k=s&amp;w=w&amp;m=e30">/);
    await worker.evaluate(() => new Promise(r => { const t = setInterval(() => { if (events.length) { clearInterval(t); r(); } }, 50); }));
    assert.equal(await worker.evaluate(() => events[0].keyDocumentEvent), 'confirmed');
    assert.ok((await page.evaluate(() => docsFixture.text())).includes('New evidence (Doe, 2024)'));
    // Reference list at the cursor, then found by the next scan.
    await page.evaluate(() => docsFixture.place(1, docsFixture.model.paras[1].runs.map(r => r.text).join('').length));
    const list = { entries: ['Doe, J. (2024). New evidence.', 'Roe, R. (2020). Older evidence.'] };
    const listed = await ask(worker, tab, { keyPanel: 'bibliography', mode: 'insert', bibliography: list }); assert.equal(listed.ok, true, listed.error); assert.notEqual(listed.fallback, true, listed.notice);
    const scan1 = await ask(worker, tab, { keyPanel: 'scan' });
    assert.equal(scan1.document.bibliography.present, true); assert.deepEqual(scan1.document.bibliography.entries, list.entries);
    assert.equal(scan1.document.citations.length, 2);
    // Replace without OAuth: first a selection request, then a paste over the user's selection.
    const replacement = { entries: ['Doe, J. (2024). New evidence. 2nd ed.', 'Roe, R. (2020). Older evidence.'] };
    const first = await ask(worker, tab, { keyPanel: 'bibliography', mode: 'replace', bibliography: replacement });
    assert.equal(first.needsSelection, true);
    await page.evaluate(() => { const ps = docsFixture.model.paras, h = ps.findIndex(p => p.style === 'HEADING_2'); docsFixture.select({ p: h, o: 0 }, { p: ps.length - 1, o: ps.at(-1).runs.map(r => r.text).join('').length }); });
    assert.equal((await ask(worker, tab, { keyPanel: 'bibliography', mode: 'replace', bibliography: replacement })).ok, true);
    const scan2 = await ask(worker, tab, { keyPanel: 'scan' });
    assert.deepEqual(scan2.document.bibliography.entries, replacement.entries);
    const reveal = await ask(worker, tab, { keyPanel: 'reveal', citationId: scan2.document.citations[1].id });
    assert.equal(reveal.ok, false); assert.equal(reveal.findText, '(Doe, 2024)');
    await page.screenshot({ path: join(shots, `docs-pasted-${theme}.png`) });
    await page.close();
  }
}));

test('the in-page button, notices and Overleaf state render in both themes', { skip }, () => withExtension(async (context, worker) => {
  await serve(context);
  for (const theme of ['light', 'dark']) {
    await prepare(worker, theme);
    const page = await context.newPage(); await page.emulateMedia({ colorScheme: theme }); await page.goto('https://editors.test/tiptap.html'); await page.waitForFunction(() => !!globalThis.fixture);
    await page.click('.ProseMirror'); await page.locator('[data-key-browser="button"]').waitFor(); await settle(page);
    const box = await page.locator('[data-key-browser="button"]').boundingBox();
    await page.mouse.move(box.x + 12, box.y + 12); await settle(page);
    await page.screenshot({ path: join(shots, `trigger-hover-${theme}.png`), clip: { x: 0, y: 0, width: 720, height: 300 } });
    const refusing = await context.newPage(); await refusing.emulateMedia({ colorScheme: theme }); await refusing.goto('https://editors.test/monaco.html?noglobal'); await refusing.waitForFunction(() => !!globalThis.fixture);
    await refusing.click('.monaco-editor'); await settle(refusing);
    await worker.evaluate(() => navigator.clipboard ? undefined : undefined);
    await ask(worker, await tabOf(worker, 'https://editors.test/monaco.html?noglobal'), { keyPanel: 'insert', citation, settings: { plainFormat: 'latex' } });
    await refusing.locator('[data-key-browser="notice"]').waitFor(); await settle(refusing);
    await refusing.screenshot({ path: join(shots, `notice-fallback-${theme}.png`) });
    await page.close(); await refusing.close();
    const overleaf = await context.newPage(); await overleaf.emulateMedia({ colorScheme: theme }); await overleaf.goto(`https://www.overleaf.com/project/0123456789abcdef0123457${theme === 'light' ? 0 : 1}`); await overleaf.waitForFunction(() => !!globalThis.fixture);
    await overleaf.click('.editor-pane .cm-content'); await settle(overleaf);
    await ask(worker, await tabOf(worker, `https://www.overleaf.com/project/0123456789abcdef0123457${theme === 'light' ? 0 : 1}`), { keyPanel: 'insert', citation, settings: { plainFormat: 'latex', bibliography: 'references.bib' } });
    await overleaf.waitForFunction(() => fixture.current() === 'main.tex'); await settle(overleaf);
    await overleaf.screenshot({ path: join(shots, `overleaf-inserted-${theme}.png`) });
    await overleaf.close();
  }
}));
