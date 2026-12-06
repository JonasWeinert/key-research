import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectedShots, surfaces, mainSurfaces, themeSurfaces } from './specimen-surfaces.mjs';
import { createRequire } from 'node:module';
import { baselineShots } from './baseline-surfaces.mjs';
test('the Wave A capture contract includes every requested surface in both themes with unique paths', () => {
  for (const surface of ['web-reader', 'image-viewer', 'video-player', 'file-python', 'file-r', 'file-julia', 'file-typescript', 'file-markdown', 'csv-table', 'terminal', 'run-chooser', 'citation-reference', 'citation-fallback', 'citation-explainer', 'extension-popup', 'extension-options', 'trigger-hover', 'notice-fallback', 'overleaf-inserted', 'docs-trigger', 'docs-pasted', 'keyboard-settings', 'command-hints']) assert.ok(surfaces.includes(surface), surface);
  const shots = expectedShots('/tmp/key-specimens'); assert.equal(new Set(shots.map(shot => shot.path)).size, shots.length);
  for (const surface of surfaces) assert.deepEqual(shots.filter(shot => shot.surface === surface).map(shot => shot.theme), ['light', 'dark']);
  assert.ok(shots.every(shot => shot.path.startsWith('/tmp/key-specimens/')));
});
test('all eight B1 builders and the shell windows are captured by shots and baselines in light and dark', () => {
  const { cases } = createRequire(import.meta.url)('./action-specimen.cjs');
  // 18 at B1; the packages' moves add their own (their off states among them).
  assert.ok(mainSurfaces.length >= 18);
  assert.deepEqual(mainSurfaces, Object.keys(cases));
  const shots = expectedShots('/tmp/current'), baselines = baselineShots('/tmp/baseline');
  for (const surface of mainSurfaces) {
    assert.ok(cases[surface].selector && cases[surface].text);
    assert.deepEqual(shots.filter(shot => shot.surface === surface).map(shot => shot.theme), ['light', 'dark']);
    assert.deepEqual(baselines.filter(shot => shot.surface === surface).map(shot => shot.theme), ['light', 'dark']);
  }
  // 110 before A10 replaced its ten picker captures with seven panel ones (six fewer shots);
  // 104 before K4 added three whole shell windows and Settings › Plugins with a plugin's page (ten more);
  // 114 before K4b added row hover, selection, the 900px window, the tag manager, onboarding and the
  // media annotations list (twelve more); 126 before the plugin packages added their surfaces (two
  // shots each, counted from the case files since).
  // K10's theme specimens joined with 16 (eight surfaces, light and dark).
  // 128 since the linked text file's tab (file-tab, two shots) joined the Wave A surfaces.
  assert.equal(new Set(baselines.map(shot => shot.path)).size, 128 + (mainSurfaces.length - 18) * 2 + themeSurfaces.length * 2);
});
test('supplemental control captures include shell tabs without changing the certified surface set', () => {
  const { cases } = createRequire(import.meta.url)('./action-controls-specimen.cjs');
  assert.deepEqual(Object.keys(cases).sort(), ['fill-gallery', 'fill-review', 'record-page', 'shell-tabs', 'workspace-general', 'workspace-indexing']);
  assert.ok(Object.values(cases).every(([selector, text]) => selector && text));
  assert.deepEqual(cases['shell-tabs'], ['[data-group-strip]', 'Research questions']);
  assert.equal(baselineShots("/tmp/baseline").length, 128 + (mainSurfaces.length - 18) * 2 + themeSurfaces.length * 2);
});

test('the K10 theme specimens are in shots and baselines, light and dark', () => {
  assert.equal(themeSurfaces.length, 8);
  const shots = expectedShots('/tmp/current'), baselines = baselineShots('/tmp/baseline');
  for (const surface of themeSurfaces) {
    assert.deepEqual(shots.filter(shot => shot.surface === surface).map(shot => shot.theme), ['light', 'dark']);
    assert.deepEqual(baselines.filter(shot => shot.surface === surface).map(shot => shot.theme), ['light', 'dark']);
  }
});
