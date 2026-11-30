// Site icon specimen: normalises the specimen marks through key-favicons into a store copy,
// builds the renderer page, and captures the library table, list and inspector, light and dark.
// `--build-only` stops before launching a browser. Headless only.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const office = path.resolve(__dirname, '..'), repo = path.resolve(office, '../..'), electron = path.join(office, 'apps/key');
const out = process.env.KEY_ICON_SPECIMEN_DIR || '/tmp/key-icon-specimen';
function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'inherit'] });
  if (result.status !== 0) throw Error(`${command} ${args.join(' ')} failed`);
  return result.stdout;
}
function build() {
  run(process.execPath, [path.join(office, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'icon-specimen.vite.config.ts', '--outDir', out, '--emptyOutDir'], electron);
  const marks = path.join(electron, 'src/renderer/icon-specimen');
  const files = fs.readdirSync(marks).filter(f => f.endsWith('.svg')).map(f => path.join(marks, f));
  const lines = run('cargo', ['run', '--quiet', '--offline', '-p', 'key-favicons', '--example', 'normalise', '--', path.join(out, 'icons'), ...files], repo).trim().split('\n');
  const icons = Object.fromEntries(lines.map(line => JSON.parse(line)).map(i => [path.basename(i.file, '.svg'), { hash: i.hash, tone: i.tone }]));
  assert.equal(icons['site-dark'].tone, 'dark'); assert.equal(icons['site-light'].tone, 'light'); assert.equal(icons.journal.tone, 'plain');
  fs.writeFileSync(path.join(out, 'icons.json'), JSON.stringify(icons));
  return icons;
}
(async () => {
  const icons = build();
  if (process.argv.includes('--build-only')) return console.log(`Built ${out}; no browser launched.`);
  const { launchBrowser, serveStatic, shot } = require('./specimen-harness.cjs');
  const browser = await launchBrowser();
  try {
    for (const theme of ['light', 'dark']) {
      for (const [name, query, size] of [['icons-library-table', 'view=table', { width: 1100, height: 420 }], ['icons-library-list', 'view=list', { width: 640, height: 520 }], ['icons-inspector', 'view=inspector&source=s1', { width: 760, height: 900 }]]) {
        const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2, colorScheme: theme }), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        // The inspector opens with its details (journal, publisher) shown.
        await page.addInitScript(value => { window.ICONS = value; localStorage.setItem('key.page.details.open', '1'); }, icons);
        await serveStatic(page, out);
        await page.goto(`https://specimen.test/icon-specimen.html?theme=${theme}&${query}`);
        await page.waitForSelector('img.kx-site-icon');
        await page.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0));
        assert.deepEqual(errors, []);
        await page.screenshot({ path: shot(name, theme) });
        await page.close();
      }
    }
  } finally { await browser.close(); }
  console.log(`Captured icon specimens in ${process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-specimens'}`);
})().catch(error => { console.error(error); process.exitCode = 1; });
