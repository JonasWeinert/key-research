// New-headless extension harness. Importing this module never starts Chrome.
import { chromium } from 'playwright-core';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export async function withExtension(run) {
  const profile = await mkdtemp(join(tmpdir(), 'key-extension-specimen-'));
  let context;
  try {
    const extension = fileURLToPath(new URL('../dist/chrome', import.meta.url));
    context = await chromium.launchPersistentContext(profile, { ...(process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE ? { executablePath: process.env.KEY_EXTENSION_CHROMIUM_EXECUTABLE } : { channel: 'chromium' }), headless: true, ignoreDefaultArgs: ['--disable-extensions'], viewport: { width: 1200, height: 900 }, args: ['--headless=new', '--disable-background-networking', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
    // A blinking caret in the picker's frame makes captures differ; hide it in every frame.
    await context.addInitScript(() => addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: '*{caret-color:transparent!important}' }))));
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
    await run(context, worker, new URL(worker.url()).hostname);
  } finally { await context?.close(); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
export async function mockLibrary(worker, theme, existing = '', patched = '') {
  await worker.evaluate(async ({ theme, existing, patched }) => {
    globalThis.fetch = async (input, init = {}) => {
      const path = new URL(String(input)).pathname;
      if (path === '/info') return Response.json({ canClip: true, canCite: true, workspace: { id: 'w', name: 'Research' } });
      if (path === '/search') return Response.json({ workspace: { id: 'w', name: 'Research' }, items: [{ id: 's', title: 'A scholarly article', creators: [{ family: 'Doe' }], year: 2024 }] });
      if (path === '/cite') return Response.json({ text: '(Doe, 2024)', href: 'https://cite.test/r/-?k=s&w=w&m=e30', ids: ['s'], keys: ['doe2024'], bibtex: '@article{doe2024,title={New evidence}}', workspace: { id: 'w', name: 'Research' }, bibliography: { entries: [{ id: 's', text: 'Doe (2024). A scholarly article.' }] } });
      if (path === '/bibtex') { const request = JSON.parse(init.body); if (request.existing !== existing) throw Error('Unexpected fixture bibliography'); return Response.json({ text: patched }); }
      if (path === '/next') return new Response(null, { status: 204 });
      throw Error('Unexpected fixture request ' + path);
    };
    await chrome.storage.local.set({ token: 'fixture-token', settings: { theme, plainFormat: 'markdown', citeCommand: 'cite', floatingButton: true } });
  }, { theme, existing, patched });
}
