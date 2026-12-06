import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { baselineShots } from './baseline-surfaces.mjs';

// Isolate the existing Playwright PNG codec. No browser is started or code vendored.
const require = createRequire(import.meta.url);
const { PNG } = require(resolve(dirname(require.resolve('playwright-core/package.json')), 'lib/utilsBundle.js'));
export const decode = bytes => PNG.sync.read(bytes);
export const encode = png => PNG.sync.write(png);
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Two captures of the same build differ by up to 11 per channel in a few antialiased or blurred
// pixels (raster noise, measured twice on 2026-11-30 by recapturing b8300ae2). A real change (a
// colour, a 1px shift) moves edges by far more, so 12 per channel is the noise floor and any
// pixel beyond it fails. Native controls (select widths) follow the OS: after an OS rendering
// change, recapture the baseline's own revision and compare that first.
export const NOISE = 12;
export function comparePixels(before, after, tolerance = NOISE) {
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > NOISE) throw Error(`Pixel tolerance must be 0 to ${NOISE}`);
  if (before.width !== after.width || before.height !== after.height) throw Error(`Dimensions changed: ${before.width}x${before.height} -> ${after.width}x${after.height}`);
  if (before.data.length !== before.width * before.height * 4 || after.data.length !== before.data.length) throw Error('Invalid decoded RGBA pixels');
  let changed = 0, maximumDelta = 0;
  let left = before.width, top = before.height, right = -1, bottom = -1;
  for (let i = 0; i < before.data.length; i += 4) {
    let delta = 0;
    for (let channel = 0; channel < 4; channel++) delta = Math.max(delta, Math.abs(before.data[i + channel] - after.data[i + channel]));
    maximumDelta = Math.max(maximumDelta, delta);
    if (delta > tolerance) {
      changed++;
      const pixel = i / 4, x = pixel % before.width, y = Math.floor(pixel / before.width);
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
  }
  return { changed, maximumDelta, total: before.width * before.height,
    bounds: changed ? { left, top, width: right - left + 1, height: bottom - top + 1 } : null };
}

export async function compareDirectories(baseline, current, shots = baselineShots(baseline)) {
  if (resolve(baseline) === resolve(current)) throw Error('Baseline and current directories must be different');
  const manifest = JSON.parse(await readFile(resolve(baseline, 'baseline.json'), 'utf8'));
  if (manifest.version !== 1 || !/^[a-f0-9]{40}$/.test(manifest.revision) || !Array.isArray(manifest.shots)) throw Error('Baseline provenance is missing or invalid');
  const expected = new Set(shots.map(s => `${s.surface}-${s.theme}.png`));
  if (manifest.shots.length !== expected.size || manifest.shots.some(s => !expected.has(s.file)) || new Set(manifest.shots.map(s => s.file)).size !== expected.size) throw Error('Baseline manifest does not contain the exact required surfaces');
  const results = [];
  for (const entry of manifest.shots) {
    const [before, after] = await Promise.all([readFile(resolve(baseline, entry.file)), readFile(resolve(current, entry.file))]);
    if (hash(before) !== entry.sha256) throw Error(`Baseline was modified: ${entry.file}`);
    const result = comparePixels(decode(before), decode(after));
    results.push({ file: entry.file, ...result });
  }
  return results;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // A baseline captured by specimen-baselines.mjs at another commit. The checked-in pixel goldens
  // are the review surfaces' only (tests/golden/specimens/review, golden-gate.mjs).
  if (!process.env.KEY_BASELINES) throw Error('Name the baseline folder in KEY_BASELINES (captured by specimen-baselines.mjs)');
  const results = await compareDirectories(process.env.KEY_BASELINES, process.env.KEY_SPECIMEN_SHOTS || '/tmp/key-current-shots');
  const changes = results.filter(result => result.changed);
  if (changes.length) { console.error(JSON.stringify(changes, null, 2)); process.exitCode = 1; }
  else console.log(`${results.length} light/dark images match (channel tolerance ${NOISE}, zero changed pixels allowed)`);
}
