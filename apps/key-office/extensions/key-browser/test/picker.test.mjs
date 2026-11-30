import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), { JSDOM } = require('jsdom');
async function fixture(parameters = {}) {
  const query = new URLSearchParams({ nonce: 'fixture', ...parameters });
  const dom = new JSDOM(readFileSync(new URL('../src/picker.html', import.meta.url), 'utf8'), { url: `https://extension.test/picker.html#${query}`, runScripts: 'outside-only' });
  const win = dom.window, sent = [], citation = { text: '(Doe, 2024)', href: 'https://cite.test/r/-?k=s&w=w&m=e30', ids: ['s'], workspace: { id: 'w' } };
  win.KeyCitationLinks = require('../src/citation-links.ts'); win.HTMLElement.prototype.scrollIntoView = () => {};
  win.chrome = { runtime: { sendMessage: async message => message.keyUi === 'state' ? { connected: true, canCite: true, workspace: { id: 'w' }, settings: { theme: 'light' } } : message.keyUi === 'search' ? { workspace: { id: 'w', name: 'Research' }, items: [{ id: 's', title: 'Evidence' }] } : citation } };
  win.postMessage = message => sent.push(message);
  win.eval(readFileSync(new URL('../src/model.js', import.meta.url), 'utf8')); await win.eval(readFileSync(new URL('../src/picker.js', import.meta.url), 'utf8'));
  return { dom, win, sent, citation, async insert() { win.document.querySelector('[role=option]').click(); win.document.querySelector('#insert').click(); await new Promise(resolve => setImmediate(resolve)); } };
}
test('the actual picker submits a D1-validated citation through its Insert button', async () => {
  const f = await fixture(); try { await f.insert(); assert.equal(f.sent.length, 1); assert.equal(f.sent[0].nonce, 'fixture'); assert.equal(f.sent[0].citation.href, f.citation.href); assert.equal(f.win.document.querySelector('#status').textContent, ''); } finally { f.win.close(); }
});
test('Docs picker offers a bibliography paste and explicitly excludes refresh without the API', async () => {
  const f = await fixture({ service: 'google-docs' });
  try {
    const select = f.win.document.querySelector('#docs-mode'); assert.equal(f.win.document.querySelector('#docs-choice').hidden, false); assert.match(f.win.document.querySelector('#docs-note').textContent, /Refreshing.*Docs API.*not available/);
    select.value = 'bibliography'; select.dispatchEvent(new f.win.Event('change', { bubbles: true })); assert.equal(f.win.document.querySelector('#insert').textContent, 'Insert bibliography');
    await f.insert(); assert.equal(f.sent[0].settings.docsMode, 'bibliography');
  } finally { f.win.close(); }
});
test('Overleaf picker restores the chosen project bibliography and uses LaTeX insertion', async () => {
  const f = await fixture({ service: 'overleaf', files: JSON.stringify(['references.bib', 'extra.bib']), bibliography: 'extra.bib' });
  try { assert.equal(f.win.document.querySelector('#bibliography').value, 'extra.bib'); await f.insert(); assert.equal(f.sent[0].settings.bibliography, 'extra.bib'); assert.equal(f.sent[0].settings.plainFormat, 'latex'); } finally { f.win.close(); }
});
