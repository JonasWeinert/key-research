import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baselineSurfaces, baselineShots, databaseStates } from './baseline-surfaces.mjs';
import { comparePixels, compareDirectories, encode, hash } from './specimen-diff.mjs';
const png = (value = 100, width = 2) => ({ width, height: 1, data: Buffer.alloc(width * 4, value) });

test('PNG comparison accepts identical pixels/channel noise and detects a single material pixel', () => {
  assert.equal(comparePixels(png(), png()).changed, 0);
  assert.equal(comparePixels(png(), png()).bounds, null);
  assert.equal(comparePixels(png(), png(112)).changed, 0);
  const changed = png(); changed.data[0] = 113;
  assert.equal(comparePixels(png(), changed).changed, 1);
  assert.deepEqual(comparePixels(png(), changed).bounds, { left: 0, top: 0, width: 1, height: 1 });
  assert.throws(() => comparePixels(png(), png(100, 3)), /Dimensions/);
  assert.throws(() => comparePixels(png(), png(), 13), /tolerance/);
});
test('material bounds include every changed corner without ignoring smaller changes', () => {
  const before = { width: 4, height: 3, data: Buffer.alloc(48, 100) };
  const after = { ...before, data: Buffer.from(before.data) };
  after.data[(1 * 4 + 3) * 4] = 113;
  after.data[(2 * 4 + 1) * 4 + 3] = 255;
  after.data[0] = 112; // noise does not enlarge the material bounds
  assert.deepEqual(comparePixels(before, after), { changed: 2, maximumDelta: 155, total: 12,
    bounds: { left: 1, top: 1, width: 3, height: 2 } });
});
test('capture contract includes all database states/main views and both themes without duplicates', () => {
  assert.equal(databaseStates.length, 10);
  assert.equal(new Set(baselineSurfaces).size, baselineSurfaces.length);
  for (const name of ['library-list', 'source-inspector', 'pdf-toolbar', 'notes-editor', 'canvas', 'app-settings', 'app-sheet', 'app-menu', 'database-calendar-tray']) assert.ok(baselineSurfaces.includes(name), name);
  for (const surface of baselineSurfaces) assert.deepEqual(baselineShots('/tmp/b').filter(s => s.surface === surface).map(s => s.theme), ['light', 'dark']);
});
test('directory diff verifies provenance and immutable hashes; fails on missing or extra surfaces', async () => {
  const root = await mkdtemp(join(tmpdir(), 'key-b1-diff-')), base = join(root, 'baseline'), current = join(root, 'current');
  try {
    await Promise.all([mkdir(base), mkdir(current)]);
    const bytes = encode(png()), file = 'fixture-light.png';
    const manifest = { version: 1, revision: 'a'.repeat(40), shots: [{ file, sha256: hash(bytes) }] };
    const shots = [{ surface: 'fixture', theme: 'light' }];
    await writeFile(join(base, 'baseline.json'), JSON.stringify(manifest));
    await writeFile(join(base, file), bytes);
    await assert.rejects(compareDirectories(base, current, shots), /ENOENT/);
    await writeFile(join(current, file), bytes);
    assert.equal((await compareDirectories(base, current, shots))[0].changed, 0);
    await assert.rejects(compareDirectories(base, current, [...shots, { surface: 'missing', theme: 'dark' }]), /required surfaces/);
    await writeFile(join(base, file), encode(png(103)));
    await assert.rejects(compareDirectories(base, current, shots), /modified/);
    await assert.rejects(compareDirectories(base, base, shots), /different/);
    manifest.revision = '';
    await writeFile(join(base, 'baseline.json'), JSON.stringify(manifest));
    await assert.rejects(compareDirectories(base, current, shots), /provenance/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
