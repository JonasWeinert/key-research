// Explicit headless capture; import is inert. All requests are fulfilled from disk.
const assert = require('node:assert/strict');
const { launchBrowser, serveStatic, shot, blockAppActivation } = require('./specimen-harness.cjs');
const cases = { ...require('../apps/key/src/renderer/action-specimen-cases.json'), ...require('../apps/key/src/renderer/shell-specimen-cases.json') };
async function main() {
  const browser = await launchBrowser();
  try {
    // KEY_SPECIMEN_SURFACES (comma-separated) captures only those surfaces, for an area's pixel check.
    const only = (process.env.KEY_SPECIMEN_SURFACES ?? process.env.KEY_SPECIMEN_CASES)?.split(',').map(s => s.trim()).filter(Boolean);
    for (const theme of ['light', 'dark']) for (const [surface, fixture] of Object.entries(cases).filter(([surface]) => !only?.length || only.includes(surface))) {
      // A context per image prevents selection, preferences, caches or editor state leaking.
      const context = await browser.newContext({ viewport: { width: fixture.width ?? 1200, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: theme, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = [];
        page.setDefaultTimeout(20000);
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(blockAppActivation);
        await page.clock.setFixedTime(new Date('2026-11-30T12:00:00Z'));
        await serveStatic(page, '/tmp/key-action-specimen');
        await page.goto(`https://specimen.test/action-specimen.html?surface=${surface}&theme=${theme}`);
        if (surface === 'app-menu') {
          await page.locator('.kx-library').getByText('Memory, sleep and learning', { exact: true }).waitFor();
          await page.getByRole('button', { name: 'Source actions', exact: true }).click();
        }
        if (surface === 'pdf-toolbar') {
          await page.waitForFunction(() => window.__PDFJS_READY__ || window.__PDFJS_ERROR__);
          assert.equal(await page.evaluate(() => window.__PDFJS_ERROR__), undefined);
          await page.getByLabel('Page 1 of 1', { exact: true }).waitFor();
        }
        const view = page.locator(fixture.selector);
        // The canvas world is a zero-size transformed layer; its nodes are what show.
        await view.waitFor({ state: surface === 'canvas' ? 'attached' : 'visible' });
        if (surface === 'canvas') await page.locator('.kx-canvas-node').first().waitFor();
        // Check real loaded content as well as the enclosing element: its text, and the names of
        // its controls for icon-only views (the activity bar's buttons are named, not labelled).
        await page.waitForFunction(({ selector, text }) => {
          const view = document.querySelector(selector);
          if (!view) return false;
          const names = [...view.querySelectorAll('[aria-label]')].map(control => control.getAttribute('aria-label'));
          return [view.textContent, ...names].join(' ').replace(/\s+/g, ' ').includes(text);
        }, fixture);
        if (surface === 'source-inspector') {
          await page.locator('.kx-inspector-facts').getByText('Journal of Learning', { exact: true }).waitFor();
          await page.getByLabel('Title', { exact: true }).waitFor();
          assert.equal(await page.getByLabel('Journal', { exact: true }).inputValue(), 'Journal of Learning');
        }
        if (surface === 'canvas') assert.equal(await page.locator('.kx-canvas-node').count(), 3);
        // Shell states: a sheet opened by its event, a row hovered or selected (shell-specimen-cases.json).
        for (const step of fixture.steps ?? []) {
          if (step.dispatch) await page.evaluate(([name, detail]) => window.dispatchEvent(new CustomEvent(name, { detail })), step.dispatch);
          if (step.click) await page.locator(step.within ?? 'body').getByText(step.click, { exact: true }).first().click();
          if (step.press) await page.locator(step.within ?? 'body').getByRole('button', { name: step.press, exact: true }).first().click();
          if (step.hover) await page.locator(step.within ?? 'body').getByText(step.hover, { exact: true }).first().hover();
          if (step.type) await page.locator(step.type[0]).first().fill(step.type[1]);
          if (step.key) await page.keyboard.press(step.key);
          if (step.wait) await page.locator(step.wait).first().waitFor();
          if (step.settle) await page.waitForTimeout(step.settle);
          if (step.waitText) await page.getByText(step.waitText, { exact: true }).first().waitFor();
        }
        await page.evaluate(() => document.fonts.ready);
        await page.waitForFunction(() => !document.getAnimations().some(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity));
        if (!fixture.steps?.some((step) => step.hover)) await page.mouse.move(1195, 895);
        assert.deepEqual(await page.evaluate(() => window.actionSpecimenHost.unexpected), [], `${surface}: unexpected host calls`);
        assert.deepEqual(errors, [], `${surface}: page errors`);
        await page.screenshot({ path: shot(surface, theme), animations: 'disabled' });
        console.log(`${surface} (${theme}): real view content and mocked-host checks passed`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
module.exports = { cases };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
