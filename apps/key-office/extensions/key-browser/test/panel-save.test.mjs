import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { JSDOM } from 'jsdom';
const require = createRequire(import.meta.url);
const K = require('../src/save-model.js');
for (const file of ['item-types.js', 'panel-icons.js', 'panel-kit.js', 'capture-jobs.js', 'panel-capture.js', 'panel-save.js']) require(`../src/${file}`);
const base = () => ({ tab: { id: 1, url: 'https://publisher.test/article' }, workspace: { id: 'w', name: 'Research' }, preview: { candidate: { itemType: 'journalArticle', title: 'Work', authors: ['Jane Doe'], containerTitle: 'Journal', date: '2024', abstract: 'What the article found.' }, pageState: 'page', matches: [], hints: [{ url: 'https://publisher.test/article.pdf', mediaType: 'application/pdf' }] }, targets: { workspaces: [{ id: 'w', name: 'Research' }], collections: [{ id: 'c', name: 'Papers', parentId: null }, { id: 'd', name: 'Methods', parentId: 'c' }], preferences: { recent: [{ workspaceId: 'w', collectionId: 'd' }] } } });
const tick = () => new Promise(setImmediate);
function fixture(state = base(), send = async () => ({ id: 's', title: 'Saved work' })) {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true }); const changes = [], calls = [];
  const form = K.createSaveView({ doc: dom.window.document, state, send: async m => { calls.push(m); return send(m); }, changed: (draft, saved) => changes.push({ draft, saved }), reload() {}, cite() { calls.push('cite'); } });
  dom.window.document.querySelector('main').append(form);
  const key = (target, init) => target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  return { dom, form, changes, calls, key, close() { dom.window.close(); } };
}
test('Save submits explicit edits, a chosen collection, tags, a note and the full-text choice', async () => {
  const f = fixture();
  try {
    const input = f.form.elements; input.title.value = 'Edited title'; input.title.dispatchEvent(new f.dom.window.Event('input'));
    f.form.querySelector('.collection-current').click();
    const options = [...f.form.querySelectorAll('.collection-option')]; assert.deepEqual(options.map(o => o.textContent), ['Research (no collection)', 'Papers', 'Methods']);
    assert.equal(options[2].style.getPropertyValue('--depth'), '1');
    options[1].click(); assert.match(f.form.querySelector('.collection-path').textContent, /Research › Papers/);
    assert.match(f.form.querySelector('[type=submit]').textContent, /Save to Papers/);
    const tags = f.form.querySelector('[aria-label="Tags"]'); for (const t of ['AI', 'papers']) { tags.value = t; f.key(tags, { key: 'Enter' }); }
    input.note.value = 'Read methods'; input.note.dispatchEvent(new f.dom.window.Event('input'));
    assert.equal(input.savePdf, undefined, 'one full-text control, not two');
    assert.match(f.form.querySelector('.capture-switches').textContent, /Capture full text.*The PDF from publisher\.test, else this page/);
    assert.equal(input.fullText.checked, true); input.fullText.checked = false; input.fullText.dispatchEvent(new f.dom.window.Event('change')); input.fullText.checked = true; input.fullText.dispatchEvent(new f.dom.window.Event('change'));
    assert.deepEqual(f.calls.filter(c => c.keyUi === 'rememberCapture').map(c => c.choice), [{ fullText: false }, { fullText: true }]); f.calls.length = 0;
    f.key(f.form, { key: 'Enter', metaKey: true }); await tick();
    assert.equal(f.calls[0].keyUi, 'save');
    assert.deepEqual(f.calls[0].draft, { patch: { title: 'Edited title' }, tags: ['AI', 'papers'], note: 'Read methods', savePdf: true, fullText: true, collectionId: 'c' });
    assert.equal(f.calls[0].itemType, 'journalArticle');
    // The progress lines show before Key answers, the source first.
    assert.equal(f.changes.find(c => c.saved?.pending).saved.fullText, true);
    assert.equal(f.calls[0].pdfUrl, 'https://publisher.test/article.pdf'); assert.equal(f.changes.at(-1).saved.id, 's');
    assert.deepEqual(f.calls[1], { keyUi: 'rememberTarget', tabId: 1, target: { workspaceId: 'w', collectionId: 'c' } });
  } finally { f.close(); }
});
test('collection search, recent destinations and type changes update the card', () => {
  const f = fixture();
  try {
    assert.equal(f.form.querySelector('.recent-targets .btn').textContent, 'Methods');
    f.form.querySelector('.recent-targets .btn').click(); assert.match(f.form.querySelector('.collection-path').textContent, /Methods/); assert.equal(f.form.querySelector('.recent-targets'), null);
    f.form.querySelector('.collection-current').click(); const find = f.form.querySelector('[aria-label="Find a collection"]');
    find.value = 'zzz'; find.dispatchEvent(new f.dom.window.Event('input')); assert.match(f.form.querySelector('.collection-list').textContent, /No collection matches/);
    const type = f.form.querySelector('select[aria-label="Item type"]'); type.value = 'videoRecording'; type.dispatchEvent(new f.dom.window.Event('change'));
    assert.equal(f.form.querySelector('.type-chip .chip-value').textContent, 'Video'); assert.equal(f.changes.at(-1).draft.patch.itemType, 'videoRecording');
    assert.match(f.form.querySelector('.excerpt').textContent, /What the article found/); assert.ok(f.form.querySelector('.badge'));
  } finally { f.close(); }
});
test('a certain duplicate offers Open and Update and submits an explicit update id', async () => {
  const state = base(); state.preview.matches = [{ sourceId: 'existing', certain: true, title: 'Work (2024)' }];
  const f = fixture(state);
  try {
    assert.match(f.form.textContent, /Already in your library/); assert.match(f.form.querySelector('.match a').href, /existing/);
    const update = f.form.querySelector('.match button'); assert.equal(update.getAttribute('aria-pressed'), 'true'); assert.match(f.form.querySelector('[type=submit]').textContent, /Update in Key/);
    update.click(); assert.match(f.form.querySelector('[type=submit]').textContent, /Save to Research/); update.click();
    f.form.dispatchEvent(new f.dom.window.Event('submit', { cancelable: true })); await tick();
    assert.equal(f.calls[0].draft.updateId, 'existing'); assert.equal(f.changes.at(-1).saved.updated, true);
  } finally { f.close(); }
});
test('a possible duplicate does not update unless asked', async () => {
  const state = base(); state.preview.matches = [{ sourceId: 'maybe', certain: false }];
  const f = fixture(state);
  try {
    assert.match(f.form.textContent, /Possibly in your library/); assert.equal(f.form.querySelector('.match button').getAttribute('aria-pressed'), 'false');
    f.form.dispatchEvent(new f.dom.window.Event('submit', { cancelable: true })); await tick(); assert.equal(f.calls[0].draft.updateId, undefined);
  } finally { f.close(); }
});
test('refused saves keep edits and unlock Retry without adding another source', async () => {
  const state = base(); state.captureChoice = { fullText: false };
  const f = fixture(state, async () => { throw Error('Key is offline.'); });
  try {
    f.form.elements.title.value = 'Kept title'; f.form.elements.title.dispatchEvent(new f.dom.window.Event('input'));
    f.form.dispatchEvent(new f.dom.window.Event('submit', { cancelable: true })); await tick();
    assert.match(f.form.querySelector('[role=alert]').textContent, /Your edits are kept/); assert.equal(f.form.querySelector('[type=submit]').disabled, false);
    assert.equal(f.form.elements.title.value, 'Kept title'); assert.equal(f.calls.length, 1);
    f.form.elements.title.value = ' '; f.form.elements.title.dispatchEvent(new f.dom.window.Event('input'));
    f.form.dispatchEvent(new f.dom.window.Event('submit', { cancelable: true })); await tick(); assert.equal(f.calls.length, 1); assert.match(f.form.querySelector('[role=alert]').textContent, /Add a title/);
  } finally { f.close(); }
});
test('author chips keep the original metadata and ignore IME Enter', () => {
  const state = base(), f = fixture(state);
  try {
    f.form.querySelector('[aria-label="Remove Jane Doe"]').click(); assert.deepEqual(state.preview.candidate.authors, ['Jane Doe']); assert.deepEqual(f.changes.at(-1).draft.authors, []);
    const add = f.form.querySelector('input[aria-label="Authors"]'); add.value = 'Alex Smith';
    f.key(add, { key: 'Enter', isComposing: true }); assert.equal(add.value, 'Alex Smith');
    f.key(add, { key: 'Enter' }); assert.deepEqual(f.changes.at(-1).draft.authors, ['Alex Smith']);
    f.key(add, { key: 'Backspace' }); assert.deepEqual(f.changes.at(-1).draft.authors, []);
  } finally { f.close(); }
});
test('saved and partially saved states offer Open in Key and Cite and explain a missing PDF', () => {
  const state = { ...base(), draft: { collectionId: 'c' }, saved: { id: 's', title: 'Saved work', pdfError: 'The publisher needs you to sign in.' } };
  const f = fixture(state);
  try {
    assert.match(f.form.textContent, /Saved to Papers/); assert.match(f.form.textContent, /saved without its PDF/);
    assert.equal(f.form.querySelector('a.primary').textContent, 'Open in Key'); assert.equal(f.form.querySelectorAll('.primary').length, 1);
    [...f.form.querySelectorAll('button')].find(b => b.textContent === 'Cite').click(); assert.deepEqual(f.calls, ['cite']);
  } finally { f.close(); }
});
test('each item type shows its own fields, and Add field reaches the rest', () => {
  const state = base();
  state.preview.candidate = { itemType: 'videoRecording', title: 'AlphaFold: the making of a breakthrough', authors: ['Google DeepMind'], containerTitle: 'YouTube', date: '2020-11-30', url: 'https://www.youtube.com/watch?v=x', properties: { publishedAt: '2020-11-30T16:00:12-08:00', mediaMetadata: { duration: 'PT7M54S', thumbnailUrl: 'https://i.ytimg.com/vi/x/hq.jpg' } } };
  state.preview.hints = [];
  const f = fixture(state);
  try {
    const labels = () => [...f.form.querySelectorAll('.item-card .field-list > .field-row:not(.add-field) > .field-label')].map(l => l.textContent);
    assert.deepEqual(labels(), ['Platform', 'Date', 'Duration', 'URL']);
    assert.equal(f.form.querySelector('.field-row.readonly .field-value').textContent, '7:54'); assert.equal(f.form.querySelector('.field-hint').textContent, '16:00 UTC-08:00');
    assert.equal(f.form.querySelector('.thumbnail img').getAttribute('src'), 'https://i.ytimg.com/vi/x/hq.jpg'); assert.equal(f.form.querySelector('.thumbnail-duration').textContent, '7:54');
    assert.equal(f.form.elements.volume, undefined); assert.equal(f.form.querySelector('input[aria-label="Creators"]').placeholder, 'Add creator');
    const add = f.form.querySelector('select[aria-label="Add a field"]'); add.value = 'language'; add.dispatchEvent(new f.dom.window.Event('change'));
    assert.ok(labels().includes('Language')); assert.equal([...add.options].some(o => o.value === 'language'), false);
    f.form.elements.language.value = 'en'; f.form.elements.language.dispatchEvent(new f.dom.window.Event('input')); assert.equal(f.changes.at(-1).draft.patch.language, 'en');
    const type = f.form.querySelector('select[aria-label="Item type"]'); type.value = 'thesis'; type.dispatchEvent(new f.dom.window.Event('change'));
    assert.deepEqual(labels().slice(0, 4), ['Institution', 'Degree', 'Date', 'Place']);
  } finally { f.close(); }
});
test('news sections, versions and a chapter’s editors have their own fields', () => {
  const state = base();
  state.preview.candidate = { itemType: 'newspaperArticle', title: 'Story', containerTitle: 'The Daily', section: 'Science', date: '2025-01-02' };
  let f = fixture(state);
  const labels = () => [...f.form.querySelectorAll('.item-card .field-list > .field-row:not(.add-field) > .field-label')].map(l => l.textContent);
  try {
    assert.deepEqual(labels().slice(0, 3), ['Publication', 'Section', 'Date']); assert.equal(f.form.elements.section.value, 'Science');
    const type = f.form.querySelector('select[aria-label="Item type"]'); type.value = 'computerProgram'; type.dispatchEvent(new f.dom.window.Event('change'));
    assert.deepEqual(labels().slice(0, 2), ['Repository', 'Version']);
    f.form.elements.version.value = '1.4.2'; f.form.elements.version.dispatchEvent(new f.dom.window.Event('input')); assert.equal(f.changes.at(-1).draft.patch.version, '1.4.2');
  } finally { f.close(); }
  state.preview.candidate = { itemType: 'bookSection', title: 'Chapter', containerTitle: 'Handbook', creators: [{ family: 'Doe', given: 'Jane' }, { family: 'Roe', given: 'Ann', role: 'editor' }] };
  f = fixture(state);
  try {
    assert.deepEqual(labels().slice(0, 2), ['Book', 'Editors']);
    assert.deepEqual([...f.form.querySelectorAll('.authors .token')].map(t => t.textContent.trim()), ['Jane Doe']);
    const editors = f.form.querySelector('input[aria-label="Editors"]'); editors.value = 'Bo Lee'; f.key(editors, { key: 'Enter' });
    assert.deepEqual(f.changes.at(-1).draft.editors, ['Ann Roe', 'Bo Lee']);
  } finally { f.close(); }
});
test('a long byline shows six names and a chip that opens the rest', () => {
  const state = base(); state.preview.candidate.authors = Array.from({ length: 34 }, (_, i) => `Author ${i + 1}`);
  const f = fixture(state);
  try {
    assert.equal(f.form.querySelectorAll('.authors .token').length, 6); const more = f.form.querySelector('.token-more'); assert.equal(more.textContent, '+28 more');
    more.click(); assert.equal(f.form.querySelectorAll('.authors .token').length, 34); assert.equal(f.form.querySelector('.token-more'), null);
  } finally { f.close(); }
});
test('durations and publication times read naturally', () => {
  assert.equal(K.duration('PT1120S'), '18:40'); assert.equal(K.duration('PT00H01M02S'), '1:02'); assert.equal(K.duration('PT1H2M3S'), '1:02:03'); assert.equal(K.duration(95), '1:35'); assert.equal(K.duration('soon'), '');
  assert.equal(K.publishedTime('2026-11-30T06:00:31.000Z'), '06:00 UTC'); assert.equal(K.publishedTime('2026-11-30'), '');
});
test("item types come from Key's table: Key's and CSL's names find the panel's type, and scholarly types are known", () => {
  assert.equal(K.typeAliases.chapter, 'bookSection');
  assert.equal(K.typeAliases['paper-conference'], 'conferencePaper');
  assert.equal(K.typeAliases.news, 'newspaperArticle');
  assert.deepEqual(['journalArticle', 'article-journal', 'chapter', 'manuscript', 'webpage', 'videoRecording'].map(K.isAcademicType), [true, true, true, true, false, false]);
});
