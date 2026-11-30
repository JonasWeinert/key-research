import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { withExtension, mockLibrary, hideCarets } from './extension-harness.mjs';
import harness from '../../../scripts/specimen-harness.cjs';
const output = process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-specimens'; await mkdir(output, { recursive: true });
const html = await readFile(new URL('fixtures/overleaf.html', import.meta.url), 'utf8'), documents = JSON.parse(/id="fixture-documents">([^<]*)<\/script>/.exec(html)[1]);
await withExtension(async (context, worker) => {
  await context.route('https://www.overleaf.com/**', route => {
    const request = route.request(), url = new URL(request.url()); url.pathname = '/' + url.pathname.split('/').pop();
    const response = harness.staticResponse('/tmp/key-extension-fixtures', { url: () => url.href, headers: () => request.headers() }, 'www.overleaf.com');
    return response ? route.fulfill(response) : route.abort();
  });
  for (const theme of ['light', 'dark']) {
    const patched = documents['references.bib'].replace('@article{doe2024,title={Outdated}}', '@article{doe2024,title={New evidence}}');
    await mockLibrary(worker, theme, documents['references.bib'], patched);
    const page = await context.newPage(); await page.emulateMedia({ colorScheme: theme });
    await page.goto(`https://www.overleaf.com/project/fixture/overleaf.html?theme=${theme}`);
    await page.locator('.cm-content').waitFor(); await page.evaluate(() => overleafFixture.view.focus()); await page.locator('[data-key-browser="button"]').waitFor(); await page.keyboard.type('@key/');
    const picker = page.frameLocator('iframe[data-key-browser="picker"]'); await picker.locator('[id^="source-"][role="option"]').first().waitFor();
    await picker.getByLabel('Project bibliography').selectOption('references.bib'); await picker.getByRole('combobox', { name: 'Search your library' }).press('Enter');
    await hideCarets(page); await page.screenshot({ path: `${output}/overleaf-picker-${theme}.png`, fullPage: true });
    await picker.getByRole('button', { name: 'Insert citation', exact: true }).click(); await page.locator('iframe[data-key-browser="picker"]').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => overleafFixture.current()), 'main.tex');
    assert.ok((await page.evaluate(() => overleafFixture.view.state.doc.toString())).includes('\\cite{doe2024}'));
    await hideCarets(page); await page.screenshot({ path: `${output}/overleaf-restored-${theme}.png`, fullPage: true });
    await page.locator('[data-file-name="references.bib"] button').click(); assert.equal(await page.evaluate(() => overleafFixture.view.state.doc.toString()), patched);
    await page.close();
  }
});
