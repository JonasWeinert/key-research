import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worker } from './worker.mjs';
// The worker's full-text and transcript jobs after a save, with Key and the publisher answered here.
const page = { kind: 'page', url: 'https://publisher.test/work', pageUrl: 'https://publisher.test/work', title: 'Work', html: '<title>Work</title>' };
const plain = value => JSON.parse(JSON.stringify(value));
const until = async (check, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 5))) if (await check()) return; throw Error('timed out'); };
function fixture({ pdf = '%PDF-1.7 fixture', look = { pdf: undefined }, captions, key = {} } = {}) {
  const requests = [], messages = [], removed = [];
  let nextTab = 10;
  const w = worker({
    fetch: async (url, init = {}) => {
      url = String(url); requests.push([url, init]);
      if (url.startsWith('https://publisher.test/')) return new Response(pdf, { headers: { 'content-type': 'application/pdf', 'content-length': String(pdf.length) } });
      if (url.startsWith('https://captions.test/')) return new Response('WEBVTT\n\n00:01.000 --> 00:02.000\nHello');
      const path = new URL(url).pathname.split('/')[1];
      // Key's job line stays open (it answers within 20 seconds in real use).
      if (path === 'next') return new Promise(() => {});
      if (key[path]) return key[path](url, init);
      if (path === 'save') return Response.json({ id: 's', title: 'Work', source: { id: 's', kind: JSON.parse(init.body).kind === 'video' ? 'video' : 'reference' } });
      if (path === 'clip-pdf') return Response.json({ id: 's', kind: 'pdf' });
      if (path === 'full-text') return Response.json({ id: 's', kind: 'page', mode: 'article' });
      if (path === 'transcript') return Response.json({ id: 's', cues: 1 });
      return Response.json({});
    },
    setup(api) {
      api.tabs.get = async id => id === 1 ? { id: 1, url: page.url, title: 'Work' } : { id, url: 'https://publisher.test/work.pdf', status: 'complete' };
      api.tabs.create = async ({ url }) => ({ id: nextTab++, url, windowId: 1 });
      api.tabs.remove = async id => { removed.push(id); };
      api.tabs.group = async () => 7; api.tabGroups = { query: async () => [], update: async () => ({}) };
      api.windows = { getAll: async () => [{ id: 1, incognito: false }], create: async () => ({ tabs: [{ id: nextTab++, windowId: 1 }] }) };
      api.runtime.sendMessage = async message => { messages.push(message); };
      api.scripting = { executeScript: async args => {
        if (args.files) return [];
        const source = String(args.func);
        if (source.includes('keyFindPdf')) return [{ result: look }];
        if (source.includes('keyReadCaptions')) { assert.equal(args.world, 'MAIN'); return [{ result: captions }]; }
        return [{ result: page }];
      } };
    },
  });
  w.local.token = 'secret';
  const send = message => new Promise(resolve => w.events.get('message')(message, { id: 'key-test', url: 'chrome-extension://key-test/panel.html' }, resolve));
  const save = extra => send({ keyUi: 'save', tabId: 1, url: page.url, workspaceId: 'w', itemType: 'journalArticle', pdfUrl: 'https://publisher.test/work.pdf', draft: { patch: {}, tags: [], note: '', fullText: true }, ...extra });
  const capture = async () => Object.values(w.session.captures ?? {})[0];
  return { w, requests, messages, removed, send, save, capture };
}

test('Save answers at once; the PDF then comes through a background tab and becomes the full text', async () => {
  const f = fixture();
  const result = await f.save();
  assert.equal(result.id, 's'); assert.equal(result.capture.fullText.state, 'waiting');
  assert.equal(JSON.parse(f.requests[0][1].body).draft.fullText, true, 'Key keeps the page aside');
  await until(async () => (await f.capture())?.fullText?.state === 'looking' && Object.keys(f.w.session.jobs ?? {}).length);
  const [tabId, job] = Object.entries(f.w.session.jobs)[0];
  assert.deepEqual([job.url, job.direct, job.local], ['https://publisher.test/work.pdf', true, result.capture.id]);
  // The tab's answer is a PDF: fetched with the browser's session, uploaded with progress.
  f.w.events.get('headers')({ tabId: Number(tabId), url: 'https://publisher.test/work.pdf', statusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/pdf' }] });
  await until(async () => (await f.capture()).fullText.state === 'pdf');
  const upload = f.requests.find(([url]) => url.includes('/clip-pdf'));
  assert.match(upload[0], /sourceId=s/); assert.match(upload[0], /fullText=1/); assert.equal(upload[1].headers.authorization, 'Bearer secret');
  assert.equal(f.requests.find(([url]) => url.startsWith('https://publisher.test/'))[1].credentials, 'include');
  assert.equal(f.requests.some(([url]) => url.includes('/status/')), false, 'a capture is not one of Key’s jobs');
  assert.deepEqual(f.removed, [Number(tabId)]); assert.deepEqual(plain(f.w.session.jobs), {});
  assert.ok(f.messages.some(m => m.keyCapture?.fullText?.state === 'downloading'));
  assert.equal((await f.capture()).fullText.host, 'publisher.test');
});
test('a bot check, a non-PDF answer or a timeout saves the page instead, with the reason', async () => {
  for (const [name, setup, reason] of [
    ['check', f => f.w.events.get('updated')(Object.keys(f.w.session.jobs)[0] * 1, { status: 'complete' }, { url: 'https://publisher.test/work.pdf' }), 'check'],
    ['not a PDF', f => f.w.events.get('headers')({ tabId: Object.keys(f.w.session.jobs)[0] * 1, url: 'https://publisher.test/work.pdf', statusCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/pdf' }] }), 'not-pdf'],
    ['timeout', f => { for (const job of Object.values(f.w.session.jobs)) job.deadline = Date.now() - 1; f.w.events.get('alarm')(); }, 'timeout'],
  ]) {
    const f = fixture({ look: { check: true }, pdf: name === 'not a PDF' ? '<html>Sign in</html>' : '%PDF-1.7' });
    await f.save();
    await until(() => Object.keys(f.w.session.jobs ?? {}).length);
    setup(f);
    await until(async () => (await f.capture()).fullText.state === 'page');
    const sent = JSON.parse(f.requests.find(([url]) => url.endsWith('/full-text'))[1].body);
    assert.deepEqual([sent.sourceId, sent.reason, sent.url, 'html' in sent], ['s', reason, page.url, false], name);
    assert.deepEqual(plain((await f.capture()).fullText), { state: 'page', reason, mode: 'article', pdfUrl: 'https://publisher.test/work.pdf' }, name);
  }
});
test('when Key no longer has the page it is read again from the tab; a failure offers Retry, which starts over', async () => {
  let tries = 0;
  const f = fixture({ look: { check: true }, key: { 'full-text': async (url, init) => (++tries === 1 ? Response.json({ error: 'Key no longer has this page.' }, { status: 400 }) : JSON.parse(init.body).html ? Response.json({ mode: 'page' }) : Response.json({ error: 'no' }, { status: 400 })) } });
  await f.save();
  await until(() => Object.keys(f.w.session.jobs ?? {}).length);
  f.w.events.get('updated')(Number(Object.keys(f.w.session.jobs)[0]), { status: 'complete' }, { url: 'https://publisher.test/work.pdf' });
  await until(async () => (await f.capture()).fullText.state === 'page');
  assert.equal(JSON.parse(f.requests.filter(([u]) => u.endsWith('/full-text')).at(-1)[1].body).html, page.html);
  // Every route refuses: failed, with what Key said; Retry opens a new tab.
  const g = fixture({ look: { check: true }, key: { 'full-text': async () => Response.json({ error: 'Key could not save the page' }, { status: 400 }) } });
  const saved = await g.save();
  g.w.chrome.tabs.get = async id => ({ id, url: 'https://elsewhere.test/', status: 'complete' });
  await until(() => Object.keys(g.w.session.jobs ?? {}).length);
  g.w.events.get('updated')(Number(Object.keys(g.w.session.jobs)[0]), { status: 'complete' }, { url: 'https://publisher.test/work.pdf' });
  await until(async () => (await g.capture()).fullText.state === 'failed');
  assert.equal((await g.capture()).fullText.detail, 'Key could not save the page');
  await g.send({ keyUi: 'captureRetry', id: saved.capture.id, part: 'fullText' });
  await until(() => Object.keys(g.w.session.jobs ?? {}).length);
  assert.equal((await g.capture()).fullText.state, 'looking');
});
test('the panel finds the tab’s captures again after closing, and the switch off saves the page as before', async () => {
  const f = fixture();
  await f.save();
  const state = await f.send({ keyUi: 'panelState', tabId: 1 });
  assert.equal(state.captures.length, 1); assert.deepEqual(plain(state.captureChoice), { fullText: true, transcript: true, readingList: false });
  await f.send({ keyUi: 'rememberCapture', tabId: 1, choice: { fullText: false, readingList: true } });
  assert.deepEqual(plain((await f.send({ keyUi: 'panelState', tabId: 1 })).captureChoice), { fullText: false, transcript: true, readingList: true });
  const off = fixture();
  const result = await off.save({ draft: { patch: {}, tags: [], note: '', fullText: false } });
  assert.equal(result.capture, undefined); assert.equal(JSON.parse(off.requests[0][1].body).draft.fullText, false);
  // Not an academic item: no capture and no fullText for Key.
  const news = fixture();
  await news.save({ itemType: 'newspaperArticle' });
  assert.equal('fullText' in JSON.parse(news.requests[0][1].body).draft, false);
});
test('a video’s captions are read in the page, parsed by Key and saved, or there are none', async () => {
  const video = { itemType: 'videoRecording', pdfUrl: undefined, draft: { patch: {}, tags: [], note: '', transcript: true } };
  const f = fixture({ captions: { provider: 'vimeo', track: { url: 'https://captions.test/en.vtt', format: 'webvtt', via: 'track', language: 'en', label: 'English', autoGenerated: false } } });
  const result = await f.save(video);
  assert.equal(result.capture.transcript.state, 'waiting'); assert.equal(result.capture.fullText, undefined);
  await until(async () => (await f.capture()).transcript.state === 'saved').catch(async e => { throw Error(JSON.stringify(await f.capture())); });
  const sent = JSON.parse(f.requests.find(([url]) => url.endsWith('/transcript'))[1].body);
  assert.deepEqual({ ...sent, text: sent.text.slice(0, 6) }, { sourceId: 's', workspaceId: 'w', text: 'WEBVTT', format: 'webvtt', provider: 'vimeo', language: 'en', label: 'English', autoGenerated: false, url: page.url, via: 'track' });
  assert.equal(f.requests.find(([url]) => url.startsWith('https://captions.test/'))[1].credentials, 'omit');
  const none = fixture({ captions: { provider: 'youtube', none: true } });
  await none.save(video);
  await until(async () => (await none.capture()).transcript.state === 'none');
  assert.equal(none.requests.some(([url]) => url.endsWith('/transcript')), false);
  const refused = fixture({ captions: { provider: 'youtube', error: 'YouTube did not hand over this video’s captions.' } });
  await refused.save(video);
  await until(async () => (await refused.capture()).transcript.state === 'failed');
  assert.match((await refused.capture()).transcript.detail, /YouTube did not hand over/);
});
