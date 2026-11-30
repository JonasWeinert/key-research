// Static specimen only: headless Chromium over /tmp/key-agent-specimen. Never starts Electron or a server.
const { launchBrowser, serveStatic, shot } = require('../../../scripts/specimen-harness.cjs');
const assert = require('node:assert/strict');
const cases = [
  ['agent-window-approval', 'window', 'approval', 1440, 900],
  ['agent-window-long', 'window', 'long', 1440, 900],
  ['agent-window-setup', 'window', 'setup', 1200, 820],
  ['agent-window-narrow', 'window', 'running', 960, 720],
  ['agent-panel-approval', 'panel', 'approval', 900, 820],
  ['agent-panel-setup', 'panel', 'setup', 900, 820],
  ['agent-panel-error', 'panel', 'error', 900, 640],
];
(async () => {
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) {
      for (const [name, view, state, width, height] of cases) {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: theme });
        const errors = []; page.on('pageerror', (e) => errors.push(e.message));
        await serveStatic(page, '/tmp/key-agent-specimen');
        await page.goto(`https://specimen.test/agent-specimen.html?view=${view}&state=${state}&theme=${theme}`);
        if (state === 'setup') await page.getByRole('list', { name: 'Agents' }).waitFor();
        else await page.getByRole('log', { name: 'Conversation' }).waitFor();
        if (state === 'approval') {
          await page.getByRole('group', { name: 'Change this file?' }).waitFor();
          assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Allow once');
        }
        if (name === 'agent-window-long') await page.getByRole('tab', { name: 'Terminal' }).click();
        await page.waitForTimeout(100);
        await page.screenshot({ path: shot(name, theme) });
        assert.deepEqual(errors, []);
        await page.close();
      }
    }
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exit(1); });
