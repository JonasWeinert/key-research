// Explicit capture operation. The diff command never calls this or rewrites a baseline.
import { spawnSync, execFileSync } from 'node:child_process';
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baselineShots, databaseStates, databaseOriginal } from './baseline-surfaces.mjs';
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
const sourceStatus = () => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: office, encoding: 'utf8' }).trim();
if (!buildOnly) {
  try { await access(resolve(output, 'baseline.json')); throw Error('Baseline already exists; choose a fresh KEY_BASELINES directory'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (sourceStatus()) throw Error('Commit working-tree changes before baseline capture (including untracked fixture/config/script inputs)');
}
await mkdir(output, { recursive: true });
run(resolve(office, 'scripts/specimen-shots.mjs'), buildOnly ? ['--build-only'] : []);
run(resolve(office, 'node_modules/vite/bin/vite.js'), ['build', '--config', 'database-specimen.vite.config.ts', '--outDir', '/tmp/database-specimen-dist', '--emptyOutDir'], electron);
run('--check', [resolve(office, 'scripts/database-specimen.cjs')]);
if (buildOnly) {
  await writeFile(resolve(output, 'build-plan.json'), JSON.stringify({ version: 1, revision, status: 'all specimens built; capture and reviewer inspection pending', missingBuilders: [], shots: baselineShots(output) }, null, 2) + '\n');
  console.log('All specimen builders passed. No baseline captured or certified; reviewer capture and inspection remain required.');
} else {
  run(resolve(office, 'scripts/database-specimen.cjs'), []);
  for (const state of databaseStates) for (const theme of ['light', 'dark']) await copyFile(databaseOriginal(state, theme), resolve(output, `database${state ? '-' + state : ''}-${theme}.png`));
  const shots = [];
  for (const shot of baselineShots(output)) {
    const bytes = await readFile(shot.path), png = decode(bytes);
    shots.push({ file: `${shot.surface}-${shot.theme}.png`, width: png.width, height: png.height, sha256: hash(bytes) });
  }
  if (execFileSync('git', ['rev-parse', 'HEAD'], { cwd: office, encoding: 'utf8' }).trim() !== revision) throw Error('Source revision changed during capture');
  if (sourceStatus()) throw Error('Working tree changed during capture; no baseline certified');
  await writeFile(resolve(output, 'baseline.json'), JSON.stringify({ version: 1, revision, capturedAt: new Date().toISOString(), shots }, null, 2) + '\n');
  console.log(`Captured ${shots.length} baseline images at ${revision}; personal visual inspection remains required.`);
}
