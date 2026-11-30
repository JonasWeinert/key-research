import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), { JSDOM } = require('jsdom');
test('the actual picker submits a D1-validated citation through its Insert button', async () => {
  const dom = new JSDOM(readFileSync(new URL('../src/picker.html', import.meta.url), 'utf8'), { url: 'https://extension.test/picker.html#nonce=fixture', runScripts: 'outside-only' });
  const win = dom.window, sent = [];
  const citation = { text: '(Doe, 2024)', href: 'https://cite.test/r/-?k=s&w=w&m=e30', ids: ['s'], workspace: { id: 'w' } };
  try {
    win.KeyCitationLinks = require('../src/citation-links.ts'); win.HTMLElement.prototype.scrollIntoView = () => {};
    win.chrome = { runtime: { sendMessage: async message => message.keyUi === 'state' ? { connected: true, canCite: true, workspace: { id: 'w' }, settings: { theme: 'light' } } : message.keyUi === 'search' ? { workspace: { id: 'w', name: 'Research' }, items: [{ id: 's', title: 'Evidence' }] } : citation } };
    win.postMessage = message => sent.push(message);
    win.eval(readFileSync(new URL('../src/model.js', import.meta.url), 'utf8'));
    await win.eval(readFileSync(new URL('../src/picker.js', import.meta.url), 'utf8'));
    win.document.querySelector('[role=option]').click(); win.document.querySelector('#insert').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sent.length, 1); assert.equal(sent[0].nonce, 'fixture'); assert.equal(sent[0].citation.href, citation.href); assert.equal(win.document.querySelector('#status').textContent, '');
  } finally { win.close(); }
});
