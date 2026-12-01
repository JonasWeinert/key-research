// Help topic sheets (contributions/help.tsx). Static routing only; never bind a server or activate Key.
//   node node_modules/vite/bin/vite.js build --config apps/key/help-specimen.vite.config.ts --outDir /tmp/key-help-specimen --emptyOutDir
//   KEY_SPECIMEN_SHOTS=/tmp/key-help-shots node scripts/help-specimen.cjs
const assert = require('node:assert/strict');
const { launchBrowser, serveStatic, shot, blockAppActivation } = require('./specimen-harness.cjs');
async function main() {
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) for (const [name, topic] of [['review', 'org.key.review/systematic-reviews'], ['feeds', 'org.key.feeds/feeds'], ['api', 'org.key.api/local-api'], ['cli', 'org.key.cli/command-line']]) {
      const context = await browser.newContext({ viewport: { width: 1000, height: 820 }, deviceScaleFactor: 2, reducedMotion: 'reduce', colorScheme: theme, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(blockAppActivation);
        await serveStatic(page, '/tmp/key-help-specimen');
        await page.goto(`https://specimen.test/help-specimen.html?theme=${theme}&topic=${topic}`);
        await page.locator('.kx-help-topic').waitFor();
        await page.waitForTimeout(400);
        await page.evaluate(() => document.fonts.ready); await page.mouse.move(990, 810);
        assert.deepEqual(errors, []);
        await page.screenshot({ path: shot(`help-topic-${name}`, theme), animations: 'disabled' });
        console.log(`Help topic (${name}, ${theme}) captured`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { main };
