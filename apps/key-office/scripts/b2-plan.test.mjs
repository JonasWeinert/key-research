import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const plan = readFileSync(new URL('../../../docs/program/b2-api.md', import.meta.url), 'utf8');
test('B2 plan contains a scoped tested checklist and explicit design decisions', () => {
  const checklist = plan.split('## Checklist\n')[1].split('## Progress')[0];
  const items = [...checklist.matchAll(/^- \[[ x]\] (\d+) (.*)(?:\n(?!- \[|##).*)*/gm)];
  assert.ok(items.length >= 10 && items.length <= 25);
  assert.match(items[0][0], /^- \[x\] 0 Plan written\./);
  items.forEach((item, index) => { assert.equal(Number(item[1]), index); assert.match(item[0], /Test:/); });
  for (const text of ['## Plan', '## Deviations', 'licences', 'Headless', '127.0.0.1', 'SHA-256', 'workspace', 'streamable HTTP', 'stdio', 'MIT', 'ENOTFOUND']) assert.ok(plan.includes(text), text);
});
