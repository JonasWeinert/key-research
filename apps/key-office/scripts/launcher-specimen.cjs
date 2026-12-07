#!/usr/bin/env node
// The workspaces window's specimens (main/launcher.ts): the real Launcher over a mocked
// bridge (apps/key/src/renderer/launcher/launcher-specimen.tsx), at the window's own size, in
// light and dark: the list with an open, a selected and a missing workspace, and the first-run
// welcome. Builds the entry, then captures headless into the folder given as the first argument
// (or KEY_SPECIMEN_SHOTS). `--capture-only` skips the build.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const repo = path.resolve(__dirname, '../../..');
const office = path.join(repo, 'apps/key-office');
const electron = path.join(office, 'apps/key');
const { launchBrowser, serveStatic, blockAppActivation } = require(path.join(office, 'scripts/specimen-harness.cjs'));

const args = process.argv.slice(2);
const output = path.resolve(args.find((a) => !a.startsWith('--')) || process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-launcher-specimen');
const dist = path.join(os.tmpdir(), 'key-launcher-specimen-dist');
const states = { launcher: 'list', 'launcher-welcome': 'welcome' };

function build() {
  const vite = path.join(office, 'node_modules/vite/bin/vite.js');
  const result = spawnSync(process.execPath, [vite, 'build', '--config', 'launcher-specimen.vite.config.ts', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: electron, stdio: 'inherit' });
  if (result.status !== 0) throw Error(`Launcher specimen build failed (${result.error?.message ?? result.status})`);
}

async function capture() {
  fs.mkdirSync(output, { recursive: true });
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) for (const [surface, state] of Object.entries(states)) {
      const context = await browser.newContext({ viewport: { width: 940, height: 600 }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: theme, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = [];
        page.setDefaultTimeout(20000);
        page.on('pageerror', (error) => errors.push(error.message));
        await page.addInitScript(blockAppActivation);
        await page.clock.setFixedTime(new Date('2026-11-30T12:00:00Z'));
        await serveStatic(page, dist);
        await page.goto(`https://specimen.test/launcher-specimen.html?theme=${theme}&state=${state}`);
        if (state === 'list') {
          await page.locator('.kx-launcher-list .kx-launcher-row').nth(3).waitFor();
          if ((await page.locator('.kx-launcher-row[aria-selected="true"]').count()) !== 1) throw Error(`${surface}: one row must be selected`);
        } else await page.locator('.kx-launcher-welcome').waitFor();
        if (state === 'list') await page.getByText('Version 1.0.0').waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity));
        await page.mouse.move(935, 595);
        const unexpected = await page.evaluate(() => window.launcherSpecimen.unexpected);
        if (unexpected.length || errors.length) throw Error(`${surface}: unexpected calls ${JSON.stringify(unexpected)}, page errors ${JSON.stringify(errors)}`);
        await page.screenshot({ path: path.join(output, `${surface}-${theme}.png`), animations: 'disabled' });
        console.log(`${surface} (${theme}) captured`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}

if (require.main === module) {
  try { if (!args.includes('--capture-only')) build(); }
  catch (error) { console.error(error.message); process.exit(1); }
  capture().catch((error) => { console.error(error); process.exitCode = 1; });
}
module.exports = { states };
