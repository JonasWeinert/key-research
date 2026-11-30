import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { referenceFiles, writeReference } from './api-reference.mjs';
const source = { version: 1, actions: [{ name: 'area.read', target: 'desktop', mutates: false, description: 'Reads | things\nwith metadata', params: { type: 'object' }, result: {} }] };
const tools = [{ name: 'area_read', inputSchema: source.actions[0].params }];
test('generation preserves exact schemas, escapes descriptions and is deterministic', () => {
  const files = referenceFiles(source, tools);
  assert.deepEqual(files, referenceFiles(source, tools));
  assert.deepEqual(JSON.parse(files['catalogue.json']), source);
  assert.deepEqual(JSON.parse(files['mcp-tools.json']), { tools });
  assert.match(files['reference.md'], /Reads \\\| things with metadata/);
  assert.match(files['reference.md'], /\| `area\.read` \| `area_read` \|/);
  assert.throws(() => referenceFiles(source, []), /Inconsistent/);
});
test('drift check never rewrites a changed generated reference', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'key-api-reference-'));
  try {
    const files = referenceFiles(source, tools); await writeReference(dir, files); await writeReference(dir, files, true);
    await writeFile(join(dir, 'reference.md'), 'changed'); await assert.rejects(writeReference(dir, files, true), /drift/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
