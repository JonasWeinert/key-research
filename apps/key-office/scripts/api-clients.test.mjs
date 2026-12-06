// node --test apps/key-office/scripts/api-clients.test.mjs
// The client generator over a small catalogue, and the JavaScript client against a stand-in for
// Key's local API: the workspace goes in the query and (where the action names it) the body, the
// token as a bearer, errors as KeyApiError, events parsed from the stream.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile, mkdir, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionNames, clientFiles, writeClients } from './api-clients.mjs';
import { openapiDocument } from './api-reference.mjs';

const ws = { workspaceId: { type: 'string' } };
const catalogue = {
  version: 1,
  actions: [
    { name: 'library.source.search', title: 'Search', description: 'Searches 100% of it', mutates: false, target: 'desktop', params: { type: 'object', additionalProperties: false, properties: { ...ws, text: { type: 'string' }, ids: { type: ['array', 'null'], items: { type: 'string' } }, mode: { enum: ['keyword', 'semantic', null] } }, required: ['workspaceId', 'text'] }, result: { type: 'object', properties: { total: { type: 'integer' } }, required: ['total'] } },
    { name: 'review.import', title: 'Import', description: 'Imports', mutates: true, target: 'desktop', params: { type: 'object', properties: { ...ws, from: { type: 'string' } } }, result: {} },
    { name: 'office.document.info', title: 'Info', description: 'Info', mutates: false, target: 'office', params: { type: 'object', properties: { doc: { type: 'integer' } }, required: ['doc'] }, result: {} },
  ],
};

test('the generator names every action in each language, typed from its schema, and checks drift', async () => {
  const names = actionNames(catalogue);
  assert.deepEqual(names.map((n) => [n.py, n.js, n.r, n.workspace]), [['source_search', 'sourceSearch', 'key_library_source_search', true], ['import_', 'import', 'key_review_import', true], ['document_info', 'documentInfo', 'key_office_document_info', false]]);
  const files = clientFiles(catalogue);
  assert.deepEqual(files, clientFiles(catalogue));
  assert.match(files['js/src/actions.d.ts'], /export type LibrarySourceSearchParams = Omit<\{ workspaceId: string; text: string; ids\?: Array<string> \| null; mode\?: "keyword" \| "semantic" \| null \}, "workspaceId"> & \{ workspaceId\?: string \};/);
  assert.match(files['js/src/actions.d.ts'], /sourceSearch\(params: LibrarySourceSearchParams\): Promise<LibrarySourceSearchResult>;/);
  assert.match(files['python/key_api/_actions.py'], /"ids": Optional\[List\[str\]\], "mode": Optional\[Literal\["keyword", "semantic"\]\]/);
  assert.match(files['python/key_api/_actions.py'], /def import_\(self, params/);
  assert.match(files['r/R/actions.R'], /key_library_source_search <- function\(client, text = NULL, ids = NULL, mode = NULL, \.\.\.\) \{\n  key_run\(client, "library.source.search", c\(list\(text = text, ids = key_array\(ids\), mode = mode\), list\(\.\.\.\)\)\)/);
  assert.match(files['r/R/actions.R'], /#' Searches 100\\% of it/);
  assert.match(files['r/NAMESPACE'], /export\(key_review_import\)/);
  assert.throws(() => clientFiles({ version: 1, actions: [...catalogue.actions, { ...catalogue.actions[0], name: 'library.sourceSearch' }] }), /same client name/);
  assert.throws(() => clientFiles({ version: 1, actions: [{ ...catalogue.actions[2], name: 'run.it' }] }), /hide the client's own run/);
  const dir = await mkdtemp(join(tmpdir(), 'key-api-clients-'));
  try {
    await writeClients(dir, files);
    await writeClients(dir, files, true);
    await writeFile(join(dir, 'r/NAMESPACE'), 'changed');
    await assert.rejects(writeClients(dir, files, true), /out of date.*r\/NAMESPACE/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const openapi = openapiDocument(catalogue);
  assert.equal(openapi.openapi, '3.1.0');
  assert.deepEqual(openapi.paths['/v1/actions/library.source.search'].post.requestBody.content['application/json'].schema, catalogue.actions[0].params);
  assert.ok(openapi.paths['/v1/pair'].post && openapi.paths['/v1/events'].get);
});

test('the JavaScript client runs actions in the workspace with its token and reads events', async () => {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      seen.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), auth: req.headers.authorization, body: body ? JSON.parse(body) : undefined });
      const json = (status, value) => (res.writeHead(status, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(value)));
      if (url.pathname === '/v1/session') return json(200, { client: {}, workspaces: [{ id: 'w-1', name: 'Teaching' }], app: { version: '1' } });
      if (url.pathname === '/v1/actions/library.source.search') return json(200, { ok: true, result: { total: 2 } });
      if (url.pathname === '/v1/actions/office.document.info') return json(422, { ok: false, error: { action: 'office.document.info', code: 'execution_failed', message: 'No such document' } });
      if (url.pathname === '/v1/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(': hello\n\nid: 4\nevent: change\ndata: {"workspaceId":"w-1",\ndata: "name":"library"}\n\n');
        return res.end('id: k9\nevent: action-result\ndata: {"action":"x"}\n\n');
      }
      json(404, { error: { code: 'unknown', message: 'no' } });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // The package as published: the generated wrappers for this small catalogue beside the core.
  const pkg = await mkdtemp(join(tmpdir(), 'key-api-js-'));
  try {
    await mkdir(join(pkg, 'src'));
    await cp(fileURLToPath(new URL('../../../packages/clients/js/src/index.js', import.meta.url)), join(pkg, 'src/index.js'));
    await writeFile(join(pkg, 'package.json'), '{"type":"module"}');
    await writeFile(join(pkg, 'src/actions.js'), clientFiles(catalogue)['js/src/actions.js']);
    const { KeyClient, KeyApiError } = await import(join(pkg, 'src/index.js'));
    const key = new KeyClient({ url: `http://127.0.0.1:${server.address().port}`, token: 'secret' });
    process.env.KEY_WORKSPACE = 'Teaching';
    const named = new KeyClient({ url: key.url, token: 'secret' });
    delete process.env.KEY_WORKSPACE;
    assert.deepEqual(await named.library.sourceSearch({ text: 'sleep', ids: undefined }), { total: 2 });
    const call = seen.find((s) => s.path === '/v1/actions/library.source.search');
    assert.deepEqual(call, { method: 'POST', path: '/v1/actions/library.source.search', query: { workspaceId: 'w-1' }, auth: 'Bearer secret', body: { text: 'sleep', workspaceId: 'w-1' } });
    const error = await key.office.documentInfo({ doc: 3 }).catch((e) => e);
    assert.ok(error instanceof KeyApiError);
    assert.deepEqual([error.code, error.status, error.message], ['execution_failed', 422, 'execution_failed: No such document']);
    assert.deepEqual(seen.at(-1).body, { doc: 3 }, 'an action whose parameters name no workspace gets it only in the query');
    const events = [];
    for await (const e of key.events({ lastEventId: '3' })) events.push(e);
    assert.deepEqual(events, [{ event: 'change', id: '4', data: { workspaceId: 'w-1', name: 'library' } }, { event: 'action-result', id: 'k9', data: { action: 'x' } }]);
    await assert.rejects(new KeyClient({ url: key.url, token: '' }).run('library.source.search', { text: 'x' }), /unauthorized/);
  } finally {
    server.close();
    await rm(pkg, { recursive: true, force: true });
  }
});
