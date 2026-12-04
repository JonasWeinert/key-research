import { test } from 'node:test';
import assert from 'node:assert/strict';
import { worker } from './worker.mjs';
test('preview sends captured evidence to the narrow endpoint without saving or sharing credentials', async () => {
  const requests = [], capture = { kind: 'page', url: 'https://publisher.test/article', pageUrl: 'https://publisher.test/article', title: 'Raw page', html: '<meta name=citation_title content=Work>' };
  const w = worker({ token: 'secret', fetch: async (url, init) => { if (String(url).includes('/next')) throw Error('No fixture jobs'); if (String(url).endsWith('/settings')) return Response.json({ changedAt: 0 }); requests.push([url,init]); return Response.json({ candidate: { title: 'Work' }, pageState: 'page' }); }, setup(api) { api.tabs.get = async () => ({ id: 1, url: capture.url }); api.scripting = { executeScript: async args => args.files ? [] : [{ result: capture }] }; } });
  const message = w.events.get('message');
  const result = await new Promise(resolve => message({ keyUi: 'preview', tabId: 1, workspaceId: 'w', enrich: false }, { id: 'key-test', url: 'chrome-extension://key-test/panel.html' }, resolve));
  assert.equal(result.candidate.title, 'Work');
  assert.equal(requests.length, 1); assert.equal(requests[0][0], 'http://127.0.0.1:47615/preview');
  assert.deepEqual(JSON.parse(requests[0][1].body), { ...capture, workspaceId: 'w', enrich: false });
  assert.equal(JSON.stringify(result).includes('secret'), false); assert.equal(w.local.recent, undefined);
});
