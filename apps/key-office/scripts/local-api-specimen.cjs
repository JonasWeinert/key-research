// Static routing only; never bind a server or activate Key.
const assert = require('node:assert/strict');
const { launchBrowser, serveStatic, shot, blockAppActivation } = require('./specimen-harness.cjs');
async function main() {
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) for (const state of ['off', 'clients', 'activity', 'scopes', 'token']) {
      const context = await browser.newContext({ viewport: { width: 1200, height: 1000 }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: theme, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(blockAppActivation);
        await serveStatic(page, '/tmp/key-local-api-specimen');
        await page.goto(`https://specimen.test/local-api-specimen.html?theme=${theme}&state=${state}`);
        await (state === 'off' ? page.getByText('No clients have access', { exact: true }) : page.getByRole('button', { name: 'Revoke Research assistant', exact: true })).waitFor();
        if (state === 'activity') {
          await page.getByRole('button', { name: 'Recent activity of Research assistant', exact: true }).click();
          await page.getByRole('region', { name: 'Recent activity', exact: true }).getByText('library.source.search').waitFor();
        }
        if (state === 'scopes' || state === 'token') {
          await page.getByRole('button', { name: 'Add Client…', exact: true }).click();
          await page.getByRole('textbox', { name: 'Client name', exact: true }).fill('Citation checker');
          await page.getByRole('checkbox', { name: 'Read-only access', exact: true }).uncheck();
          await page.getByRole('checkbox', { name: 'Allow workspace Writing', exact: true }).check();
          await page.getByRole('textbox', { name: 'Allowed actions', exact: true }).fill('library.*\noffice.citation.*');
          await page.getByRole('checkbox', { name: 'Allow Open files in other apps', exact: true }).check();
          await page.getByRole('heading', { name: 'Permissions', exact: true }).scrollIntoViewIfNeeded();
        }
        if (state === 'token') {
          await page.getByRole('button', { name: 'Create token', exact: true }).click();
          await page.getByRole('textbox', { name: 'New API token', exact: true }).waitFor();
          await page.getByRole('textbox', { name: 'New API token', exact: true }).scrollIntoViewIfNeeded();
        }
        await page.evaluate(() => document.fonts.ready); await page.mouse.move(1190, 990);
        assert.deepEqual(errors, []);
        await page.screenshot({ path: shot(`b2-local-api-${state}`, theme), animations: 'disabled' });
        console.log(`Local API Settings (${state}, ${theme}) captured`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { main };
