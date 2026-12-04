// node --test scripts/run-tests.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { covers, judge, loadQuarantine, parseCargo, parseVitest, rustWorkspaces } from './run-tests.mjs';

test('cargo output gives ids by crate, and build errors', () => {
  const out = [
    '     Running unittests src/lib.rs (/x/target/debug/deps/key_store-0123abcd)',
    'test databases::tests::store_tests::tree_performance_50000_rows ... FAILED',
    'test databases::tests::store_tests::other ... ok',
    '     Running tests/catalogue_fixture.rs (target/debug/deps/catalogue_fixture-89ab)',
    'test desktop_catalogue_fixture ... ok',
    'error[E0425]: cannot find value `x` in this scope',
    'error: test failed, to rerun pass `--lib`',
  ].join('\n');
  const parsed = parseCargo(out);
  assert.deepEqual(parsed.failures, ['key-store::databases::tests::store_tests::tree_performance_50000_rows']);
  assert.deepEqual(parsed.passed, ['key-store::databases::tests::store_tests::other', 'catalogue-fixture::desktop_catalogue_fixture']);
  assert.equal(parsed.broken.length, 1);
});

test('vitest report gives ids by repo-relative file', () => {
  const report = { testResults: [
    { name: '/r/plugins/a/tests/x.test.ts', status: 'failed', assertionResults: [{ ancestorTitles: ['group'], title: 'works', status: 'failed' }, { ancestorTitles: [], title: 'other', status: 'passed' }] },
    { name: '/r/apps/b.test.ts', status: 'failed', message: 'Cannot find module', assertionResults: [] },
  ] };
  const parsed = parseVitest(report, '/r');
  assert.deepEqual(parsed.failures, ['plugins/a/tests/x.test.ts > group > works', 'apps/b.test.ts']);
  assert.deepEqual(parsed.passed, ['plugins/a/tests/x.test.ts > other']);
});

test('only quarantined tests may be red; healed entries are reported', () => {
  const q = [{ suite: 'vitest', id: 'plugins/a/tests/x.test.ts' }, { suite: 'vitest', id: 'apps/c.test.ts > fine' }, { suite: 'cargo', id: 'k::t' }];
  const v = judge('vitest', ['plugins/a/tests/x.test.ts > group > works', 'apps/b.test.ts'], ['apps/c.test.ts > fine'], q);
  assert.deepEqual(v.red, ['apps/b.test.ts']);
  assert.deepEqual(v.quarantined, ['plugins/a/tests/x.test.ts > group > works']);
  assert.deepEqual(v.healed, ['apps/c.test.ts > fine']);
  assert.ok(covers('k::tests', 'k::tests::a'));
  assert.ok(!covers('k::test', 'k::tests::a'));
});

test('the checked-in quarantine is valid and every Rust workspace is found', () => {
  assert.ok(loadQuarantine().length > 0);
  const found = rustWorkspaces();
  assert.ok(found.includes('Cargo.toml') && found.includes('crates/key-kernel/Cargo.toml'));
  assert.ok(!found.some((f) => f.startsWith('vendor/')));
});
