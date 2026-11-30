import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worker } from './worker.mjs';
const sender = { id: 'key-test', url: 'https://editor.test/doc', tab: { id: 1, url: 'https://editor.test/doc' }, frameId: 9 };
const panelSender = { id: 'key-test', url: 'chrome-extension://key-test/panel.html' };
const send = (w, message, from = panelSender) => new Promise(resolve => w.events.get('message')(message, from, resolve));
test('page requests go only to the frame that saved the cursor, through the typed contract', async () => {
  const calls = [];
  const w = worker({ setup(api) { api.tabs.get = async () => sender.tab; api.tabs.sendMessage = async (...args) => { calls.push(args); return { ok: true, notice: 'Citation inserted', secret: 'x' }; }; } });
  await send(w, { keyContent: true, action: 'editorContext', context: { kind: 'text', query: 'evidence', token: 'secret' } }, sender);
  const result = await send(w, { keyUi: 'page', op: 'insert', tabId: 1, url: sender.url, args: { citation: { text: 'Citation' }, settings: {} } });
  assert.deepEqual({ ...result }, { ok: true, notice: 'Citation inserted' });
  assert.equal(calls[0][0], 1); assert.equal(calls[0][1].keyPanel, 'insert'); assert.equal(calls[0][1].citation.text, 'Citation'); assert.equal(calls[0][2].frameId, 9);
  assert.equal(JSON.stringify(w.session).includes('secret'), false);
  assert.equal((await send(w, { keyUi: 'page', op: 'eval', tabId: 1, url: sender.url })).ok, false);
  w.chrome.tabs.get = async () => ({ ...sender.tab, url: 'https://editor.test/new' });
  const moved = await send(w, { keyUi: 'page', op: 'insert', tabId: 1, url: sender.url, args: { citation: { text: 'Wrong' } } });
  assert.equal(moved.ok, false); assert.match(moved.error, /document changed/); assert.equal(calls.length, 1);
});
test('without a saved cursor the worker asks the page to capture one, and a silent page gives a next step', async () => {
  const calls = []; let answer = { ok: false, error: 'Place the cursor in your editor first.' };
  const w = worker({ setup(api) { api.tabs.get = async () => sender.tab; api.tabs.sendMessage = async (...args) => { calls.push(args[1].keyPanel); return args[1].keyPanel === 'capture' ? answer : { ok: true }; }; } });
  const refused = await send(w, { keyUi: 'page', op: 'insert', tabId: 1, url: sender.url, args: {} });
  assert.equal(refused.ok, false); assert.match(refused.error, /Place the cursor/); assert.deepEqual(calls, ['capture']);
  answer = undefined; calls.length = 0;
  const silent = await send(w, { keyUi: 'page', op: 'insert', tabId: 1, url: sender.url, args: {} });
  assert.match(silent.error, /Click in your document/);
  calls.length = 0; const scan = await send(w, { keyUi: 'page', op: 'scan', tabId: 1, url: sender.url });
  assert.deepEqual(calls, ['scan']); assert.equal(scan.ok, true); assert.equal(scan.document.citations.length, 0);
});
test('scan answers are normalized before the panel sees them', async () => {
  const w = worker({ setup(api) { api.tabs.get = async () => sender.tab; api.tabs.sendMessage = async () => ({ ok: true, document: { service: 'google-docs', citations: [{ id: 'c', text: '(Doe)', href: 'javascript:x', items: [{ id: 's', extra: 1 }] }] } }); } });
  await send(w, { keyContent: true, action: 'editorContext', context: { kind: 'google-docs' } }, sender);
  const result = await send(w, { keyUi: 'page', op: 'scan', tabId: 1, url: sender.url });
  assert.equal(result.document.service, 'google-docs'); assert.deepEqual({ ...result.document.citations[0], items: result.document.citations[0].items.map(i => ({ ...i })) }, { id: 'c', text: '(Doe)', items: [{ id: 's' }] });
});
test('the Document request is sent to Key’s bridge with style and locale, errors keep Key’s message', async () => {
  const requests = [];
  const w = worker({ token: 't', fetch: async (url, init) => { requests.push([String(url), JSON.parse(init.body)]); return { ok: requests.length === 1, json: async () => requests.length === 1 ? { citations: [], changes: { citations: 0, bibliography: 0 } } : { error: 'Open a workspace in Key first' } }; } });
  const document = { service: 'google-docs', citations: [{ id: 'c', text: 'x', items: [{ id: 's' }] }], bibliography: [] };
  const ok = await send(w, { keyUi: 'document', workspaceId: 'w', document, style: 'apa', locale: 'en-GB' });
  assert.ok(ok.changes); assert.equal(requests[0][0], 'http://127.0.0.1:47615/document'); assert.deepEqual(requests[0][1], { ...document, workspaceId: 'w', style: 'apa', locale: 'en-GB' });
  const failed = await send(w, { keyUi: 'document', workspaceId: 'w', document });
  assert.equal(failed.ok, false); assert.equal(failed.error, 'Open a workspace in Key first');
});
test('per-document settings are kept by page, bounded and returned with the panel state', async () => {
  const w = worker({ setup(api) { api.tabs.get = async () => ({ ...sender.tab, url: 'https://docs.google.com/document/d/abc/edit?tab=t.0#heading=h' }); } });
  const url = 'https://docs.google.com/document/d/abc/edit';
  const saved = await send(w, { keyUi: 'documentSettings', tabId: 1, url, settings: { style: 'apa', locale: 'de-DE', citeCommand: 'evil', bibliography: '../x.tex', extra: 1 } });
  assert.deepEqual({ ...saved.settings }, { style: 'apa', locale: 'de-DE' });
  const state = await send(w, { keyUi: 'panelState', tabId: 1 });
  assert.deepEqual({ ...state.documentSettings }, { style: 'apa', locale: 'de-DE' });
  assert.equal((await send(w, { keyUi: 'documentSettings', tabId: 1, url: 'https://docs.google.com/document/d/other/edit', settings: {} })).ok, false);
});
test('MAIN-world adapters are initialized once so saving another cursor does not discard existing handles', async () => {
  let ready = false, loads = 0;
  const w = worker({ setup(api) { api.scripting = { executeScript: async request => { if (request.files) { loads++; ready = true; return []; } if (!request.args) return [{ result: ready }]; return [{ result: { result: { handle: 'saved-handle', prefix: 'Text', kind: 'cm6' } } }]; } }; } });
  const request = { keyContent: true, action: 'editor', operation: 'save' };
  assert.equal((await send(w, request, sender)).handle, 'saved-handle'); assert.equal((await send(w, request, sender)).handle, 'saved-handle'); assert.equal(loads, 1);
});
test('the worker reads only the sending document\'s own Docs export and keeps Docs API answers whole',async()=>{const fetched=[];const w=worker({fetch:async url=>{fetched.push(url);return new Response('<html><body><p>x</p></body></html>',{status:200});}});
 const docs={id:'key-test',url:'https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRs/edit',tab:{id:2,url:'https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRs/edit'},frameId:0};
 assert.match((await send(w,{keyContent:true,action:'docsExport',url:'https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRs/export?format=html'},docs)).html,/<p>x/);
 for(const url of['https://docs.google.com/document/d/1OtherDocumentIdXyz/export?format=html','https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRs/export?format=pdf','https://evil.test/document/d/1aBcDeFgHiJkLmNoPqRs/export?format=html'])assert.equal((await send(w,{keyContent:true,action:'docsExport',url},docs)).ok,false,url);
 assert.equal((await send(w,{keyContent:true,action:'docsExport',url:'https://docs.google.com/document/d/1aBcDeFgHiJkLmNoPqRs/export?format=html'},sender)).ok,false);
 assert.equal(fetched.length,1);
 assert.equal((await send(w,{keyContent:true,action:'docsApi',bibliography:{entries:['x']}},docs)).notConfigured,true);
});
