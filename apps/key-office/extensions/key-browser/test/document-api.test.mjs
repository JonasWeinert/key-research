import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), { JSDOM } = require('jsdom');
globalThis.KeyCitationLinks = require('../src/citation-links.ts');
const K = require('../src/model.js'); require('../src/editor.js'); require('../src/trigger.js'); require('../src/overleaf.js'); require('../src/google-docs.js'); require('../src/adapters.js'); require('../src/document-scan.js'); require('../src/google-docs-read.js'); require('../src/document-api.js'); require('../src/docs-oauth.js'); require('../src/panel-protocol.js');
const D1 = 'https://cite.test/r/-?k=s&w=w&m=e30', D1b = 'https://cite.test/r/-?k=r&w=w&m=e30';
const wrap = href => `https://www.google.com/url?q=${encodeURIComponent(href)}&amp;sa=D&amp;source=editors&amp;ust=1764500000000000&amp;usg=AOvVaw0x`;
// The shape Docs exports: class-styled spans, links through google.com/url, title and h-ids.
const EXPORT = `<html><head><meta content="text/html; charset=UTF-8" http-equiv="content-type"><style type="text/css">.c0{color:#000}</style></head><body class="c5 doc-content">
<p class="title c4"><span class="c0">Evidence review</span></p>
<p class="c1"><span class="c0">Earlier </span><span class="c2"><a class="c6" href="${wrap(D1b)}">(Roe, </a></span><span class="c2 c7"><a class="c6" href="${wrap(D1b)}">2020)</a></span><span class="c0">&nbsp;and </span><span class="c2"><a class="c6" href="${wrap(D1)}">(Doe, 2024)</a></span><span class="c0">. See </span><span class="c2"><a class="c6" href="${wrap('https://example.org/')}">this</a></span></p>
<h2 class="c3" id="h.abc"><span class="c0">References</span></h2>
<p class="c1"><span class="c0">Doe, J. (2024). New evidence. </span><span class="c2"><a class="c6" href="${wrap(D1)}">↗</a></span></p>
<p class="c1"><span class="c0">Roe, R. (2020). Older evidence.</span></p>
</body></html>`;
const parser = new (new JSDOM('').window.DOMParser)();

test('Docs export: D1 links unwrapped from google.com/url, split runs merged, reference list kept apart', () => {
  const scan = K.docsParseExport(EXPORT, parser);
  assert.deepEqual(scan.citations.map(c => [c.text, c.href, c.items.map(i => i.id)]), [['(Roe, 2020)', D1b, ['r']], ['(Doe, 2024)', D1, ['s']]]);
  assert.deepEqual(scan.bibliography, { present: true, heading: 'References', managed: true, entries: [{ text: 'Doe, J. (2024). New evidence. ↗', ids: ['s'] }, { text: 'Roe, R. (2020). Older evidence.', ids: [] }] });
  assert.equal(K.docsParseExport('<html><body><p>No citations</p></body></html>', parser).bibliography.present, false);
  assert.equal(K.docsExportUrl('https://docs.google.com/document/u/1/d/1aBcDeFgHiJkLmNoPqRs/edit?tab=t.0'), 'https://docs.google.com/document/u/1/d/1aBcDeFgHiJkLmNoPqRs/export?format=html');
  assert.throws(() => K.docsExportUrl('https://docs.google.com.evil.test/document/d/1aBcDeFgHiJkLmNoPqRs/edit'), /not a Google Docs/);
  assert.equal(K.docsUnwrap('https://www.google.com/url?q=javascript%3Aalert(1)&sa=D'), 'javascript:alert(1)');
  assert.equal(K.keyCitationItems('javascript:alert(1)'), null);
});

test('Docs export read falls back to the worker and confirms a paste only when the export shows it', async () => {
  const href = 'https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRs/edit';
  const viaWorker = async url => { assert.match(url, /\/export\?format=html$/); return EXPORT; };
  globalThis.DOMParser = new JSDOM('').window.DOMParser;
  const scan = await K.docsReadExport(href, { fetchImpl: async () => { throw TypeError('Failed to fetch'); }, viaWorker });
  assert.equal(scan.citations.length, 2);
  await assert.rejects(K.docsReadExport(href, { fetchImpl: async () => new Response('<script>login</script>', { status: 200 }) }), /did not return the document/);
  let reads = 0;
  assert.equal(await K.docsConfirm(async () => ({ n: ++reads }), r => r.n === 3, { attempts: [0, 0, 0, 0], wait: async () => {} }), true);
  assert.equal(await K.docsConfirm(async () => ({ n: 0 }), r => r.n === 1, { attempts: [0, 0], wait: async () => {} }), false);
});

test('the document API: guided Replace on Docs arms once, then pastes over the selection', async () => {
  const inserted = [], events = [];
  const host = { location: () => new URL('https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRs/edit'), viaWorker: async () => EXPORT, insert: async args => { inserted.push(args); return { ok: true, verified: false }; },
    docsApi: async () => ({ ok: false, notConfigured: true }), event: e => events.push(e), unconfirmed: () => {}, editor: async () => { throw Error('not used'); }, confirmTiming: { attempts: [0], wait: async () => {} } };
  globalThis.fetch = async () => { throw TypeError('offline'); };
  const api = K.createDocumentApi(host), bibliography = { text: 'Doe', entries: ['Doe, J. (2024). New evidence.'] };
  const first = await api.handle('bibliography', { mode: 'replace', bibliography });
  assert.equal(first.ok, true); assert.equal(first.needsSelection, true); assert.equal(inserted.length, 0);
  const second = await api.handle('bibliography', { mode: 'replace', bibliography });
  assert.equal(second.ok, true); assert.equal(inserted.length, 1); assert.equal(inserted[0].mode, 'bibliography');
  assert.equal((await api.handle('bibliography', { mode: 'replace', bibliography })).needsSelection, true, 'Replace re-arms after use');
  assert.equal((await api.handle('bibliography', { mode: 'replace', bibliography, selected: true })).ok, true);
  const scan = await api.handle('scan');
  assert.equal(scan.document.service, 'google-docs'); assert.deepEqual(scan.document.bibliography.entries, ['Doe, J. (2024). New evidence. ↗', 'Roe, R. (2020). Older evidence.']);
  const reveal = await api.handle('reveal', { citationId: scan.document.citations[1].id });
  assert.equal(reveal.ok, false); assert.equal(reveal.findText, '(Doe, 2024)');
  assert.match((await api.handle('refresh', { updates: [{ id: scan.document.citations[1].id, text: '[2]' }] })).notice, /OAuth client ID/);
  assert.equal((await api.handle('eval', {})).ok, false);
});

test('honest detection: Notion, Word for the web and Gmail are named; unknown editors are refused', () => {
  for (const [url, html, kind] of [
    ['https://www.notion.so/page', '<div class="notion-page-content"><div contenteditable="true" id=t>Text</div></div>', 'notion'],
    ['https://word-edit.officeapps.live.com/we/wordeditorframe.aspx', '<div id="WACViewPanel_EditingElement" contenteditable="true"><p id=t>Text</p></div>', 'word'],
    ['https://mail.google.com/mail/u/0/', '<div contenteditable="true" role="textbox" aria-label="Message Body" g_editable="true" id=t>Text</div>', 'gmail'],
    ['https://example.test/', '<div contenteditable="true" id=t>Text</div>', 'contenteditable'],
    ['https://example.test/', '<div class="ql-editor" contenteditable="true" id=t>Text</div>', 'quill'],
  ]) {
    const dom = new JSDOM(html, { url }); dom.window.document.getElementById('t').closest('[contenteditable]').focus();
    assert.equal(K.detectEditor(dom.window.document).kind, kind, url); dom.window.close();
  }
  const plain = new JSDOM('<p tabindex=0 id=t>Text</p>', { url: 'https://example.test/' }); plain.window.document.getElementById('t').focus();
  assert.equal(K.detectEditor(plain.window.document).kind, 'unsupported'); plain.window.close();
});

test('LaTeX, Pandoc and Markdown citations are read with exact positions; .bib changes stay minimal', () => {
  const text = 'A \\citep[p.~4][see]{doe2024, roe2020} B \\textcite{lee} C [@doe2024, p. 3; -@roe2020] D [(Doe, 2024)](https://cite.test/r/-?k=s&w=w&m=e30) E [link](https://example.org) \\input{x}';
  const found = K.textCitations(text);
  assert.deepEqual(found.map(c => c.format), ['latex', 'latex', 'pandoc', 'markdown']);
  assert.deepEqual(found[0].keys, ['doe2024', 'roe2020']); assert.equal(text.slice(found[0].from, found[0].to), '\\citep[p.~4][see]{doe2024, roe2020}');
  assert.deepEqual(found[2].keys, ['doe2024', 'roe2020']); assert.equal(found[3].items[0].id, 's');
  assert.deepEqual(K.minimalChange('@a{x,\n}\n', '@a{x,\n}\n\n@b{y,\n}\n'), { from: 8, to: 8, insert: '\n@b{y,\n}\n' });
  assert.deepEqual(K.minimalChange('same', 'same'), { from: 4, to: 4, insert: '' });
});

test('Docs API: OAuth URL and redirect checks, the reference-list range and its replacement requests', async () => {
  assert.equal(K.docsClientId(' 123-abc.apps.googleusercontent.com '), '123-abc.apps.googleusercontent.com');
  assert.equal(K.docsClientId('https://evil.test'), '');
  const url = new URL(K.docsAuthUrl('123-abc.apps.googleusercontent.com', 'https://ext.chromiumapp.org/', 'st'));
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/documents'); assert.equal(url.searchParams.get('response_type'), 'token');
  const ok = 'https://ext.chromiumapp.org/#access_token=tok&token_type=Bearer&expires_in=3599&scope=https://www.googleapis.com/auth/documents&state=st';
  assert.equal(K.docsParseRedirect(ok, 'https://ext.chromiumapp.org/', 'st', 0).token, 'tok');
  assert.throws(() => K.docsParseRedirect(ok, 'https://ext.chromiumapp.org/', 'other'), /different request/);
  assert.throws(() => K.docsParseRedirect(ok.replace('auth/documents', 'auth/drive.file'), 'https://ext.chromiumapp.org/', 'st'), /not granted/);
  assert.throws(() => K.docsParseRedirect('https://evil.test/#access_token=x', 'https://ext.chromiumapp.org/', 'st'), /unexpected address/);
  const para = (start, text, style = 'NORMAL_TEXT') => ({ startIndex: start, endIndex: start + text.length, paragraph: { paragraphStyle: { namedStyleType: style }, elements: [{ textRun: { content: text } }] } });
  // "Intro\n" 1–7, "References\n" 7–18 (heading), two entries, then the body end.
  const document = { revisionId: 'rev1', body: { content: [{ endIndex: 1, sectionBreak: {} }, para(1, 'Intro\n'), para(7, 'References\n', 'HEADING_2'), para(18, 'Old A\n'), para(24, 'Old B\n')] } };
  const range = K.docsApiBibliography(document);
  assert.deepEqual(range, { heading: 'References', start: 18, end: 29, entries: 2, toEnd: true, bodyEnd: 30 });
  const requests = K.docsApiRequests(range, [{ text: 'New A', href: D1 }, { text: 'New B' }]);
  assert.deepEqual(requests[0], { deleteContentRange: { range: { startIndex: 18, endIndex: 29 } } });
  assert.deepEqual(requests[1], { insertText: { location: { index: 18 }, text: 'New A ↗\nNew B' } });
  assert.deepEqual(requests.at(-1), { updateTextStyle: { range: { startIndex: 24, endIndex: 25 }, textStyle: { link: { url: D1 } }, fields: 'link' } });
  // The opt-in flow: token from launchWebAuthFlow, a write tied to the revision read, 401 → re-authorize once.
  const store = {}, calls = [];
  const api = { storage: { session: { get: async k => ({ [k]: store[k] }), set: async v => Object.assign(store, v), remove: async k => { delete store[k]; } } },
    identity: { getRedirectURL: () => 'https://ext.chromiumapp.org/', launchWebAuthFlow: async ({ url }) => { calls.push('auth'); const s = new URL(url).searchParams.get('state'); return ok.replace('state=st', `state=${s}`); } } };
  let first = true;
  const fetchImpl = async (u, init = {}) => {
    calls.push(init.method ?? 'GET');
    if (first) { first = false; return new Response('', { status: 401 }); }
    if (!init.method) return Response.json(document);
    const body = JSON.parse(init.body); assert.equal(body.writeControl.requiredRevisionId, 'rev1'); return Response.json({});
  };
  const result = await K.docsApiUpdate(api, { clientId: '123-abc.apps.googleusercontent.com', docId: '1aBcDeFgHiJkLmNoPqRs', bibliography: { entries: ['New A'] }, fetchImpl });
  assert.equal(result.ok, true); assert.deepEqual(calls, ['auth', 'GET', 'auth', 'GET', 'POST']);
  assert.equal((await K.docsApiUpdate(api, { clientId: '', docId: '1aBcDeFgHiJkLmNoPqRs', bibliography: { entries: ['x'] }, fetchImpl })).notConfigured, true);
  const conflict = async (u, init = {}) => init.method ? new Response('{"error":{"message":"The required revision ID does not match"}}', { status: 400 }) : Response.json(document);
  await assert.rejects(K.docsApiUpdate(api, { clientId: '123-abc.apps.googleusercontent.com', docId: '1aBcDeFgHiJkLmNoPqRs', bibliography: { entries: ['x'] }, fetchImpl: conflict }), /changed while updating/);
  // Refresh: every run linking to a citation's address gets the new text, last first.
  const linked = { body: { content: [{ paragraph: { elements: [{ startIndex: 1, endIndex: 7, textRun: { textStyle: {} } }, { startIndex: 7, endIndex: 13, textRun: { textStyle: { link: { url: D1 } } } }, { startIndex: 13, endIndex: 18, textRun: { textStyle: { link: { url: D1 } } } }, { startIndex: 20, endIndex: 31, textRun: { textStyle: { link: { url: D1 } } } }] } }] } };
  const planned = K.docsApiRefreshRequests(linked, [{ from: D1, to: D1, text: '[1]' }, { from: D1b, to: D1b, text: '[2]' }]);
  assert.equal(planned.updated, 1);
  assert.deepEqual(planned.requests.filter(r => r.deleteContentRange).map(r => r.deleteContentRange.range), [{ startIndex: 20, endIndex: 31 }, { startIndex: 7, endIndex: 18 }]);
});

// An Overleaf project as the content script sees it: a file tree and one CM6 view whose
// document Overleaf swaps when a file is opened.
function overleafProject(files) {
  const dom = new JSDOM(`<ul>${Object.keys(files).map(name => `<li role="treeitem" aria-label="${name}" aria-selected="${name === 'main.tex'}"></li>`).join('')}</ul><div class="cm-editor"><div class="cm-content"></div></div>`, { url: 'https://www.overleaf.com/project/p1', pretendToBeVisual: true });
  const doc = dom.window.document, text = t => ({ toString: () => t }), written = [];
  const view = { dom: doc.querySelector('.cm-editor'), state: { doc: text(files['main.tex']), selection: { main: { from: 3, to: 3 } } }, scrollDOM: { scrollTop: 40, scrollLeft: 0 }, dispatch: tr => { if (tr.changes) written.push(tr); if (tr.selection) view.state.selection = tr.selection; }, focus() {} };
  doc.querySelector('.cm-content').cmView = { view };
  for (const item of doc.querySelectorAll('[role=treeitem]')) item.addEventListener('click', () => {
    for (const other of doc.querySelectorAll('[role=treeitem]')) other.setAttribute('aria-selected', String(other === item));
    setTimeout(() => { view.state = { ...view.state, doc: text(files[item.getAttribute('aria-label')]) }; }, 20);
  });
  return { dom, doc, view, written };
}
test('Overleaf: the .bib is read by opening it, and the TeX file is shown again where it was; nothing is written', async () => {
  const bib = '@article{roe2020, title={Methods}}';
  const p = overleafProject({ 'main.tex': 'See \\cite{roe2020}.', 'refs.bib': bib, 'extra.bib': '@misc{x}' });
  try {
    const read = await K.overleafBibRead(p.doc, { bibliography: 'refs.bib' });
    assert.deepEqual(read, { text: bib, file: 'refs.bib' });
    assert.equal(p.doc.querySelector('[aria-selected=true]').getAttribute('aria-label'), 'main.tex');
    assert.equal(p.view.state.doc.toString(), 'See \\cite{roe2020}.'); assert.equal(p.view.state.selection.main.from, 3); assert.deepEqual(p.written, []);
    // A scan now knows the .bib's keys (the panel shows which entries it has).
    assert.deepEqual(K.overleafScan(p.doc, { bibliography: 'refs.bib' }).bibliography.entries, ['roe2020']);
    await assert.rejects(K.overleafBibRead(p.doc, { bibliography: 'other.bib' }), /Choose the project’s \.bib file/);
  } finally { p.dom.window.close(); }
  const none = overleafProject({ 'main.tex': 'text' });
  try { await assert.rejects(K.overleafBibRead(none.doc, {}), /no \.bib file/); } finally { none.dom.window.close(); }
});
test('the document API reads a .bib only in Overleaf, through the MAIN-world editor', async () => {
  const asked = [];
  const host = href => ({ location: () => ({ href }), editor: async (op, args) => { asked.push([op, args]); return { text: '@misc{k}', file: 'refs.bib' }; } });
  const overleaf = K.createDocumentApi(host('https://www.overleaf.com/project/p1'));
  assert.deepEqual(await overleaf.handle('bibRead', { settings: { bibliography: 'refs.bib' } }), { ok: true, text: '@misc{k}', file: 'refs.bib' });
  assert.deepEqual(asked, [['bibRead', { bibliography: 'refs.bib' }]]);
  const other = K.createDocumentApi(host('https://editor.test/doc'));
  assert.match((await other.handle('bibRead', {})).error, /only in an Overleaf project/);
  assert.deepEqual(K.panelProtocol.normalizeResponse('bibRead', { ok: true, text: '@misc{k}', file: 'refs.bib', extra: 1 }), { ok: true, text: '@misc{k}', file: 'refs.bib' });
});

test('the document API: removing a selected Docs citation cuts it and confirms through the export', async () => {
  let reads = 0, removed = 0; const events = [], unconfirmed = [];
  const after = EXPORT.replace('>(Doe, 2024)</a>', '></a>').replace(`<span class="c2"><a class="c6" href="${wrap(D1)}"></a></span>`, '');
  const host = { location: () => new URL('https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRs/edit'), viaWorker: async () => (reads++ ? after : EXPORT), remove: async () => { removed++; return { ok: true, removed: true }; },
    event: e => events.push(e), unconfirmed: op => unconfirmed.push(op), confirmTiming: { attempts: [0], wait: async () => {} } };
  globalThis.fetch = async () => { throw TypeError('offline'); };
  assert.notEqual(after, EXPORT);
  const result = await K.createDocumentApi(host).handle('remove', {});
  assert.equal(removed, 1); assert.equal(result.removed, true); assert.equal(result.confirming, true); assert.equal(result.verified, false);
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(events, [{ keyDocumentEvent: 'confirmed', op: 'remove' }]); assert.deepEqual(unconfirmed, []);
});
