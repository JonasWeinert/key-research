// Build first; capture only on explicit execution without --build-only. Never starts a server.
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { expectedShots } from './specimen-surfaces.mjs';
const office = fileURLToPath(new URL('../', import.meta.url)), repo = resolve(office, '../..'), electron = resolve(office, 'apps/key');
const output = process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-specimens';
const env = { ...process.env, KEY_SPECIMEN_SHOTS: output, KEY_CITE_OUT_DIR: '/tmp/key-cite-specimen' };
// The extension's in-page specimens (extension-insert.test.mjs) need a full Chromium that loads
// extensions (new headless); without one they skip and their shots are missing. Use Playwright's
// cached Chrome for Testing when none is named.
if (!env.KEY_EXTENSION_CHROMIUM_EXECUTABLE) {
  const cache = resolve(homedir(), 'Library/Caches/ms-playwright');
  const found = existsSync(cache) && readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    .map((d) => resolve(cache, d, `chrome-mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`)).find((p) => existsSync(p));
  if (found) env.KEY_EXTENSION_CHROMIUM_EXECUTABLE = found;
}
function run(file, args = [], cwd = office) {
  const result = spawnSync(process.execPath, [file, ...args], { cwd, env, stdio: 'inherit' });
  if (result.status !== 0) throw Error(`Specimen command failed: ${file} ${args.join(' ')} (${result.error?.message ?? result.status})`);
}
const builds = [
  ['media-specimen.vite.config.ts', '/tmp/media-specimen-dist'], ['files-specimen.vite.config.ts', '/tmp/key-a2-files-specimen'],
  ['keyboard-specimen.vite.config.ts', '/tmp/keyboard-specimen-dist'], ['citation-specimen.vite.config.ts', '/tmp/a3-citation-offer-dist'], ['web-specimen.vite.config.ts', '/tmp/key-web-specimen'],
  ['action-specimen.vite.config.ts', '/tmp/key-action-specimen'], ['theme-specimen.vite.config.ts', '/tmp/key-theme-specimen'],
];
const runners = [
  resolve(repo, 'plugins/org.key.media/specimen/media-specimen.cjs'), resolve(repo, 'plugins/org.key.files/specimen/files-specimen.cjs'), resolve(office, 'scripts/keyboard-specimen.cjs'),
  resolve(office, 'scripts/citation-specimen.cjs'), resolve(office, 'scripts/web-specimen.cjs'), resolve(repo, 'sites/cite/specimen.mjs'),
  resolve(office, 'extensions/key-browser/test/specimen.mjs'), resolve(office, 'extensions/key-browser/test/extension-insert.test.mjs'),
  resolve(office, 'scripts/action-specimen.cjs'), resolve(office, 'scripts/theme-specimen.cjs'),
];
await mkdir(output, { recursive: true });
for (const [config, directory] of builds) run(resolve(office, 'node_modules/vite/bin/vite.js'), ['build', '--config', config, '--outDir', directory, '--emptyOutDir'], electron);
run(resolve(repo, 'sites/cite/build.mjs')); run(resolve(office, 'extensions/key-browser/build.mjs')); run(resolve(office, 'extensions/key-browser/test/editors/build-pages.mjs'));
for (const runner of runners) run('--check', [runner]);
for (const html of ['/tmp/media-specimen-dist/media-specimen.html', '/tmp/key-a2-files-specimen/files-specimen.html', '/tmp/keyboard-specimen-dist/keyboard-specimen.html', '/tmp/a3-citation-offer-dist/citation-specimen.html', '/tmp/key-web-specimen/web-specimen.html', '/tmp/key-cite-specimen/index.html', '/tmp/key-cite-specimen/about.html', '/tmp/key-action-specimen/action-specimen.html', '/tmp/key-theme-specimen/theme-specimen.html']) await access(html);
const manifest = { status: 'built; capture and visual review pending', builtAt: new Date().toISOString(), shots: expectedShots(output) };
await writeFile(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
if (process.argv.includes('--build-only')) console.log(`Built all specimens and checked ${runners.length} capture runners. ${manifest.shots.length} planned PNGs in ${output}/manifest.json; no browser launched.`);
else {
  for (const shot of manifest.shots) await rm(shot.path, { force: true });
  for (const runner of runners) run(runner);
  for (const shot of manifest.shots) {
    const png = await readFile(shot.path);
    if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || !png.readUInt32BE(16) || !png.readUInt32BE(20)) throw Error(`Invalid screenshot: ${shot.path}`);
    shot.width = png.readUInt32BE(16); shot.height = png.readUInt32BE(20);
  }
  manifest.status = 'captured; visual review pending'; manifest.capturedAt = new Date().toISOString();
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Captured ${manifest.shots.length} light/dark PNGs in ${output}. Inspect every image; capture is not visual approval.`);
}
