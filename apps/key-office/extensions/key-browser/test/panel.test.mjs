import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const K = createRequire(import.meta.url)('../src/panel.js');
Object.assign(K, createRequire(import.meta.url)('../src/panel-icons.js'));
const html = readFileSync(new URL('../src/panel.html', import.meta.url), 'utf8');
const base = { paired: true, connected: true, view: 'save', phase: 'ready', settings: { theme: 'light' }, tab: { id: 1, title: 'Highly accurate protein structure prediction with AlphaFold', url: 'https://www.nature.com/articles/example' }, workspace: { id: 'w', name: 'Research' } };
function fixture(send) {
  const dom = new JSDOM(html), calls = [], listeners = {};
  const event = key => ({ addListener: fn => listeners[key] = fn, removeListener: () => delete listeners[key] });
  const api = { runtime: { sendMessage: async m => { calls.push(m); return send ? send(m) : m.keyUi === 'state' ? base : { view: 'save', tab: base.tab }; }, openOptionsPage: () => calls.push('options'), onMessage: event('message') }, tabs: { onActivated: event('tab') } };
  const panel = K.mountPanel(dom.window.document, api);
  return { dom, doc: dom.window.document, calls, panel, listeners, close() { panel.dispose(); dom.window.close(); } };
}
test('panel states give a next step and render untrusted text as text', async () => {
  const f = fixture(); await new Promise(setImmediate);
  try {
    const cases = [
      [{ ...base, phase: 'loading' }, 'Loading page information'],
      [{ ...base, paired: false }, 'Connect your library'],
      [{ ...base, connected: false }, 'Key is not running'],
      [{ ...base, connected: false, phase: 'error', error: '<img src=x onerror=alert(1)>' }, 'Couldn’t connect'],
      [{ ...base, phase: 'check' }, 'Finish the check in this tab, then retry.'],
      [{ ...base, tab: { url: 'chrome://settings' } }, 'Choose a web page'],
      [{ ...base, view: 'document' }, 'Citations in this document'],
      [{ ...base, view: 'cite' }, 'Cite from your library'],
      [base, 'Save this page'],
    ];
    for (const [state, text] of cases) { f.panel.render(state); assert.ok(f.doc.querySelector('main').textContent.includes(text) || f.doc.querySelector('[aria-label="Loading page information"]')); assert.equal(f.doc.querySelectorAll('img').length, 0); assert.equal(f.doc.querySelector('main').getAttribute('aria-busy'), String(state.phase === 'loading')); }
    f.panel.render({ ...base, paired: false }); f.doc.querySelector('.actions button').click(); assert.match(f.doc.querySelector('.pair-help').textContent, /Library access/);
    assert.equal(f.doc.querySelector('.actions a').href, 'key://');
  } finally { f.close(); }
});
test('tabs are keyboard navigable, selected state and persisted view agree', async () => {
  const f = fixture(); await new Promise(setImmediate);
  try {
    const save = f.doc.querySelector('#tab-save'); save.dispatchEvent(new f.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    assert.equal(f.doc.activeElement.id, 'tab-document'); assert.equal(f.panel.state.view, 'document');
    assert.equal(f.doc.querySelector('[aria-selected="true"]').id, 'tab-document');
    assert.equal(f.doc.querySelector('main').getAttribute('aria-labelledby'), 'tab-document');
    assert.ok(f.calls.some(c => c.keyUi === 'panelView' && c.view === 'document'));
    f.doc.querySelector('#settings').click(); assert.ok(f.calls.includes('options'));
  } finally { f.close(); }
});
test('an older refresh cannot overwrite the newly active tab', async () => {
  const pending = [];
  const f = fixture(m => m.keyUi === 'state' ? Promise.resolve(base) : new Promise(resolve => pending.push(resolve)));
  try {
    f.listeners.tab();
    pending[1]({ view: 'cite', tab: { ...base.tab, id: 2, title: 'New tab' } }); await new Promise(setImmediate);
    pending[0]({ view: 'save', tab: base.tab }); await new Promise(setImmediate);
    assert.equal(f.panel.state.tab.id, 2); assert.equal(f.panel.state.view, 'cite');
  } finally { f.close(); }
});
test('theme styling only uses Key tokens and has explicit focus and reduced motion rules', () => {
  const css = readFileSync(new URL('../src/panel.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/i);
  assert.match(css, /:focus-visible/); assert.match(css, /prefers-reduced-motion/); assert.match(css, /min-width: 320px/);
});

test('the actual panel controller loads Rust preview and destinations and submits its Save form', async () => {
  Object.assign(K, createRequire(import.meta.url)('../src/save-model.js'), createRequire(import.meta.url)('../src/panel-save.js'));
  const requests=[];
  const f=fixture(message=>{
    requests.push(message);
    if(message.keyUi==='state')return base;
    if(message.keyUi==='panelState')return {view:'save',tab:base.tab};
    if(message.keyUi==='targets')return {workspace:{id:'w',name:'Research'},workspaces:[{id:'w',name:'Research'}],collections:[],preferences:{sites:{},recent:[]}};
    if(message.keyUi==='preview')return {candidate:{title:'Rust extracted title',itemType:'journalArticle',authors:['Jane Doe']},pageState:'page',matches:[],hints:[]};
    if(message.keyUi==='save')return {id:'saved',title:'User title'};
    return {ok:true};
  });
  try {
    await new Promise(setImmediate);
    const form=f.doc.querySelector('form');assert.ok(form);assert.equal(form.elements.title.value,'Rust extracted title');
    form.elements.title.value='User title';form.elements.title.dispatchEvent(new f.dom.window.Event('input'));
    form.dispatchEvent(new f.dom.window.Event('submit',{cancelable:true}));await new Promise(setImmediate);
    assert.equal(requests.find(m=>m.keyUi==='save').draft.patch.title,'User title');assert.match(f.doc.querySelector('main').textContent,/Saved to Key/);
  }finally{f.close();}
});

test('reviewed shell has one primary action, line icons, honest status colors and no footer', async()=>{
 const f=fixture();await new Promise(setImmediate);
 try {
  f.panel.render({...base,paired:false});assert.equal(f.doc.querySelectorAll('.actions .primary').length,1);assert.equal(f.doc.querySelector('#connection').dataset.state,'connecting');assert.ok(f.doc.querySelector('#settings svg'));assert.ok(f.doc.querySelector('.state-icon svg'));assert.equal(f.doc.querySelector('footer'),null);
  f.panel.render({...base,connected:false});assert.equal(f.doc.querySelector('#connection').dataset.state,'offline');assert.equal(f.doc.querySelectorAll('.actions .primary').length,1);
  f.panel.render(base);assert.equal(f.doc.querySelector('#connection').dataset.state,'connected');assert.equal(f.doc.querySelector('[aria-label="Destination library"]').value,'w');assert.doesNotMatch(f.doc.body.textContent,/Read page information/);
 }finally{f.close();}
});
