import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { worker } from './worker.mjs';
const K = createRequire(import.meta.url)('../src/panel-routing.js');
function fixture({ firefox = false, refuse = false } = {}) {
  const listeners = {}, calls = [], data = {}, tabs = new Map([[1, { id: 1, url: 'https://editor.test/doc', active: true }], [2, { id: 2, url: 'https://publisher.test/article' }]]);
  const event = key => ({ addListener: fn => { listeners[key] = fn; } });
  const api = { runtime: { sendMessage: async m => calls.push(['changed', m.keyPanelChanged]) }, storage: { session: { get: async key => { calls.push(['get', key]); return { [key]: data[key] }; }, set: async v => Object.assign(data, v), remove: async key => { delete data[key]; } } }, tabs: { onUpdated: event('updated'), onRemoved: event('removed'), onActivated: event('activated'), query: async () => [...tabs.values()], get: async id => tabs.get(id) }, action: { onClicked: event('action') } };
  const open = args => { calls.push(['open', args]); return refuse ? Promise.reject(Error('gesture required')) : Promise.resolve(); };
  if (firefox) api.sidebarAction = { open }; else api.sidePanel = { open, setOptions: async args => calls.push(['options', args]) };
  const panel = K.installPanel(api);
  return { panel, api, data, calls, listeners, tabs };
}
test('every gesture opens synchronously before storage and never clips immediately', async () => {
  const f = fixture(); await new Promise(setImmediate); f.calls.length = 0;
  const promise = f.panel.open(f.tabs.get(1), 'cite');
  assert.deepEqual(f.calls[0], ['open', { tabId: 1 }]);
  assert.equal((await promise).ok, true);
  assert.equal((await f.panel.state(1)).view, 'cite');
  f.calls.length = 0; f.listeners.action(f.tabs.get(2)); assert.equal(f.calls[0][0], 'open');
});
test('tab contexts are isolated, hash navigation persists, reload invalidates editor handles', async () => {
  const f = fixture(); await new Promise(setImmediate);
  await f.panel.open(f.tabs.get(1), 'cite'); await f.panel.open(f.tabs.get(2), 'save', { kind: 'image', url: 'https://cdn.test/image', token: 'no' });
  assert.equal((await f.panel.state(1)).view, 'cite'); assert.equal((await f.panel.state(2)).intent.token, undefined);
  f.data['panel:1'].editor = { handle: 'stale' };
  f.listeners.updated(1, { url: 'https://editor.test/doc#heading' }, { ...f.tabs.get(1), url: 'https://editor.test/doc#heading' });
  assert.equal((await f.panel.state(1)).editor.handle, 'stale');
  f.listeners.updated(1, { status: 'loading' }, f.tabs.get(1));
  assert.equal((await f.panel.state(1)).editor, undefined);
  f.listeners.updated(2, { url: 'https://publisher.test/new' }, { ...f.tabs.get(2), url: 'https://publisher.test/new' });
  assert.equal((await f.panel.state(2)).intent, undefined);
  f.listeners.removed(1); await f.panel.state(1); assert.equal(f.data['panel:1'], undefined);
});
test('Firefox invokes sidebarAction and denied gestures provide an explicit next step', async () => {
  const ff = fixture({ firefox: true }); assert.equal((await ff.panel.open(ff.tabs.get(1), 'cite')).ok, true);
  const denied = fixture({ refuse: true }); const result = await denied.panel.open(denied.tabs.get(1), 'cite');
  assert.equal(result.ok, false); assert.equal(result.needsGesture, true); assert.match(result.error, /toolbar button/);
  const size = denied.calls.length; assert.equal((await denied.panel.open({ id: 3, url: 'chrome://settings' })).ok, false); assert.equal(denied.calls.length, size);
});
test('built manifest entry points use the panel with no action popup', () => {
  for (const browser of ['chrome', 'firefox']) {
    const m = JSON.parse(readFileSync(new URL(`../manifest.${browser}.json`, import.meta.url)));
    assert.equal((m.action ?? m.browser_action).default_popup, undefined);
    assert.equal(browser === 'chrome' ? m.side_panel.default_path : m.sidebar_action.default_panel, 'panel.html');
    if (browser === 'chrome') assert.ok(m.permissions.includes('sidePanel'));
  }
});
test('worker accepts panel intents only from its own content scripts and trusted UI', async () => {
  const calls = [];
  const w = worker({ setup(api) { api.sidePanel = { open: args => { calls.push(args); return Promise.resolve(); }, setOptions: async () => {} }; } });
  const message = w.events.get('message');
  assert.equal(message({ keyContent: true, action: 'panel' }, { id: 'evil', url: 'https://hostile.test/', tab: { id: 4 } }, () => assert.fail()), undefined);
  const response = new Promise(resolve => message({ keyContent: true, action: 'panel', view: 'cite' }, { id: 'key-test', url: 'https://editor.test/', tab: { id: 4, url: 'https://editor.test/' }, frameId: 7 }, resolve));
  assert.equal(calls[0].tabId, 4); assert.equal((await response).panel.frameId, 7);
  assert.equal(w.local.token, undefined);
});
test('registered command and context entry points open before any await', async () => {
  const { installCommands } = createRequire(import.meta.url)('../src/commands.js');
  const f = fixture(); const listeners = {}; await new Promise(setImmediate); f.calls.length = 0;
  f.api.commands = { onCommand: { addListener: fn => listeners.command = fn } };
  f.api.runtime.onInstalled = { addListener() {} };
  f.api.contextMenus = { onClicked: { addListener: fn => listeners.context = fn } };
  installCommands(f.api, () => assert.fail('must preview before saving'), f.panel);
  listeners.command('browser.insertCitation', f.tabs.get(1)); assert.equal(f.calls[0][0], 'open');
  f.calls.length = 0; listeners.context({ menuItemId: 'browser.clip', mediaType: 'image', srcUrl: 'https://cdn.test/image' }, f.tabs.get(2)); assert.equal(f.calls[0][0], 'open');
  await f.panel.state(2); assert.equal(f.data['panel:2'].intent.kind, 'image');
});

test('drafts are tab-local, retain same-page state and refuse a stale navigation', async () => {
  Object.assign(K, createRequire(import.meta.url)('../src/save-model.js'));
  const f=fixture();await new Promise(setImmediate);await f.panel.open(f.tabs.get(1),'save');
  await f.panel.draft(f.tabs.get(1),f.tabs.get(1).url,{patch:{title:'Edited'},tags:['AI'],note:'Private note',savePdf:true});
  assert.equal((await f.panel.state(1)).draft.patch.title,'Edited');assert.equal((await f.panel.state(2)).draft,undefined);
  await assert.rejects(f.panel.draft({...f.tabs.get(1),url:'https://editor.test/new'},f.tabs.get(1).url,{}),/page changed/);
  f.listeners.updated(1,{status:'loading'},f.tabs.get(1));assert.equal((await f.panel.state(1)).draft,undefined);
});
