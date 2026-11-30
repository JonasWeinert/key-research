// Settings page specimens: light and dark at 1280 and 800px, the top and scrolled to the
// floating-button section. The real page runs against a mocked worker.
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import harness from '../../../scripts/specimen-harness.cjs';
const out = process.env.KEY_PANEL_SPECIMENS || '/tmp/key-a10-panel';
await mkdir(out, { recursive: true });
const browser = await harness.launchBrowser();
try {
  for (const width of [1280, 800]) for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ colorScheme: theme, viewport: { width, height: 900 }, deviceScaleFactor: 2 });
    const page = await context.newPage(); await harness.serveStatic(page, fileURLToPath(new URL('../dist/chrome', import.meta.url)));
    await page.addInitScript(() => {
      const settings = { theme: 'system', plainFormat: 'latex', citeCommand: 'citep', fullText: true, transcript: true, saveTo: 'library', defaultTarget: { workspaceId: 'w', collectionId: 'c4' }, pill: { enabled: true, categories: { academic: true, preprint: true, book: true, video: true, news: false, editors: true }, allow: ['nature.com', '*.ac.uk'], block: ['example.org/journals'] }, docsClientId: '' };
      const answers = { state: { paired: true, connected: true, workspace: { id: 'w', name: 'Research' }, settings, recent: [{ id: 's', title: 'A', savedAt: 1 }, { id: 't', title: 'B', savedAt: 2 }] }, settings: { ok: true }, targets: { workspace: { id: 'w', name: 'Research' }, workspaces: [{ id: 'w', name: 'Research' }, { id: 't', name: 'Teaching' }], collections: [{ id: 'c1', name: 'Protein structure', parentId: null }, { id: 'c4', name: 'Thesis chapter 2', parentId: null }] } };
      globalThis.chrome = { runtime: { sendMessage: async m => answers[m.keyUi] ?? { ok: true } }, identity: { getRedirectURL: () => 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/' } };
    });
    await page.goto('https://specimen.test/options.html');
    await page.waitForTimeout(400);
    await page.addStyleTag({ content: '*{caret-color:transparent!important;transition:none!important}' });
    await page.screenshot({ path: `${out}/options-${width}-${theme}.png` });
    await page.evaluate(() => document.querySelector('#h-pill').scrollIntoView());
    await page.waitForTimeout(100);
    await page.screenshot({ path: `${out}/options-scrolled-${width}-${theme}.png` });
    await page.screenshot({ path: `${out}/options-full-${width}-${theme}.png`, fullPage: true });
    await context.close();
  }
} finally { await browser.close(); }
console.log(out);
