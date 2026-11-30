import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectedShots, surfaces } from './specimen-surfaces.mjs';
test('the Wave A capture contract includes every requested surface in both themes with unique paths', () => {
  for (const surface of ['web-reader', 'image-viewer', 'video-player', 'file-python', 'file-r', 'file-julia', 'file-typescript', 'file-markdown', 'csv-table', 'terminal', 'run-chooser', 'citation-reference', 'citation-fallback', 'citation-explainer', 'extension-popup', 'extension-options', 'picker-contenteditable', 'picker-textarea', 'overleaf-picker', 'docs-picker-citation', 'keyboard-settings', 'command-hints']) assert.ok(surfaces.includes(surface), surface);
  const shots = expectedShots('/tmp/key-specimens'); assert.equal(new Set(shots.map(shot => shot.path)).size, shots.length);
  for (const surface of surfaces) assert.deepEqual(shots.filter(shot => shot.surface === surface).map(shot => shot.theme), ['light', 'dark']);
  assert.ok(shots.every(shot => shot.path.startsWith('/tmp/key-specimens/')));
});
