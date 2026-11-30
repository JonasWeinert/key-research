import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectTypeScript, inspectRust, inventory } from './action-inventory.mjs';

test('TypeScript inventory separates static and dynamic call sites without matching comments', () => {
  const { calls, registrations } = inspectTypeScript(`
// invoke('not.a.call')
bridge().invoke<Source>('store_source', { id });
invoke(command, {});
bridge().officeAction('document.info', { doc });
bridge().action('ui.context', {});
libraryAction('library.note.save', { workspaceId: 'one', body: '' });
workspaceAction('workspace.fill.start', { workspaceId: 'one', recipe: {} });
databaseAction('library.database.open', { workspaceId: 'one', databaseId: 'db' });
registerCommand({id: 'source.open', title: 'Open', category: 'Library', run: () => {}});
registerSelectionAction({id: prefix + '.send', label: 'Send', run: () => {}});
`, 'fixture.ts');
  assert.deepEqual(calls.map(x => [x.method, x.name, x.dynamic, x.line]), [['invoke', 'store_source', false, 3], ['invoke', null, true, 4], ['officeAction', 'document.info', false, 5], ['action', 'ui.context', false, 6], ['libraryAction', 'library.note.save', false, 7], ['workspaceAction', 'workspace.fill.start', false, 8], ['databaseAction', 'library.database.open', false, 9]]);
  assert.deepEqual(registrations.map(x => [x.kind, x.id, x.dynamic]), [['command', 'source.open', false], ['selection', null, true]]);
});
test('Rust inventory retains alternates/owners and excludes cfg test bodies', () => {
  const { dispatch, office } = inspectRust('match c { "store_source" | "store_summary" => f(), _ => () }\nSpec { name: "document.info" }\n#[cfg(test)]\n"store_fixture" => ()', 'owner.rs');
  assert.deepEqual(dispatch.map(x => x.name), ['store_source', 'store_summary']);
  assert.ok(dispatch.every(x => x.path === 'owner.rs'));
  assert.equal(office[0].name, 'document.info');
});
test('real inventory identifies known owner paths and exposes unresolved dynamic calls', async () => {
  const result = await inventory();
  assert.ok(result.hostDispatch.some(x => x.name === 'store_update' && x.path.endsWith('/library_store.rs')));
  assert.ok(result.officeDefinitions.some(x => x.name === 'document.info'));
  assert.ok(result.calls.some(x => x.method === 'officeAction' && x.name === 'document.info'));
  assert.ok(result.calls.some(x => x.method === 'libraryAction' && x.name === 'library.note.save' && x.path.endsWith('/NotePage.tsx')));
  assert.ok(result.calls.some(x => x.method === 'workspaceAction' && x.name === 'workspace.fill.start' && x.path.endsWith('/FillSheet.tsx')));
  assert.ok(result.calls.some(x => x.method === 'databaseAction' && x.name === 'library.database.apply' && x.path.endsWith('/database-client.ts')));
  assert.ok(!result.calls.some(x => x.name?.startsWith('store_database_') && x.path.includes('/renderer/')));
  assert.ok(result.calls.some(x => x.dynamic));
  assert.ok(result.counts.uniqueHostCommands > 100);
  assert.ok(result.counts.invocationSites > 100);
  assert.ok(result.limitations.length);
});
