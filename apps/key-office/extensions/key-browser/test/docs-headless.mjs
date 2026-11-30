import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { withExtension, mockLibrary, hideCarets } from './extension-harness.mjs';
import harness from '../../../scripts/specimen-harness.cjs';
const output = process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-specimens'; await mkdir(output, { recursive: true });
await withExtension(async (context, worker) => {
  await context.route('https://docs.google.com/**', route => {
    const request = route.request(), url = new URL(request.url()); url.pathname = '/' + url.pathname.split('/').pop();
    const response = harness.staticResponse('/tmp/key-extension-fixtures', { url: () => url.href, headers: () => request.headers() }, 'docs.google.com');
    return response ? route.fulfill(response) : route.abort();
  });
  for (const theme of ['light', 'dark']) {
    await mockLibrary(worker, theme); const page = await context.newPage(); await page.emulateMedia({ colorScheme: theme });
    await page.goto(`https://docs.google.com/document/d/fixture/google-docs.html?theme=${theme}`); await page.waitForFunction(() => !!globalThis.docsFixture);
    for (const mode of ['citation', 'bibliography']) {
      await page.locator('.kix-appview-editor').click(); await page.locator('[data-key-browser="button"]').click();
      const picker = page.frameLocator('iframe[data-key-browser="picker"]'); await picker.locator('[id^="source-"][role="option"]').first().waitFor();
      await picker.getByLabel('Google Docs insertion').selectOption(mode); await picker.getByRole('combobox', { name: 'Search your library' }).press('Enter');
      assert.match(await picker.locator('#docs-note').textContent(), /Docs API/);
      await hideCarets(page); await page.screenshot({ path: `${output}/docs-picker-${mode}-${theme}.png`, fullPage: true });
      await picker.getByRole('button', { name: mode === 'bibliography' ? 'Insert bibliography' : 'Insert citation', exact: true }).click();
      await page.locator('iframe[data-key-browser="picker"]').waitFor({ state: 'detached' });
      const pasted = await page.evaluate(() => docsFixture.pastes.at(-1)); assert.equal(pasted.focused, true);
      if (mode === 'citation') { assert.equal(pasted.text, '(Doe, 2024)'); assert.ok(pasted.html.includes('https://cite.test/r/')); }
      else assert.ok(pasted.text.includes('Doe (2024)'));
      assert.equal(await page.locator('.kix-reference-list').textContent(), 'Existing reference list');
      await hideCarets(page); await page.screenshot({ path: `${output}/docs-pasted-${mode}-${theme}.png`, fullPage: true });
    }
    await page.close();
  }
});
