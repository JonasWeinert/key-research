// Settings › Plugins › Activity specimens. Static routing only; never bind a server or activate Key.
//   node node_modules/vite/bin/vite.js build --config apps/key/plugin-activity-specimen.vite.config.ts --outDir /tmp/key-plugin-activity-specimen --emptyOutDir
//   KEY_SPECIMEN_SHOTS=/tmp/key-k3-shots node scripts/plugin-activity-specimen.cjs
const assert = require('node:assert/strict');
const { launchBrowser, serveStatic, shot, blockAppActivation } = require('./specimen-harness.cjs');
async function main() {
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) for (const state of ['busy', 'idle', 'jobs']) {
      const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce', colorScheme: theme, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(blockAppActivation);
        await serveStatic(page, '/tmp/key-plugin-activity-specimen');
        await page.goto(`https://specimen.test/plugin-activity-specimen.html?theme=${theme}&state=${state}`);
        await page.getByRole('table', { name: 'Plugin activity' }).waitFor();
        // The busy state shows a selected plugin's details: the one over budget.
        if (state === 'busy') await page.getByRole('row', { name: /Citation Graph/ }).click();
        // A plugin with a scheduled job: its cadence, last run and next run.
        if (state === 'jobs') await page.getByRole('row', { name: /AI property fill/ }).click();
        await page.evaluate(() => document.fonts.ready); await page.mouse.move(1190, 890);
        assert.deepEqual(errors, []);
        await page.screenshot({ path: shot(`k3-plugin-activity-${state}`, theme), animations: 'disabled', fullPage: true });
        console.log(`Plugin activity (${state}, ${theme}) captured`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { main };
