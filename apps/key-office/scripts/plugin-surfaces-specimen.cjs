// Sandboxed plugin surfaces in the shell (the Reading Log example) and Key's confirmation sheet.
// Static routing only; never bind a server or activate Key.
//   node node_modules/vite/bin/vite.js build --config apps/key/plugin-surfaces-specimen.vite.config.ts --outDir /tmp/key-plugin-surfaces-specimen --emptyOutDir
//   KEY_SPECIMEN_SHOTS=/tmp/key-surfaces-shots node scripts/plugin-surfaces-specimen.cjs
const assert = require('node:assert/strict');
const { launchBrowser, serveStatic, shot, blockAppActivation } = require('./specimen-harness.cjs');
async function main() {
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) for (const sheet of [false, true]) {
      const context = await browser.newContext({ viewport: { width: 1400, height: 860 }, deviceScaleFactor: 2, reducedMotion: 'reduce', colorScheme: theme, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(blockAppActivation);
        await serveStatic(page, '/tmp/key-plugin-surfaces-specimen');
        await page.goto(`https://specimen.test/plugin-surfaces-specimen.html?theme=${theme}${sheet ? '&sheet=1' : ''}`);
        await page.locator('[data-ready]').waitFor();
        // Every placement drew the plugin's tree: the sidebar's goal, the inspector's row, the drawer's sessions.
        await page.getByText('45 of 60 min').waitFor();
        await page.getByText('Attention and effort in reading long texts').first().waitFor();
        await page.getByRole('button', { name: 'Delete reading log…' }).waitFor();
        if (sheet) await page.getByRole('dialog').getByRole('button', { name: 'Don’t Allow' }).waitFor();
        await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(150); await page.mouse.move(1390, 850);
        assert.deepEqual(errors, []);
        await page.screenshot({ path: shot(sheet ? 'plugin-confirm-sheet' : 'plugin-surfaces', theme), animations: 'disabled' });
        console.log(`Plugin surfaces (${sheet ? 'sheet' : 'panels'}, ${theme}) captured`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { main };
