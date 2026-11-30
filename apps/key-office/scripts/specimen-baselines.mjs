// Explicit capture operation. The diff command never calls this or rewrites a baseline.
import { spawnSync, execFileSync } from 'node:child_process';
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineShots, databaseStates, databaseOriginal, mainSurfaces } from './baseline-surfaces.mjs';
import { decode, hash } from './specimen-diff.mjs';

const office = fileURLToPath(new URL('../', import.meta.url));
const electron = resolve(office, 'apps/key');
const output = resolve(process.env.KEY_BASELINES || '/tmp/key-baselines');
const buildOnly = process.argv.includes('--build-only');
function run(file, args, cwd = office) {
  const result = spawnSync(process.execPath, [file, ...args], { cwd, env: { ...process.env, KEY_SPECIMEN_SHOTS: output }, stdio: 'inherit' });
  if (result.status !== 0) throw Error(`Baseline command failed: ${file} (${result.error?.message ?? result.status})`);
}
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: office, encoding: 'utf8' }).trim();
if (!buildOnly) {
  throw Error(`Baseline capture is blocked until item 3 supplies real builders: ${mainSurfaces.join(', ')}`);
}
if (!buildOnly) {
  try { await access(resolve(output, 'baseline.json')); throw Error('Baseline already exists; choose a fresh KEY_BASELINES directory'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (execFileSync('git', ['diff', 'HEAD', '--', 'apps/key-office/apps/key/src/renderer', 'apps/key-office/packages'], { cwd: resolve(office, '../..'), encoding: 'utf8' }).trim()) throw Error('Commit renderer changes before baseline capture');
}
await mkdir(output, { recursive: true });
run(resolve(office, 'scripts/specimen-shots.mjs'), buildOnly ? ['--build-only'] : []);
run(resolve(office, 'node_modules/vite/bin/vite.js'), ['build', '--config', 'database-specimen.vite.config.ts', '--outDir', '/tmp/database-specimen-dist', '--emptyOutDir'], electron);
run('--check', [resolve(office, 'scripts/database-specimen.cjs')]);
if (buildOnly) {
  await writeFile(resolve(output, 'build-plan.json'), JSON.stringify({ version: 1, revision, status: 'existing specimens built; no baseline captured', missingBuilders: mainSurfaces, shots: baselineShots(output) }, null, 2) + '\n');
  console.log(`Existing specimens built. Main-view capture builders pending: ${mainSurfaces.join(', ')}. No baseline certified.`);
} else {
  run(resolve(office, 'scripts/database-specimen.cjs'), []);
  for (const state of databaseStates) for (const theme of ['light', 'dark']) await copyFile(databaseOriginal(state, theme), resolve(output, `database${state ? '-' + state : ''}-${theme}.png`));
  // Fail closed until item 3 provides real main-view builders/captures.
  const shots = [];
  for (const shot of baselineShots(output)) {
    const bytes = await readFile(shot.path), png = decode(bytes);
    shots.push({ file: `${shot.surface}-${shot.theme}.png`, width: png.width, height: png.height, sha256: hash(bytes) });
  }
  if (execFileSync('git', ['rev-parse', 'HEAD'], { cwd: office, encoding: 'utf8' }).trim() !== revision) throw Error('Source revision changed during capture');
  await writeFile(resolve(output, 'baseline.json'), JSON.stringify({ version: 1, revision, capturedAt: new Date().toISOString(), shots }, null, 2) + '\n');
  console.log(`Captured ${shots.length} baseline images at ${revision}; personal visual inspection remains required.`);
}
