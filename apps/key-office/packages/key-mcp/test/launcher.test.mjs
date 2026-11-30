import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { configuration, startProxy, failureMessage } from '../index.mjs';
const token = `key_${'a'.repeat(43)}`, environment = { KEY_API_TOKEN: token, KEY_WORKSPACE_ID: 'workspace' };
test('configuration accepts only a loopback address, no URL credentials and explicit environment token', () => {
  assert.equal(configuration(environment).url.href, 'http://127.0.0.1:47616/mcp?workspaceId=workspace');
  for (const invalid of [{ ...environment, KEY_API_TOKEN: '' }, { ...environment, KEY_WORKSPACE_ID: 'all' }, ...['https://127.0.0.1/mcp', 'http://evil.test/mcp', 'http://127.0.0.1/mcp?token=secret', 'http://secret@127.0.0.1/mcp'].map(KEY_API_URL => ({ ...environment, KEY_API_URL }))]) assert.throws(() => configuration(invalid));
  assert.ok(!failureMessage(Error(token)).includes(token));
});
test('official SDK stdio forwards tools/results to authenticated HTTP and closes on stdin end', async () => {
  const input = new PassThrough(), output = new PassThrough(); let requests = 0;
  const proxy = await startProxy({ environment, input, output, fetch: async (url, init) => {
    const request = new Request(url, init); requests++; assert.equal(request.headers.get('authorization'), `Bearer ${token}`); assert.equal(new URL(request.url).searchParams.get('workspaceId'), 'workspace');
    const server = new Server({ name: 'running-key', version: '1' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'test_echo', description: 'Echo', inputSchema: { type: 'object' } }] }));
    server.setRequestHandler(CallToolRequestSchema, async req => ({ content: [{ type: 'text', text: JSON.stringify(req.params.arguments) }], structuredContent: { result: req.params.arguments } }));
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true }); await server.connect(transport);
    try { return await transport.handleRequest(request); } finally { await server.close(); }
  } });
  const client = new Client({ name: 'stdio-test', version: '1' });
  try {
    await client.connect(new StdioServerTransport(output, input));
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), ['test_echo']);
    assert.deepEqual((await client.callTool({ name: 'test_echo', arguments: { value: 7 } })).structuredContent, { result: { value: 7 } });
    assert.ok(requests >= 3); input.end(); await proxy.close(); assert.equal(input.listenerCount('data'), 0);
  } finally { await proxy.close(); await client.close(); input.destroy(); output.destroy(); }
});
test('launcher fails on missing credentials without stdout or secret diagnostics', () => {
  const result = spawnSync(process.execPath, [new URL('../bin/key-mcp.mjs', import.meta.url).pathname], { env: { PATH: process.env.PATH, KEY_API_TOKEN: token }, encoding: 'utf8' });
  assert.equal(result.status, 1); assert.equal(result.stdout, ''); assert.ok(!result.stderr.includes(token)); assert.match(result.stderr, /KEY_WORKSPACE_ID/);
});
