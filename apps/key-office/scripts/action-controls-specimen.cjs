// Supplemental captures only; importing this module never starts a browser.
const assert = require('node:assert/strict');
const { launchBrowser, serveStatic, shot, blockAppActivation } = require('./specimen-harness.cjs');
const cases = {
  'workspace-general': ['[data-workspace]', 'Works added from a source'],
  'workspace-indexing': ['[data-workspace]', '2 PDFs use an older analysis'],
  'fill-gallery': ['.kx-fill', 'Start from a recipe'],
  'fill-review': ['.kx-fill', 'Memory, sleep and learning'],
  'shell-tabs': ['[data-group-strip]', 'Research questions'],
  'record-page': ['.key-record-editor', 'Revision 4'],
};
async function main() {
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) for (const [surface, [selector, text]] of Object.entries(cases)) {
      const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: theme, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(blockAppActivation);
        await page.clock.setFixedTime(new Date('2026-11-30T12:00:00Z'));
        await serveStatic(page, '/tmp/key-action-controls-specimen');
        await page.goto(`https://specimen.test/action-controls-specimen.html?surface=${surface}&theme=${theme}`);
        await page.locator(selector).waitFor();
        await page.waitForFunction(({ selector, text }) => document.querySelector(selector)?.textContent.includes(text), { selector, text });
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(1195, 895);
        assert.deepEqual(await page.evaluate(() => window.actionSpecimenHost.unexpected), []);
        assert.deepEqual(errors, []);
        await page.screenshot({ path: shot(`b1-${surface}`, theme), animations: 'disabled' });
        console.log(`${surface} (${theme}): production controls and mocked host passed`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
module.exports = { cases };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
