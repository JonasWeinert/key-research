import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url), { JSDOM } = require('jsdom');
test('the page-side workflow offers the remembered bibliography and copies fallback BibTeX before showing its toast', async () => {
  const dom = new JSDOM('<div class=cm-editor><div class=cm-content contenteditable=true>Before</div></div>', { url: 'https://www.overleaf.com/project/fixture', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, calls = [], listeners = [];
  try {
    Object.defineProperty(win.crypto, 'randomUUID', { value: () => 'fixture-nonce' });
    Object.defineProperty(win.navigator, 'clipboard', { value: { writeText: async text => calls.push(['clipboard', text]) } });
    win.KeyCitationLinks = require('../src/citation-links.ts');
    win.chrome = { runtime: { id: 'fixture', getURL: file => `chrome-extension://fixture/${file}`, onMessage: { addListener: fn => listeners.push(fn), removeListener() {} }, sendMessage: async message => {
      calls.push([message.action, message]);
      if (message.action === 'state') return { settings: { theme: 'light' }, bibliography: 'extra.bib' };
      if (message.operation === 'save') return { handle: 'h', prefix: 'Before', kind: 'cm6', overleaf: { files: ['references.bib', 'extra.bib'] } };
      if (message.operation === 'insert') return { ok: true, clipboardText: '@article{doe,title={Evidence}}', notice: 'The chosen bibliography is missing' };
      return true;
    } } };
    for (const file of ['model.js', 'editor.js', 'trigger.js', 'content.js']) win.eval(readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'));
    win.document.querySelector('.cm-content').focus(); listeners[0]({ keyCommand: 'insert' }, { id: 'fixture' });
    await new Promise(resolve => setImmediate(resolve));
    const frame = win.document.querySelector('iframe'), parameters = new URLSearchParams(new URL(frame.src).hash.slice(1));
    assert.equal(parameters.get('service'), 'overleaf'); assert.equal(parameters.get('bibliography'), 'extra.bib'); assert.deepEqual(JSON.parse(parameters.get('files')), ['references.bib', 'extra.bib']);
    win.dispatchEvent(new win.MessageEvent('message', { source: frame.contentWindow, origin: 'chrome-extension://fixture', data: { keyPicker: true, nonce: parameters.get('nonce'), citation: { keys: ['doe'] }, settings: { bibliography: 'extra.bib' } } }));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls.find(([name]) => name === 'clipboard'), ['clipboard', '@article{doe,title={Evidence}}']);
    assert.ok(win.document.querySelector('[data-key-browser="notice"]')); assert.equal(win.document.querySelector('iframe'), null);
  } finally { win.KeyBrowser?.disposeContent?.(); win.close(); }
});
