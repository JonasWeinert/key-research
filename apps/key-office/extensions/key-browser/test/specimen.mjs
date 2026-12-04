// Static popup/options specimens with a mocked API; page-side surfaces use the loaded extension.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import harness from '../../../scripts/specimen-harness.cjs';
const browser = await harness.launchBrowser();
try {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ colorScheme: theme, viewport: { width: 348, height: 480 } });
    await context.addInitScript(({ theme }) => {
      globalThis.chrome = { runtime: { id: 'fixture', getURL: file => `https://key-extension.test/${file}`, openOptionsPage: () => { globalThis.optionsOpened = true; }, sendMessage: async message => {
        if (message.keyUi === 'state') return { paired: true, connected: true, canCite: true, canClip: true, workspace: { id: 'w', name: 'Research' }, settings: { theme, plainFormat: 'markdown', citeCommand: 'cite', floatingButton: true }, recent: [{ id: 's', title: 'Understanding collective behaviour' }, { id: 's2', title: 'A guide to open research' }] };
        if (message.keyUi === 'targets') return { workspace: { id: 'w', name: 'Research' }, workspaces: [{ id: 'w', name: 'Research' }], collections: [{ id: 'c1', name: 'Protein structure', parentId: null }] };
        return { ok: true };
      } }, tabs: { query: async () => [{ id: 1, title: 'A scholarly article', url: 'https://publisher.test/article' }] } };
    }, { theme });
    await context.route('**/*', route => {
      const url = new URL(route.request().url()); if (url.hostname !== 'key-extension.test') return route.abort();
      return route.fulfill({ contentType: { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(url.pathname)], body: readFileSync(new URL(`../dist/chrome/${path.basename(url.pathname)}`, import.meta.url)) });
    });
    const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://key-extension.test/popup.html'); await page.getByText('Connected to Key', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Save page', exact: true }).isEnabled(), true);
    await page.screenshot({ path: harness.shot('extension-popup', theme), fullPage: true });
    await page.setViewportSize({ width: 800, height: 720 }); await page.goto('https://key-extension.test/options.html');
    // The settings page shows the connection as a label ("Connected") with its detail beside it.
    await page.locator('#connection-label').getByText('Connected', { exact: true }).waitFor();
    await page.getByRole('radiogroup', { name: 'Plain text format' }).getByRole('radio', { name: 'LaTeX', exact: true }).click();
    await page.locator('#notice').getByText('Saved', { exact: true }).waitFor();
    await page.screenshot({ path: harness.shot('extension-options', theme), fullPage: true }); assert.deepEqual(errors, []); await context.close();
  }
} finally { await browser.close(); }
