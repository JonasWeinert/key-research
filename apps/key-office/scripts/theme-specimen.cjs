// K10 theme specimens: the shell's main surfaces and Settings › Appearance under Key's own
// theme, Paper and High contrast, light and dark. Checks on the way: document content (note
// highlight, a user's text colour, a PDF page) is identical under every theme, the theme's
// package font loads, and nothing is fetched from anywhere but the page's own files.
//   node node_modules/vite/bin/vite.js build --config apps/key/theme-specimen.vite.config.ts --outDir /tmp/key-theme-specimen --emptyOutDir
//   KEY_SPECIMEN_SHOTS=/tmp/key-k10-shots node scripts/theme-specimen.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { launchBrowser, serveStatic, shot, blockAppActivation } = require('./specimen-harness.cjs');
const dist = process.env.KEY_THEME_SPECIMEN_DIST || '/tmp/key-theme-specimen';

async function main() {
  const fonts = path.resolve(__dirname, '../../../plugins/first-party/org.key.theme-paper/fonts');
  fs.mkdirSync(path.join(dist, 'theme-fonts'), { recursive: true });
  for (const f of fs.readdirSync(fonts)) if (f.endsWith('.ttf')) fs.copyFileSync(path.join(fonts, f), path.join(dist, 'theme-fonts', f));
  const browser = await launchBrowser();
  const content = {};
  try {
    const runs = [];
    for (const theme of ['key', 'paper', 'high-contrast']) for (const scheme of ['light', 'dark']) for (const view of ['shell', 'settings']) runs.push({ theme, scheme, view, density: 'regular' });
    for (const density of ['compact', 'comfortable']) for (const scheme of ['light', 'dark']) runs.push({ theme: 'paper', scheme, view: 'shell', density });
    for (const { theme, scheme, view, density } of runs) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2, reducedMotion: 'reduce', colorScheme: scheme, locale: 'en-GB', timezoneId: 'UTC', serviceWorkers: 'block' });
      try {
        const page = await context.newPage(), errors = [], foreign = [];
        page.on('pageerror', (error) => errors.push(error.message));
        page.on('request', (request) => { if (new URL(request.url()).hostname !== 'specimen.test' && !request.url().startsWith('data:')) foreign.push(request.url()); });
        await page.addInitScript(blockAppActivation);
        await serveStatic(page, dist);
        await page.goto(`https://specimen.test/theme-specimen.html?theme=${theme}&scheme=${scheme}&view=${view}&density=${density}`);
        if (view === 'settings') await page.getByRole('radiogroup', { name: 'Theme' }).waitFor();
        else await page.locator('.kx-note-page').waitFor();
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(150);
        if (view === 'shell' && density === 'regular') {
          if (theme === 'paper') assert.ok(await page.evaluate(() => document.fonts.check('17px "Source Serif 4"')), 'Paper loads its package font');
          content[`${theme}-${scheme}`] = await page.evaluate(() => {
            const canvas = document.querySelector('canvas[data-document-content]');
            const g = canvas.getContext('2d');
            const [mark, span] = document.querySelectorAll('mark[data-document-content], span[data-document-content]');
            return { highlight: getComputedStyle(mark).backgroundColor, userColour: getComputedStyle(span).color, pdf: [...g.getImageData(4, 4, 1, 1).data, ...g.getImageData(20, 90, 1, 1).data, ...g.getImageData(20, 48, 1, 1).data] };
          });
        }
        await page.mouse.move(1270, 750);
        assert.deepEqual(errors, []);
        assert.deepEqual(foreign, [], 'nothing is fetched from the network');
        await page.screenshot({ path: shot(`k10-theme-${theme}-${view}${density === 'regular' ? '' : `-${density}`}`, scheme), animations: 'disabled' });
        console.log(`Theme ${theme} ${view} ${density} (${scheme}) captured`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
  // Document content keeps its own colours under every theme and appearance.
  const [first, ...rest] = Object.entries(content);
  for (const [name, value] of rest) assert.deepEqual(value, first[1], `document content under ${name} matches ${first[0]}`);
  console.log(`Document content identical under ${Object.keys(content).length} theme and appearance pairs`);
}
if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });
module.exports = { main };
