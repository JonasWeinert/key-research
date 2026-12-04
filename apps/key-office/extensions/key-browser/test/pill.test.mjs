import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { JSDOM, VirtualConsole } from 'jsdom';
import { worker } from './worker.mjs';
const require = createRequire(import.meta.url);
const K = require('../src/model.js'); require('../src/pill-detect.js'); require('../src/pill.js');
const corpus = (name, url) => new JSDOM(readFileSync(new URL(`corpus/fixtures/${name}.html`, import.meta.url), 'utf8'), { url, virtualConsole: new VirtualConsole() }).window.document;
const plain = v => JSON.parse(JSON.stringify(v));

test('detection from the address and the page’s own tags, on real saved pages', () => {
  const nature = K.detectPage(K.pageFacts(corpus('nature-article', 'https://www.nature.com/articles/s41586-021-03819-2')));
  assert.deepEqual(nature, { category: 'academic', confident: true });
  assert.deepEqual(K.detectPage(K.pageFacts(corpus('arxiv-abs', 'https://arxiv.org/abs/1706.03762'))), { category: 'preprint', confident: true });
  assert.equal(K.detectPage(K.pageFacts(corpus('springer-book', 'https://link.springer.com/book/10.1007/978-0-387-84858-7'))).category, 'book');
  assert.deepEqual(K.detectPage(K.pageFacts(corpus('youtube-video', 'https://www.youtube.com/watch?v=aircAruvnKk'))), { category: 'video', confident: true });
  assert.equal(K.detectPage(K.pageFacts(corpus('news-guardian', 'https://www.theguardian.com/science/2024/oct/09/nobel'))).category, 'news');
  assert.equal(K.detectPage({ url: 'https://www.overleaf.com/project/64f0c2', metas: {} }).category, 'editors');
  assert.equal(K.detectPage({ url: 'https://docs.google.com/document/d/abc/edit', metas: {} }).category, 'editors');
  assert.deepEqual(K.detectPage({ url: 'https://example.org/', metas: {}, types: [] }), { confident: true }, 'nothing Key can help with');
  assert.deepEqual(K.detectPage({ url: 'https://repo.example.org/item/1', metas: { citation_title: ['Work'] }, types: [] }), { category: 'academic', confident: false, maybe: ['academic', 'preprint', 'book'] });
  assert.equal(K.categoryOfType('preprint'), 'preprint'); assert.equal(K.categoryOfType('webpage'), undefined);
});

test('the pill offers what fits: add and read PDF, open when in the library, a video with its transcript, capture progress', () => {
  assert.equal(K.pillModel({ show: false }), undefined);
  assert.deepEqual(K.pillModel({ show: true, category: 'academic', pdf: true }).actions.map(a => [a.op, a.label]), [['add', 'Add to library'], ['readPdf', 'Read PDF']]);
  const open = K.pillModel({ show: true, category: 'academic', pdf: true, inLibrary: { sourceId: 's 1' } });
  assert.deepEqual(open.actions.map(a => a.label), ['In your library — Open', 'Read PDF']); assert.equal(open.actions[0].href, 'key://source/s%201'); assert.equal(open.tone, 'done');
  assert.deepEqual(K.pillModel({ show: true, category: 'video' }).actions.map(a => a.label), ['Add with transcript']);
  const busy = K.pillModel({ show: true, category: 'academic', pdf: true, capture: { sourceId: 's', fullText: { state: 'downloading' } } });
  assert.deepEqual([busy.actions.map(a => a.label), busy.status, busy.tone], [['In your library — Open'], 'Downloading PDF…', 'busy']);
  assert.equal(K.pillModel({ show: true, category: 'academic', capture: { sourceId: 's', fullText: { state: 'page' } } }).status, 'Page saved instead');
  // "Add to reading list" only while Key's reading list (its plugin) is on.
  assert.equal(K.pillModel({ show: true, category: 'academic' }).readingList, true);
  assert.equal(K.pillModel({ show: true, category: 'academic', readingListOff: true }).readingList, false);
});

function page() {
  const dom = new JSDOM('<!doctype html><body><input id="field"><p>Text</p></body>', { url: 'https://www.nature.com/articles/x', pretendToBeVisual: true });
  const calls = [];
  const pill = K.createPill({ doc: dom.window.document, send: async m => { calls.push(m); return m.action === 'pillDo' ? { state: { inLibrary: { sourceId: 's' }, capture: { sourceId: 's', fullText: { state: 'looking' } } } } : { ok: true }; } });
  const event = (type, init = {}) => Object.assign(new dom.window.Event(type, { bubbles: true, cancelable: true }), init);
  return { dom, doc: dom.window.document, pill, calls, event };
}
test('the pill never takes focus and is reachable by keyboard, with labels', async () => {
  const p = page();
  try {
    const field = p.doc.getElementById('field'); field.focus();
    p.pill.update({ show: true, category: 'academic', pdf: true });
    assert.equal(p.doc.activeElement, field, 'showing it leaves focus where it was');
    const buttons = [...p.pill.shadow.querySelectorAll('button')];
    assert.ok(buttons.every(b => b.tabIndex === 0)); assert.equal(p.pill.shadow.querySelector('.mark').getAttribute('aria-label'), 'Open Key’s panel (drag to move)');
    assert.equal(p.pill.pill.getAttribute('aria-label'), 'Key');
    const add = p.pill.shadow.querySelector('[data-op=add]');
    assert.equal(add.dispatchEvent(p.event('mousedown')), false, 'a press does not move focus');
    add.click(); await new Promise(setImmediate);
    assert.deepEqual(p.calls.at(-1), { action: 'pillDo', op: 'add' });
    assert.equal(p.doc.activeElement, field);
    assert.equal(p.pill.shadow.querySelector('.status').textContent, 'Finding PDF…');
    assert.equal(p.pill.shadow.querySelector('a.act').textContent, 'In your library — Open');
    // The host is fixed and outside the page's flow: nothing moves.
    assert.match(p.pill.shadow.querySelector('style').textContent, /\.pill \{ position: fixed;/);
  } finally { p.pill.dispose(); p.dom.window.close(); }
});
test('the pill collapses to the mark on scroll and after a pause, and expands on hover or focus', async () => {
  const p = page();
  try {
    p.pill.update({ show: true, category: 'video' });
    assert.equal(p.pill.collapsed, false);
    p.dom.window.dispatchEvent(new p.dom.window.Event('scroll'));
    assert.equal(p.pill.collapsed, true); assert.ok(p.pill.pill.hasAttribute('data-collapsed'));
    p.pill.pill.dispatchEvent(p.event('pointerenter')); assert.equal(p.pill.collapsed, false);
    p.pill.collapse(); p.pill.pill.dispatchEvent(new p.dom.window.FocusEvent('focusin')); assert.equal(p.pill.collapsed, false);
  } finally { p.pill.dispose(); p.dom.window.close(); }
});
test('dragging the mark moves the pill and remembers the place; a plain click opens the panel; the menu hides it', async () => {
  const p = page();
  try {
    p.pill.update({ show: true, category: 'academic', position: 30 });
    assert.equal(p.pill.pill.style.top, '30%');
    const mark = p.pill.shadow.querySelector('.mark');
    mark.dispatchEvent(p.event('pointerdown', { clientY: 300, pointerId: 1 })); mark.dispatchEvent(p.event('pointermove', { clientY: 380 })); mark.dispatchEvent(p.event('pointerup')); mark.click();
    assert.ok(p.pill.top > 30); assert.equal(p.calls.at(-1).action, 'pillPosition'); assert.equal(p.calls.some(c => c.action === 'panel'), false);
    mark.dispatchEvent(p.event('pointerdown', { clientY: 300 })); mark.dispatchEvent(p.event('pointerup')); mark.click();
    assert.deepEqual(p.calls.at(-1), { action: 'panel', view: 'save' });
    // Alt+arrows move it from the keyboard too.
    const before = p.pill.top; mark.dispatchEvent(new p.dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true })); assert.equal(p.pill.top, before - 5);
    p.pill.shadow.querySelector('.more').click();
    const items = [...p.pill.shadow.querySelectorAll('[role=menuitem]')].map(b => b.textContent);
    assert.deepEqual(items, ['Add to reading list', 'Open Key’s panel', 'Hide on this site', 'Hide for 1 day']);
    [...p.pill.shadow.querySelectorAll('[role=menuitem]')].find(b => b.textContent === 'Hide for 1 day').click(); await new Promise(setImmediate);
    assert.deepEqual(p.calls.at(-1), { action: 'pillHide', scope: 'day' }); assert.equal(p.pill.pill.hidden, true);
  } finally { p.pill.dispose(); p.dom.window.close(); }
});

// The worker's decision, with Key's preview answered here.
function decide({ settings, preview = { candidate: { itemType: 'journalArticle', title: 'Work' }, pageState: 'page', matches: [], hints: [{ mediaType: 'application/pdf', url: 'https://www.nature.com/x.pdf' }] } } = {}) {
  const requests = [];
  const w = worker({ token: "secret", fetch: async (url, init) => { if (String(url).endsWith('/settings')) return Response.json({ changedAt: 0 }); requests.push([String(url), init]); if (String(url).includes('/next')) return new Promise(() => {}); return Response.json(preview); }, setup(api) { api.scripting = { executeScript: async a => a.files ? [] : [{ result: { kind: 'page', url: 'x', pageUrl: 'x', title: 'Work', html: '<html>' } }] }; } });
  if (settings) w.local.settings = settings;
  const ask = (url, facts) => new Promise(resolve => w.events.get('message')({ keyContent: true, action: 'pill', facts: { url, metas: {}, types: [], ...facts } }, { id: 'key-test', tab: { id: 3, url }, frameId: 0, url }, resolve));
  return { w, requests, ask };
}
test('the worker shows the pill only where the settings allow, and sends a page to Key only for kinds turned on', async () => {
  const article = { metas: { citation_title: ['Work'], citation_journal_title: ['Nature'] } };
  let d = decide();
  assert.deepEqual(plain(await d.ask('https://www.nature.com/articles/x', article)), { show: true, category: 'academic', pdf: true });
  assert.equal(d.requests.filter(([u]) => u.endsWith('/preview')).length, 1);
  await d.ask('https://www.nature.com/articles/x', article);
  assert.equal(d.requests.filter(([u]) => u.endsWith('/preview')).length, 1, 'cached per address');
  // News is off by default: nothing is sent.
  d = decide();
  assert.equal((await d.ask('https://www.theguardian.com/a', { types: ['NewsArticle'] })).show, false);
  assert.equal(d.requests.filter(([u]) => !u.includes('/next')).length, 0);
  // A video is known by its address: shown without sending the page.
  d = decide();
  assert.deepEqual(plain(await d.ask('https://www.youtube.com/watch?v=x')), { show: true, category: 'video', pdf: false });
  // Only Key's /info is asked (whether its reading list is on), which carries nothing of the page.
  assert.equal(d.requests.filter(([u]) => !u.includes('/next') && !u.endsWith('/info')).length, 0);
  // Blocked, switched off, an editor, or not paired: nothing.
  d = decide({ settings: { pill: { block: ['nature.com'] } } });
  assert.equal((await d.ask('https://www.nature.com/articles/x', article)).reason, 'settings'); assert.equal(d.requests.filter(([u]) => !u.includes('/next')).length, 0);
  d = decide({ settings: { pill: { enabled: false } } });
  assert.equal((await d.ask('https://www.nature.com/articles/x', article)).show, false);
  assert.equal((await decide().ask('https://www.overleaf.com/project/1')).reason, 'editor');
  // Already in the library: the worker says which source.
  d = decide({ preview: { candidate: { itemType: 'journalArticle' }, pageState: 'page', matches: [{ sourceId: 's', certain: true, title: 'Work' }], hints: [] } });
  assert.deepEqual(plain((await d.ask('https://www.nature.com/articles/y', article)).inLibrary), { sourceId: 's', title: 'Work' });
  // A bot check never shows the pill.
  d = decide({ preview: { candidate: {}, pageState: 'bot-check' } });
  assert.equal((await d.ask('https://www.nature.com/articles/z', article)).show, false);
});
test('Hide on this site adds it to the block list; Hide for 1 day snoozes it; the position is kept per site', async () => {
  const d = decide();
  const say = (action, extra) => new Promise(resolve => d.w.events.get('message')({ keyContent: true, action, ...extra }, { id: 'key-test', tab: { id: 3, url: 'https://www.nature.com/articles/x' }, frameId: 0, url: 'https://www.nature.com/articles/x' }, resolve));
  await say('pillHide', { scope: 'site' }); assert.deepEqual(plain(d.w.local.settings.pill.block), ['nature.com']);
  await say('pillHide', { scope: 'day' }); assert.ok(d.w.local.pillSnooze['nature.com'] > Date.now() + 23 * 3600e3);
  await say('pillPosition', { top: 140 }); assert.equal(d.w.local.pillPositions['nature.com'], 92);
  assert.equal((await d.ask('https://www.nature.com/articles/x', { metas: { citation_title: ['W'], citation_journal_title: ['J'] } })).reason, 'snoozed');
});
