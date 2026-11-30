const assert = require('node:assert/strict');
const { launchBrowser, serveStatic, shot } = require('./specimen-harness.cjs');
(async () => {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } }), errors = [];
    page.on('pageerror', error => errors.push(error.message)); await serveStatic(page, '/tmp/key-web-specimen');
    for (const theme of ['light', 'dark']) {
      await page.goto(`https://specimen.test/web-specimen.html?theme=${theme}`);
      const frame = page.frameLocator('iframe'); await frame.locator('mark.key-hl').waitFor();
      assert.match(await frame.locator('mark.key-hl').textContent(), /selected evidence/);
      await page.getByText('Use this observation in the evidence review.', { exact: true }).waitFor();
      await page.screenshot({ path: shot('web-reader', theme), fullPage: true });
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
