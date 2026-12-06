import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
for (const file of ['save-model.js', 'panel-protocol.js', 'item-types.js', 'panel-icons.js', 'panel-kit.js', 'contributions.js', 'capture-jobs.js', 'panel-capture.js', 'panel-save.js', 'panel-cite.js', 'panel-document.js']) require(`../src/${file}`);
const K = require('../src/panel.js');
const C = K.contributions;
const html = readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const tick = () => new Promise(setImmediate);

const wordcount = {
  id: 'org.example.wordcount', name: 'Word Count',
  pageActions: [{ id: 'count', title: 'Count words', placement: 'panel', icon: null, capabilities: ['readSelection'] }, { id: 'pill', title: 'Count', placement: 'pill', capabilities: [] }],
  panelSections: [{ id: 'count', title: 'Word count' }],
  saveFields: [{ id: 'length', label: 'Length', input: 'choice', options: [{ value: 'short', label: 'Short read' }, { value: 'long', label: 'Long read' }], placeholder: null }],
};

test('the kit draws only its own components, with text as text', () => {
  const doc = new JSDOM('<body></body>').window.document;
  const node = C.renderKit(doc, { component: 'Section', props: { title: '<b>Count</b>' }, children: [
    { component: 'Badge', props: { text: '3 words', tone: 'info' } },
    { component: 'Script', props: { src: 'https://evil.test/x.js' } },
    { component: 'Text', props: { text: '<img src=x onerror=alert(1)>', style: 'caption' } },
    { component: 'Button', props: { title: 'Again', action: { name: 'org.example.wordcount.count' } } },
  ] }, { onAction: name => doc.body.dataset.ran = name });
  doc.body.append(node);
  assert.equal(doc.querySelectorAll('script,img,iframe').length, 0);
  assert.equal(doc.querySelector('.kit-section-title').textContent, '<b>Count</b>');
  assert.equal(doc.querySelector('.kit-badge').dataset.tone, 'info');
  doc.querySelector('button').click();
  assert.equal(doc.body.dataset.ran, 'org.example.wordcount.count');
  let deep = { component: 'Text', props: { text: 'deep' } };
  for (let i = 0; i < 30; i++) deep = { component: 'Stack', children: [deep] };
  assert.ok(!C.renderKit(doc, deep).textContent.includes('deep'));
});

test('only the fixed capabilities, declared and granted, ever run', () => {
  assert.deepEqual(C.CAPABILITIES, ['readSelection', 'readMetadata', 'insertAtCursor', 'clip', 'readCaptions']);
  assert.deepEqual(C.allowed(['readSelection', 'fetchPdf', 'readDocument', 'insertAtCursor'], ['readSelection', 'fetchPdf']), ['readSelection']);
  assert.ok(C.matches('https://*/*', 'https://a.test/x'));
  assert.ok(!C.matches('https://docs.example.org/*', 'https://docs.example.org.evil.test/'));
});

test('a click runs the plugin in Key with only the granted page reads', async () => {
  const posts = [], scripts = [];
  const key = async (path, init) => { const body = JSON.parse(init.body); posts.push({ path, body }); return { ok: true, json: async () => body.phase === 'grant' ? { capabilities: ['readSelection', 'insertAtCursor'] } : { result: { words: 2 }, insert: '2 words' } }; };
  const api = { scripting: { executeScript: async ({ func, args }) => { scripts.push({ name: func.name, args }); return func.name === 'readPage' ? [{ result: { readSelection: { text: 'two words' }, readMetadata: { title: 'leaked' } } }] : [{ result: true }]; } } };
  const tab = { id: 4, url: 'https://docs.example.org/d/1' };
  const answer = await C.runContribution({ api, key, tab, pluginId: wordcount.id, kind: 'pageAction', id: 'count' });
  assert.deepEqual(posts.map(p => p.body.phase), ['grant', 'run']);
  assert.deepEqual(scripts[0], { name: 'readPage', args: [['readSelection']] });
  assert.deepEqual(posts[1].body.results, { readSelection: { text: 'two words' } }, 'an ungranted read never leaves the page');
  assert.deepEqual(scripts[1], { name: 'insertText', args: ['2 words'] });
  assert.equal(answer.result.words, 2);
  await assert.rejects(C.runContribution({ api, key, tab: { id: 1, url: 'chrome://settings' }, pluginId: 'x', kind: 'pageAction', id: 'y' }), /web pages only/);

  // Key granted nothing: nothing is read, nothing inserted.
  const none = []; const key2 = async (path, init) => { const body = JSON.parse(init.body); none.push(body); return { ok: true, json: async () => body.phase === 'grant' ? { capabilities: [], declined: true } : { result: {}, insert: 'x' } }; };
  const ran = []; await C.runContribution({ api: { scripting: { executeScript: async x => { ran.push(x); return []; } } }, key: key2, tab, pluginId: wordcount.id, kind: 'pageAction', id: 'count' });
  assert.equal(ran.length, 0);
  assert.deepEqual(none[1].results, {});
});

test('readCaptions hands plugins the add-on\'s caption readers, with the <track> list beside them', async () => {
  const run = async (captions, granted = ['readCaptions']) => {
    const posts = [];
    const key = async (path, init) => { const body = JSON.parse(init.body); posts.push(body); return { ok: true, json: async () => body.phase === 'grant' ? { capabilities: granted } : { result: {} } }; };
    const api = { scripting: { executeScript: async ({ func }) => func.name === 'readPage' ? [{ result: { readCaptions: { tracks: [{ kind: 'captions', label: 'English', language: 'en', src: 'https://v.example/en.vtt' }] } } }] : [] } };
    const asked = [];
    await C.runContribution({ api, key, tab: { id: 9, url: 'https://www.youtube.com/watch?v=abcdefghijk' }, pluginId: 'org.example.notes', kind: 'pageAction', id: 'take', captions: captions && (async tabId => { asked.push(tabId); return captions(tabId); }) });
    return { results: posts[1].results, asked };
  };
  const tracks = [{ kind: 'captions', label: 'English', language: 'en', src: 'https://v.example/en.vtt' }];
  // YouTube's track, as the reader brought it.
  const youtube = await run(async () => ({ provider: 'youtube', payload: { text: '{"events":[]}', format: 'youtube-json3', via: 'track', language: 'en', label: 'English', autoGenerated: true }, tracks: 3 }));
  assert.deepEqual(youtube.asked, [9]);
  assert.deepEqual(youtube.results.readCaptions, { provider: 'youtube', tracks, text: '{"events":[]}', format: 'youtube-json3', via: 'track', language: 'en', label: 'English', autoGenerated: true });
  // TED's transcript panel.
  const ted = await run(async () => ({ provider: 'ted', payload: { text: '{"paragraphs":[]}', format: 'ted', via: 'panel', language: 'en', label: 'English', autoGenerated: false } }));
  assert.equal(ted.results.readCaptions.format, 'ted');
  assert.equal(ted.results.readCaptions.via, 'panel');
  // No captions, a refusal, a reader that threw, an unknown format.
  assert.deepEqual((await run(async () => ({ provider: 'vimeo', none: true }))).results.readCaptions, { provider: 'vimeo', tracks, none: true });
  assert.deepEqual((await run(async () => ({ provider: 'youtube', error: 'YouTube did not hand over this video’s captions.' }))).results.readCaptions, { provider: 'youtube', tracks, error: 'YouTube did not hand over this video’s captions.' });
  assert.equal((await run(async () => { throw Error('The caption file answered 404'); })).results.readCaptions.error, 'The caption file answered 404');
  assert.equal((await run(async () => ({ provider: 'html5', payload: { text: 'x', format: 'exe' } }))).results.readCaptions.error, 'The captions were empty');
  // Without the readers (a host that has none): the page's <track> list, as before.
  assert.deepEqual((await run(undefined)).results.readCaptions, { tracks });
  // Not granted: the readers are never asked.
  const declined = await run(async () => ({ provider: 'youtube', none: true }), []);
  assert.deepEqual(declined.asked, []);
  assert.deepEqual(declined.results, {});
});

test('the panel shows plugin sections and actions, and the Save card their fields', async () => {
  const base = { paired: true, connected: true, view: 'save', phase: 'ready', settings: { theme: 'light' }, tab: { id: 1, title: 'A page', url: 'https://docs.example.org/d/1' }, workspace: { id: 'w', name: 'Research' }, targets: { workspaces: [{ id: 'w', name: 'Research' }], workspace: { id: 'w', name: 'Research' }, collections: [] } };
  const calls = [];
  const send = async m => {
    calls.push(m);
    if (m.keyUi === 'state') return base;
    if (m.keyUi === 'panelState') return { view: 'save', tab: base.tab };
    if (m.keyUi === 'targets') return base.targets;
    if (m.keyUi === 'preview') return { pageState: 'page', candidate: { title: 'A page', itemType: 'webpage' }, itemType: 'webpage' };
    if (m.keyUi === 'contributions') return { plugins: [wordcount] };
    if (m.keyUi === 'contribute' && m.kind === 'panelSection') return { tree: { component: 'Section', props: { title: 'Word count' }, children: [{ component: 'Badge', props: { text: '12 words', tone: 'info' } }] } };
    if (m.keyUi === 'contribute') return { result: { words: 2 } };
    if (m.keyUi === 'save') return { id: 's1', title: 'A page' };
    return {};
  };
  const dom = new JSDOM(html, { pretendToBeVisual: true }), listeners = {};
  const event = k => ({ addListener: fn => listeners[k] = fn, removeListener: () => delete listeners[k] });
  const api = { runtime: { sendMessage: send, openOptionsPage() {}, onMessage: event('m') }, tabs: { onActivated: event('t') } };
  const panel = K.mountPanel(dom.window.document, api);
  try {
    for (let i = 0; i < 20 && !dom.window.document.querySelector('.plugin-area .kit-badge'); i++) await tick();
    const doc = dom.window.document;
    assert.equal(doc.querySelector('.plugin-area-title').textContent, 'From plugins');
    assert.equal(doc.querySelector('.plugin-area .kit-badge').textContent, '12 words');
    const action = [...doc.querySelectorAll('.plugin-actions button')];
    assert.deepEqual(action.map(b => b.textContent), ['Count words'], 'pill actions stay on the pill');
    action[0].click(); await tick();
    assert.ok(calls.some(c => c.keyUi === 'contribute' && c.kind === 'pageAction' && c.id === 'count'));
    const field = doc.querySelector('.plugin-save-fields select');
    assert.ok(field, 'the Save card has the plugin field');
    field.value = 'short'; field.dispatchEvent(new dom.window.Event('change'));
    doc.querySelector('#view form').dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    for (let i = 0; i < 10 && !calls.some(c => c.kind === 'saveField'); i++) await tick();
    assert.deepEqual(calls.find(c => c.kind === 'saveField'), { keyUi: 'contribute', tabId: 1, pluginId: wordcount.id, kind: 'saveField', id: 'length', value: 'short', sourceId: 's1', workspaceId: 'w' });
  } finally { panel.dispose(); dom.window.close(); }
});
