// node --test scripts/capability-ledger.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invalidDeprecations, unrecordedRemovals } from './capability-ledger.mjs';

const ledger = (sections) => ({ version: 1, sections });

test('a removal needs a deprecation, a renamed action its alias', () => {
  const base = ledger({ actions: { 'a.old': 'x', 'a.kept': 'x', 'a.gone': 'x' }, mcpTools: { a_old: '' }, settings: { theme: '' } });
  const current = ledger({ actions: { 'a.kept': 'x', 'a.new': 'x' }, mcpTools: {}, settings: {} });
  const deprecations = { version: 1, entries: [{ section: 'settings', id: 'theme', reason: 'folded into Appearance', date: '2026-12-04' }] };
  const missing = unrecordedRemovals(base, current, deprecations, { 'a.old': 'a.new' });
  assert.deepEqual(missing, [{ section: 'actions', id: 'a.gone', owner: 'x' }]);
});

test('an owner change is not a removal', () => {
  assert.deepEqual(unrecordedRemovals(ledger({ views: { v: 'org.a' } }), ledger({ views: { v: 'org.b' } }), { version: 1, entries: [] }), []);
});

test('deprecations need a section, id, reason and date', () => {
  assert.deepEqual(invalidDeprecations({ version: 1, entries: [{ section: 'actions', id: 'x', reason: '', date: '2026-12' }] }), ['entry 0 (x): reason is missing', 'x: date is not YYYY-MM-DD']);
  assert.deepEqual(invalidDeprecations({ version: 1, entries: [] }), []);
});
