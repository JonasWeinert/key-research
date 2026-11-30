import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const plan = readFileSync(new URL('../../../../../docs/program/a10-extension.md', import.meta.url), 'utf8');
test('A10 plan preserves the brief and names ordered, verifiable work', () => {
  for (const section of ['## What to build', '## Testing on real pages', '## Boundaries', '## Plan', '### Scope and dependencies with licences', '### Headless verification', '### Deviations', '## Checklist', '## Progress']) assert.ok(plan.includes(section), section);
  const list = plan.split('## Checklist')[1].split('## Progress')[0];
  const items = [...list.matchAll(/^- \[[ x]\] (\d+) (.+)$/gm)];
  // Items 25-27 were added on request after the 25-entry plan; each may span several lines.
  assert.ok(items.length >= 15 && items.length <= 30);
  items.forEach((m, i) => { assert.equal(Number(m[1]), i); const block = list.slice(m.index, items[i + 1]?.index); assert.match(block, /Test:/); });
  assert.match(items[0][0], /^- \[x\] 0 Plan written/);
});
