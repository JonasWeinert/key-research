// Static panel shell. Runtime end-to-end checks load the actual extension separately.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import harness from '../../../scripts/specimen-harness.cjs';
const out = '/tmp/key-a10-panel';
const states = ['loading','unpaired','offline','error','check','restricted','save-empty','cite-empty','document-empty'];
const records = [];
await mkdir(out, { recursive: true });
for (const width of [360,480]) for (const theme of ['light','dark']) for (const state of states) records.push({ width, theme, state, path: `${out}/${state}-${width}-${theme}.png` });
await writeFile(`${out}/manifest.json`, JSON.stringify({ status: 'planned', records }, null, 2));
if (!process.argv.includes('--build-only')) {
  const browser = await harness.launchBrowser();
  try {
    for (const record of records) {
      const context = await browser.newContext({ colorScheme: record.theme, viewport: { width: record.width, height: 720 } });
      const page = await context.newPage(); await harness.serveStatic(page, fileURLToPath(new URL('../dist/chrome', import.meta.url)));
      await page.goto('https://specimen.test/panel.html');
      await page.evaluate(({ state, theme }) => {
        const event = { addListener() {}, removeListener() {} };
        const panel = KeyBrowser.mountPanel(document, { runtime: { onMessage: event, sendMessage: () => new Promise(() => {}), openOptionsPage() {} }, tabs: { onActivated: event } });
        const value = { view: state.startsWith('document') ? 'document' : state.startsWith('cite') ? 'cite' : 'save', phase: 'ready', paired: true, connected: true, workspace: { name: 'Research' }, tab: { id: 1, title: 'Highly accurate protein structure prediction with AlphaFold', url: 'https://www.nature.com/articles/s41586-021-03819-2' }, settings: { theme } };
        if (state === 'loading' || state === 'error' || state === 'check') value.phase = state;
        if (state === 'error') value.error = 'Key didn’t answer. Check that it is running, then retry.';
        if (state === 'unpaired') value.paired = false;
        if (state === 'offline') value.connected = false;
        if (state === 'restricted') value.tab.url = 'chrome://settings';
        panel.render(value);
      }, record);
      await page.addStyleTag({ content: '* { caret-color: transparent !important; }' });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), JSON.stringify(record));
      await page.screenshot({ path: record.path, fullPage: true, animations: 'disabled' }); await context.close();
    }
    await writeFile(`${out}/manifest.json`, JSON.stringify({ status: 'captured', records }, null, 2));
  } finally { await browser.close(); }
}
console.log(`${out}/manifest.json`);
