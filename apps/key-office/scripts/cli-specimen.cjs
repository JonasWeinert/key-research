// Settings › Command Line specimens. Static routing only; never bind a server or activate Key.
//   node node_modules/vite/bin/vite.js build --config apps/key/cli-specimen.vite.config.ts --outDir /tmp/key-cli-specimen --emptyOutDir
//   KEY_SPECIMEN_SHOTS=/tmp/key-b3-shots node scripts/cli-specimen.cjs
const assert = require('node:assert/strict');
const { launchBrowser, serveStatic, shot, blockAppActivation } = require('./specimen-harness.cjs');
async function main() {
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) for (const state of ['install', 'installed', 'admin']) {
      const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: theme, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(blockAppActivation);
        await serveStatic(page, '/tmp/key-cli-specimen');
        await page.goto(`https://specimen.test/cli-specimen.html?theme=${theme}&state=${state}`);
        await page.getByRole('heading', { name: 'Get started', exact: true }).waitFor();
        await page.evaluate(() => document.fonts.ready); await page.mouse.move(1190, 890);
        assert.deepEqual(errors, []);
        await page.screenshot({ path: shot(`b3-cli-settings-${state}`, theme), animations: 'disabled' });
        console.log(`Command Line Settings (${state}, ${theme}) captured`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { main };
