import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const plan = readFileSync(new URL('../../../../../docs/program/a10-extension.md', import.meta.url), 'utf8');
test('A10 plan preserves the brief and names ordered, verifiable work', () => {
  for (const section of ['## What to build', '## Testing on real pages', '## Boundaries', '## Plan', '### Scope and dependencies with licences', '### Headless verification', '### Deviations', '## Checklist', '## Progress']) assert.ok(plan.includes(section), section);
  // Items run to the next item; 25–27 (favicons) were added by the user's request after the 25-item cap.
  const items = [...plan.split('## Checklist')[1].split('## Progress')[0].matchAll(/^- \[[ x]\] (\d+) ([\s\S]+?)(?=^- \[|(?![\s\S]))/gm)];
  assert.ok(items.length >= 15 && items.length <= 28);
  items.forEach((m, i) => { assert.equal(Number(m[1]), i); assert.match(m[2], /Test:/); });
  assert.match(items[0][0], /^- \[x\] 0 Plan written/);
});
