import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const K = require('../src/panel.js');
for (const file of ['save-model.js', 'panel-protocol.js', 'item-types.js', 'panel-icons.js', 'panel-kit.js', 'capture-jobs.js', 'panel-capture.js', 'panel-save.js', 'panel-cite.js', 'panel-document.js']) require(`../src/${file}`);
const html = readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const base = { paired: true, connected: true, view: 'save', phase: 'ready', settings: { theme: 'light' }, tab: { id: 1, title: 'Highly accurate protein structure prediction with AlphaFold', url: 'https://www.nature.com/articles/example', favIconUrl: 'https://www.nature.com/favicon.ico' }, workspace: { id: 'w', name: 'Research' }, targets: { workspaces: [{ id: 'w', name: 'Research' }, { id: 'v', name: 'Teaching' }] } };
const tick = () => new Promise(setImmediate);
function fixture(send) {
  const dom = new JSDOM(html, { pretendToBeVisual: true }), calls = [], listeners = {};
  const event = key => ({ addListener: fn => listeners[key] = fn, removeListener: () => delete listeners[key] });
  const api = { runtime: { sendMessage: async m => { calls.push(m); return send ? send(m) : m.keyUi === 'state' ? base : m.keyUi === 'panelState' ? { view: 'cite', tab: base.tab } : new Promise(() => {}); }, openOptionsPage: () => calls.push('options'), onMessage: event('message') }, tabs: { onActivated: event('tab') } };
  const panel = K.mountPanel(dom.window.document, api);
  return { dom, doc: dom.window.document, calls, panel, listeners, close() { panel.dispose(); dom.window.close(); } };
}
test('every state gives one clear next step and renders untrusted text as text', async () => {
  const f = fixture(); await tick();
  try {
    const cases = [
      [{ ...base, phase: 'loading' }, null, 0],
      [{ ...base, paired: false }, 'Connect Key to this browser', 1],
      [{ ...base, connected: false }, 'Key not connected', 1],
      [{ ...base, connected: false, phase: 'error', error: '<img src=x onerror=alert(1)>' }, 'Couldn’t reach Key', 1],
      [{ ...base, phase: 'check', preview: { pageState: 'bot-check', candidate: { doi: '10.1016/x' } } }, 'Finish the check in this tab, then try again.', 1],
      [{ ...base, phase: 'check', preview: { pageState: 'paywall', candidate: {} } }, 'behind a paywall', 1],
      [{ ...base, tab: { id: 1, url: 'chrome://settings' } }, 'Open a web page', 0],
    ];
    for (const [state, text, primaries] of cases) {
      f.panel.render(state);
      const main = f.doc.querySelector('main');
      if (text) assert.ok(main.textContent.includes(text), text); else assert.ok(main.querySelector('.skeleton'));
      assert.equal(main.querySelectorAll('img').length, 0);
      assert.equal(main.getAttribute('aria-busy'), String(state.phase === 'loading'));
      assert.equal(main.querySelectorAll('.btn.primary').length, primaries, text);
    }
    f.panel.render({ ...base, phase: 'check', preview: { pageState: 'bot-check', candidate: { doi: '10.1016/x' } } });
    assert.match(f.doc.querySelector('main').textContent, /10\.1016\/x/);
    f.panel.render({ ...base, paired: false });
    assert.equal(f.doc.querySelectorAll('.steps li').length, 3); assert.equal(f.doc.querySelector('.actions a.primary').getAttribute('href'), 'key://');
  } finally { f.close(); }
});
test('a bot-check page whose address names a DOI saves the work by its DOI; the check is left alone', async () => {
  let answer = Error('Key found no work for the DOI 10.1016/x');
  const f = fixture(m => m.keyUi === 'saveDoi' ? (answer instanceof Error ? Promise.reject(answer) : answer) : new Promise(() => {}));
  try {
    const check = { ...base, phase: 'check', draft: { tags: ['to read'], collectionId: 'c' }, preview: { pageState: 'bot-check', candidate: { doi: '10.1016/x' } } };
    f.panel.render(check);
    const main = f.doc.querySelector('main'), save = [...main.querySelectorAll('.btn')].find(b => b.textContent === 'Save by DOI');
    assert.ok(save.classList.contains('primary')); assert.ok([...main.querySelectorAll('.btn')].some(b => b.textContent === 'Try again'));
    save.click(); await tick(); await tick();
    const sent = f.calls.find(m => m.keyUi === 'saveDoi');
    assert.deepEqual({ doi: sent.doi, url: sent.url, tabId: sent.tabId, workspaceId: sent.workspaceId, draft: sent.draft }, { doi: '10.1016/x', url: base.tab.url, tabId: 1, workspaceId: 'w', draft: { tags: ['to read'], collectionId: 'c' } });
    assert.match(f.doc.querySelector('main [role=alert]').textContent, /found no work/, 'a refusal is said on the check page');
    answer = { id: 's9', title: 'The work', workspace: { id: 'w' } };
    [...f.doc.querySelectorAll('main .btn')].find(b => b.textContent === 'Save by DOI').click(); await tick(); await tick();
    assert.match(f.doc.querySelector('main').textContent, /Saved to Research/); assert.match(f.doc.querySelector('main').textContent, /The work/);
    // Without a DOI in the address there is nothing to save by.
    f.panel.render({ ...base, phase: 'check', saved: undefined, preview: { pageState: 'bot-check', candidate: {} } });
    assert.equal([...f.doc.querySelectorAll('main .btn')].some(b => b.textContent === 'Save by DOI'), false);
  } finally { f.close(); }
});
test('status dot is green only when connected, amber while connecting or unpaired, grey offline', async () => {
  const f = fixture(() => new Promise(() => {}));
  try {
    assert.equal(f.doc.querySelector('#connection').dataset.state, 'connecting');
    f.panel.render({ ...base, paired: false }); assert.equal(f.doc.querySelector('#connection').dataset.state, 'attention');
    f.panel.render({ ...base, connected: false }); assert.equal(f.doc.querySelector('#connection').dataset.state, 'offline');
    f.panel.render({ ...base, view: 'document', documentState: { url: base.tab.url, error: 'Click in your document first' } }); assert.equal(f.doc.querySelector('#connection').dataset.state, 'connected');
    const css = readFileSync(new URL('../src/panel.css', import.meta.url), 'utf8');
    assert.match(css, /\[data-state="connected"\] \.dot \{ background: var\(--kx-green\)/);
    assert.match(css, /\[data-state="connecting"\] \.dot, \.connection\[data-state="attention"\] \.dot \{ background: var\(--kx-amber\)/);
  } finally { f.close(); }
});
test('page context shows the site with its favicon and the destination library as a picker chip', async () => {
  const f = fixture(() => new Promise(() => {}));
  try {
    f.panel.render({ ...base, view: 'document', documentState: { url: base.tab.url, error: 'Click in your document first' }, preview: { siteIcon: { dataUrl: 'data:image/png;base64,AAAA', tone: 'dark', hash: 'h', host: 'nature.com' } } });
    assert.ok(f.doc.querySelector('.site-icon').classList.contains('needs-tile'));
    assert.equal(f.doc.querySelector('.site-host').textContent, 'nature.com');
    assert.equal(f.doc.querySelector('.site-icon img').getAttribute('src'), 'data:image/png;base64,AAAA');
    const library = f.doc.querySelector('select[aria-label="Library"]'); assert.equal(library.value, 'w'); assert.equal(f.doc.querySelector('.destination .chip-value').textContent, 'Research');
    library.value = 'v'; library.dispatchEvent(new f.dom.window.Event('change'));
    assert.equal(f.panel.state.workspace.id, 'v');
    f.panel.render({ ...base, tab: { ...base.tab, favIconUrl: 'javascript:alert(1)' }, view: 'document', documentState: { url: base.tab.url, error: 'x' } });
    assert.equal(f.doc.querySelector('.site-icon img'), null);
    f.panel.render({ ...base, paired: false }); assert.equal(f.doc.querySelector('select[aria-label="Library"]'), null);
  } finally { f.close(); }
});
test('tabs are keyboard navigable, selected state and persisted view agree', async () => {
  const f = fixture(); await tick();
  try {
    const cite = f.doc.querySelector('#tab-cite'); cite.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    assert.equal(f.doc.activeElement.id, 'tab-document'); assert.equal(f.panel.state.view, 'document');
    assert.equal(f.doc.querySelector('[aria-selected="true"]').id, 'tab-document');
    assert.equal(f.doc.querySelector('main').getAttribute('aria-labelledby'), 'tab-document');
    assert.ok(f.calls.some(c => c.keyUi === 'panelView' && c.view === 'document'));
    f.doc.querySelector('#settings').click(); assert.ok(f.calls.includes('options')); assert.ok(f.doc.querySelector('#settings svg'));
  } finally { f.close(); }
});
test('an older refresh cannot overwrite the newly active tab', async () => {
  const pending = [];
  const f = fixture(m => m.keyUi === 'state' ? Promise.resolve(base) : m.keyUi === 'panelState' ? new Promise(resolve => pending.push(resolve)) : new Promise(() => {}));
  try {
    f.listeners.tab();
    pending[1]({ view: 'cite', tab: { ...base.tab, id: 2, title: 'New tab' } }); await tick();
    pending[0]({ view: 'save', tab: base.tab }); await tick();
    assert.equal(f.panel.state.tab.id, 2); assert.equal(f.panel.state.view, 'cite');
  } finally { f.close(); }
});
test('theme styling only uses Key tokens and has focus, reduced motion and stronger dark segments', () => {
  const css = readFileSync(new URL('../src/panel.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i);
  assert.match(css, /:focus-visible/); assert.match(css, /prefers-reduced-motion/); assert.match(css, /min-width: 320px/);
  assert.match(css, /:root\[data-theme="dark"\] \.tabs button\[aria-selected="true"\] \{ background: color-mix/);
  assert.doesNotMatch(html, /panel-header|class="brand"|Your library, where you work/); assert.match(html, /<footer class="panel-footer">[\s\S]*id="connection"[\s\S]*id="settings"/); assert.doesNotMatch(html, /⚙/);
});
test('Save reads the page as soon as it opens: skeleton first, then the editable card, then Saved', async () => {
  const requests = []; let release;
  const f = fixture(message => {
    requests.push(message);
    if (message.keyUi === 'state') return base;
    if (message.keyUi === 'panelState') return { view: 'save', tab: base.tab };
    if (message.keyUi === 'targets') return { workspace: { id: 'w', name: 'Research' }, workspaces: [{ id: 'w', name: 'Research' }], collections: [], preferences: { sites: {}, recent: [] } };
    if (message.keyUi === 'preview') return new Promise(resolve => { release = () => resolve({ candidate: { title: 'Rust extracted title', itemType: 'journalArticle', authors: ['Jane Doe'] }, pageState: 'page', matches: [], hints: [] }); });
    if (message.keyUi === 'save') return { id: 'saved', title: 'User title' };
    return { ok: true };
  });
  try {
    await tick(); await tick();
    assert.ok(f.doc.querySelector('main .skeleton')); assert.doesNotMatch(f.doc.body.textContent, /Read page information/);
    release(); await tick();
    const form = f.doc.querySelector('form'); assert.equal(form.elements.title.value, 'Rust extracted title');
    form.elements.title.value = 'User title'; form.elements.title.dispatchEvent(new f.dom.window.Event('input'));
    form.dispatchEvent(new f.dom.window.Event('submit', { cancelable: true })); await tick();
    assert.equal(requests.find(m => m.keyUi === 'save').draft.patch.title, 'User title'); assert.match(f.doc.querySelector('main').textContent, /Saved to Research/);
  } finally { f.close(); }
});
