import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
const require = createRequire(import.meta.url);
const K = require('../src/save-model.js');
for (const file of ['model.js', 'item-types.js', 'panel-icons.js', 'panel-kit.js', 'capture-jobs.js', 'panel-capture.js', 'panel-save.js']) require(`../src/${file}`);
const tick = () => new Promise(setImmediate);
const href = id => `key://source/${id}`;
function lines(saved, capture, send = async () => ({ ok: true })) {
  const dom = new JSDOM('<main></main>'), calls = [];
  const list = K.createCaptureLines({ doc: dom.window.document, send: async m => { calls.push(m); return send(m); }, sourceHref: href, saved, capture });
  dom.window.document.querySelector('main').append(list);
  const row = part => { const r = list.querySelector(`[data-part="${part}"]`); return r && { tone: r.dataset.tone, status: r.querySelector('.line-status').textContent, detail: r.querySelector('.line-detail').hidden ? '' : r.querySelector('.line-detail').textContent, bar: r.querySelector('.line-progress'), action: r.querySelector('.line-action').textContent }; };
  return { list, row, calls, dom };
}
const cap = (fullText, transcript) => ({ id: 'c1', tabId: 1, url: 'https://p.test/a', sourceId: 's', title: 'Work', source: 'saved', startedAt: 1, ...(fullText ? { fullText } : {}), ...(transcript ? { transcript } : {}) });

test('the source line goes from saving to saved with Open, before its full text', () => {
  const f = lines({ pending: true, fullText: true, title: 'Work' });
  assert.deepEqual([f.row('source').tone, f.row('source').status, f.row('source').action], ['busy', 'Saving…', '']);
  assert.equal(f.row('fullText').status, 'Waiting for the source');
  assert.equal(f.row('source').bar.hidden, false);
  f.list.update({ saved: { id: 's', title: 'Work' }, capture: cap({ state: 'looking', host: 'publisher.test' }) });
  assert.deepEqual([f.row('source').tone, f.row('source').status, f.row('source').action], ['done', 'Saved', 'Open']);
  assert.equal(f.list.querySelector('[data-part=source] a').getAttribute('href'), 'key://source/s');
  assert.deepEqual([f.row('fullText').status, f.row('fullText').detail], ['Looking for the PDF…', 'Through this browser on publisher.test']);
  assert.equal(f.row('fullText').bar.classList.contains('indeterminate'), true);
});
test('every full-text outcome has its own line: downloading, PDF, page fallback and failure with Retry', async () => {
  const f = lines({ id: 's' }, cap({ state: 'downloading', bytes: 1.5 * 1024 * 1024, total: 3 * 1024 * 1024, host: 'publisher.test' }));
  assert.deepEqual([f.row('fullText').status, f.row('fullText').detail], ['Downloading the PDF…', '1.5 MB of 3.0 MB']);
  assert.equal(f.row('fullText').bar.querySelector('.line-progress-fill').style.width, '50%');
  assert.equal(f.row('fullText').bar.getAttribute('aria-valuenow'), '50');
  f.list.update({ capture: cap({ state: 'downloading', bytes: 300 * 1024 }) });
  assert.equal(f.row('fullText').detail, '300 KB'); assert.equal(f.row('fullText').bar.classList.contains('indeterminate'), true);
  f.list.update({ capture: cap({ state: 'pdf', host: 'publisher.test' }) });
  assert.deepEqual([f.row('fullText').tone, f.row('fullText').status, f.row('fullText').detail], ['done', 'PDF saved', 'From publisher.test']);
  assert.equal(f.row('fullText').bar.hidden, true);
  f.list.update({ capture: cap({ state: 'page', reason: 'check', mode: 'page' }) });
  assert.deepEqual([f.row('fullText').tone, f.row('fullText').status, f.row('fullText').detail], ['attention', 'PDF not available — saved the page instead', 'The site asked for a human check. The whole page was kept.']);
  f.list.update({ capture: cap({ state: 'page', reason: 'no-pdf', mode: 'article' }) });
  assert.match(f.row('fullText').detail, /No PDF on the page\. The article’s text was kept/);
  f.list.update({ capture: cap({ state: 'failed', reason: 'timeout', detail: 'Key no longer has this page. Open it in the browser, then retry.' }) });
  assert.deepEqual([f.row('fullText').tone, f.row('fullText').status, f.row('fullText').action], ['error', 'Full text not saved', 'Retry']);
  const retry = f.list.querySelector('[data-part=fullText] button'); retry.focus(); retry.click(); await tick();
  assert.deepEqual(f.calls.at(-1), { keyUi: 'captureRetry', id: 'c1', part: 'fullText' });
  // A later update with the same failure keeps the same button, so focus stays on it.
  f.list.update({ capture: cap({ state: 'failed', reason: 'timeout' }) });
  assert.equal(f.list.querySelector('[data-part=fullText] button'), retry);
});
test('transcript lines say which track was saved, that there are no captions, or why it failed', () => {
  const f = lines({ id: 'v' }, cap(undefined, { state: 'looking' }));
  assert.deepEqual([f.row('transcript').status, f.row('fullText')], ['Reading captions…', null]);
  f.list.update({ capture: cap(undefined, { state: 'saved', cues: 1240, language: 'en', label: 'English (auto-generated)', autoGenerated: true }) });
  assert.deepEqual([f.row('transcript').status, f.row('transcript').detail], ['Saved · 1,240 lines', 'English (auto-generated)']);
  f.list.update({ capture: cap(undefined, { state: 'none', provider: 'youtube' }) });
  assert.deepEqual([f.row('transcript').tone, f.row('transcript').status, f.row('transcript').detail, f.row('transcript').action], ['quiet', 'No captions for this video', 'Nothing was attached', '']);
  f.list.update({ capture: cap(undefined, { state: 'failed', detail: 'YouTube did not hand over this video’s captions.' }) });
  assert.deepEqual([f.row('transcript').status, f.row('transcript').action], ['Transcript not saved', 'Retry']);
  // Key's Media plugin is off: the panel says so with a hint instead of a bare failure.
  f.list.update({ capture: cap(undefined, { state: 'off' }) });
  assert.deepEqual([f.row('transcript').tone, f.row('transcript').status, f.row('transcript').detail, f.row('transcript').action], ['attention', 'Media is turned off in Key', 'The video was saved. Turn on Media in Key’s Settings › Plugins, then retry.', 'Retry']);
  assert.equal(K.captureRecord({ id: 'c', tabId: 1, url: 'https://v.test', sourceId: 's', transcript: { state: 'off' } }).transcript.state, 'off');
});
test('captures are bounded and per-site choices default on, with the reading list off', () => {
  const record = K.captureRecord({ id: 'c', tabId: 2, url: 'https://p.test', sourceId: 's', fullText: { state: 'downloading', bytes: -1, total: 10, host: 'h'.repeat(500), extra: 1 }, transcript: { state: 'bogus' }, token: 'x' });
  assert.deepEqual(record.fullText, { state: 'downloading', host: 'h'.repeat(200), total: 10 });
  assert.equal(record.transcript, undefined); assert.equal('token' in record, false);
  assert.equal(K.captureRecord({ id: 1 }), undefined);
  let prefs = K.rememberCapture({}, 'https://p.test', { fullText: false, evil: true });
  assert.deepEqual(K.captureChoice(prefs, 'https://p.test'), { fullText: false, transcript: true, readingList: false });
  prefs = K.rememberCapture(prefs, 'https://p.test', { readingList: true });
  assert.deepEqual(K.captureChoice(prefs, 'https://p.test'), { fullText: false, transcript: true, readingList: true });
  assert.deepEqual(K.captureChoice(prefs, 'https://q.test', { readingList: true }), { fullText: true, transcript: true, readingList: true });
  assert.throws(() => K.rememberCapture({}, 'https://p.test/path', {}));
  assert.equal(K.isAcademicType('preprint'), true); assert.equal(K.isAcademicType('newspaperArticle'), false); assert.equal(K.isVideoType('videoRecording'), true);
});

// The Save card's switches and destination.
const base = (itemType = 'journalArticle') => ({ tab: { id: 1, url: 'https://publisher.test/article' }, workspace: { id: 'w', name: 'Research' }, preview: { candidate: { itemType, title: 'Work', authors: ['Jane Doe'], doi: '10.1/x' }, pageState: 'page', matches: [], hints: [] }, targets: { workspaces: [{ id: 'w', name: 'Research' }], collections: [] } });
function card(state, send = async m => m.keyUi === 'save' ? { id: 's', title: 'Work', capture: cap({ state: 'waiting' }) } : { ok: true }) {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true }), changes = [], calls = [];
  const form = K.createSaveView({ doc: dom.window.document, state, send: async m => { calls.push(m); return send(m); }, changed: (draft, saved, error) => changes.push({ draft, saved, error }), reload() {}, cite() {} });
  dom.window.document.querySelector('main').append(form);
  return { dom, form, changes, calls };
}
test('a video shows Save transcript, an article Capture full text, a news page neither', () => {
  const video = card(base('videoRecording'));
  assert.equal(video.form.elements.transcript.checked, true); assert.equal(video.form.elements.fullText, undefined);
  const news = card(base('newspaperArticle'));
  assert.equal(news.form.querySelector('.capture-switches').children.length, 0);
  // Changing the type redraws the switches.
  const type = news.form.querySelector('select[aria-label="Item type"]'); type.value = 'preprint'; type.dispatchEvent(new news.dom.window.Event('change'));
  assert.ok(news.form.elements.fullText);
  const off = base(); off.captureChoice = { fullText: false, transcript: true };
  assert.equal(card(off).form.elements.fullText.checked, false);
});
test('Library or Reading list: the button follows the choice, it is remembered per site and sent with the draft', async () => {
  const f = card(base('videoRecording'));
  const [library, reading] = f.form.querySelectorAll('.save-mode .segment');
  assert.equal(library.getAttribute('aria-checked'), 'true'); assert.match(f.form.querySelector('[type=submit]').textContent, /Save to Research/);
  reading.click();
  assert.equal(reading.getAttribute('aria-checked'), 'true'); assert.match(f.form.querySelector('[type=submit]').textContent, /Add to reading list/);
  assert.deepEqual(f.calls.at(-1), { keyUi: 'rememberCapture', tabId: 1, choice: { readingList: true } });
  // Arrow keys move between the two, as in any radio group.
  reading.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.equal(library.getAttribute('aria-checked'), 'true'); reading.click();
  f.form.dispatchEvent(new f.dom.window.Event('submit', { cancelable: true })); await new Promise(setImmediate);
  const save = f.calls.find(c => c.keyUi === 'save');
  assert.deepEqual([save.draft.readingList, save.draft.transcript, save.itemType], [true, true, 'videoRecording']);
  assert.equal(f.changes.find(c => c.saved?.pending).saved.readingList, true);
  const remembered = base(); remembered.captureChoice = { readingList: true };
  assert.match(card(remembered).form.querySelector('[type=submit]').textContent, /Add to reading list/);
});
test('a failed save after its progress showed returns to the card with the error, edits kept', async () => {
  const f = card(base(), async m => { if (m.keyUi === 'save') throw Error('Key is offline.'); return {}; });
  f.form.dispatchEvent(new f.dom.window.Event('submit', { cancelable: true })); await new Promise(setImmediate);
  assert.equal(f.changes[0].saved.pending, true);
  assert.deepEqual([f.changes.at(-1).saved, f.changes.at(-1).error], [null, 'Key is offline. Your edits are kept.']);
  const again = base(); again.saveError = 'Key is offline. Your edits are kept.';
  assert.match(card(again).form.querySelector('[role=alert]').textContent, /Key is offline/);
});
test('the saved view shows the progress lines and follows capture changes; Attach full text reuses the job', async () => {
  const state = base(); state.saved = { id: 's', title: 'Work' }; state.capture = cap({ state: 'looking' });
  const f = card(state);
  assert.match(f.form.querySelector('h1').textContent, /Saved to Research/);
  f.form.captureChanged(cap({ state: 'pdf', host: 'publisher.test' }));
  assert.match(f.form.querySelector('[data-part=fullText] .line-status').textContent, /PDF saved/);
  const match = base(); match.preview.matches = [{ sourceId: 'old', certain: true, title: 'Work (2024)' }];
  const g = card(match, async m => m.keyUi === 'attachFullText' ? { capture: { ...cap({ state: 'waiting' }), source: 'existing', sourceId: 'old' } } : {});
  const attach = [...g.form.querySelectorAll('.match button')].find(b => /Attach full text/.test(b.textContent));
  attach.click(); await new Promise(setImmediate);
  assert.deepEqual(g.calls[0], { keyUi: 'attachFullText', tabId: 1, url: 'https://publisher.test/article', workspaceId: 'w', sourceId: 'old', title: 'Work (2024)', doi: '10.1/x' });
  assert.equal(g.changes.at(-1).saved.capture.source, 'existing');
});
