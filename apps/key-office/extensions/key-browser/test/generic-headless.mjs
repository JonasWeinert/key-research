import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { withExtension, mockLibrary, hideCarets } from './extension-harness.mjs';
import harness from '../../../scripts/specimen-harness.cjs';
const output = process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-specimens'; await mkdir(output, { recursive: true });
await withExtension(async (context, worker) => {
  await context.route('https://editors.test/**', route => {
    const response = harness.staticResponse('/tmp/key-extension-fixtures', route.request(), 'editors.test'); return response ? route.fulfill(response) : route.abort();
  });
  for (const theme of ['light', 'dark']) {
    await mockLibrary(worker, theme);
    for (const surface of ['textarea', 'contenteditable']) {
      const page = await context.newPage(); await page.goto(`https://editors.test/generic-editors.html?theme=${theme}`);
      const editor = page.getByRole('textbox', { name: surface === 'textarea' ? 'Draft' : 'Rich draft', exact: true });
      await editor.focus(); await page.locator('[data-key-browser="button"]').waitFor(); await editor.fill('Before @key/');
      const picker = page.frameLocator('iframe[data-key-browser="picker"]'); await picker.locator('[id^="source-"][role="option"]').first().waitFor(); await picker.getByRole('combobox', { name: 'Search your library' }).press('Enter');
      await hideCarets(page); await page.screenshot({ path: harness.shot(`picker-${surface}`, theme), fullPage: true });
      await picker.getByRole('button', { name: 'Insert citation', exact: true }).click(); await page.locator('iframe[data-key-browser="picker"]').waitFor({ state: 'detached' });
      if (surface === 'textarea') assert.equal(await editor.inputValue(), 'Before [(Doe, 2024)](https://cite.test/r/-?k=s&w=w&m=e30)');
      else assert.equal(await editor.locator('a').getAttribute('href'), 'https://cite.test/r/-?k=s&w=w&m=e30');
      await page.close();
    }
  }
});
