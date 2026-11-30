import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
export class ConfigurationError extends Error {}
export function configuration(environment) {
  const token = environment.KEY_API_TOKEN, workspaceId = environment.KEY_WORKSPACE_ID;
  if (typeof token !== 'string' || !/^key_[A-Za-z0-9_-]{43}$/.test(token)) throw new ConfigurationError('Set KEY_API_TOKEN to a token issued in Key Settings.');
  if (typeof workspaceId !== 'string' || !workspaceId.trim() || workspaceId === 'all' || workspaceId.length > 1024) throw new ConfigurationError('Set KEY_WORKSPACE_ID to one workspace id.');
  let url;
  try { url = new URL(environment.KEY_API_URL ?? 'http://127.0.0.1:47616/mcp'); } catch { throw new ConfigurationError('KEY_API_URL must be a loopback MCP endpoint.'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || url.pathname !== '/mcp' || url.search || url.hash) throw new ConfigurationError('KEY_API_URL must be http://127.0.0.1:<port>/mcp, without credentials or query parameters.');
  url.searchParams.set('workspaceId', workspaceId);
  return { url, token };
}
/** Diagnostics never interpolate a token, HTTP response body or untrusted exception message. */
export function failureMessage(error) {
  if (error instanceof ConfigurationError) return error.message;
  return Number.isInteger(error?.code) && error.code >= 400 && error.code <= 599
    ? `Key MCP connection failed (HTTP ${error.code}). Check Key Settings and the client token.`
    : 'Key MCP could not connect to the running Key app. Check the local API address and token.';
}
export async function startProxy({ environment = process.env, input = process.stdin, output = process.stdout, fetch: fetcher } = {}) {
  const config = configuration(environment);
  const remote = new Client({ name: 'key-mcp', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(config.url, { requestInit: { headers: { authorization: `Bearer ${config.token}` } }, ...(fetcher ? { fetch: fetcher } : {}) });
  try { await remote.connect(transport); } catch (error) { await remote.close().catch(() => {}); throw error; }
  const server = new Server({ name: 'key', version: '0.1.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, request => remote.listTools(request.params));
  server.setRequestHandler(CallToolRequestSchema, (request, extra) => remote.callTool(request.params, undefined, { signal: extra.signal }));
  let closed = false, closing;
  const close = () => {
    if (closed) return closing ?? Promise.resolve(); closed = true;
    input.off('end', close);
    closing = Promise.allSettled([server.close(), remote.close()]).then(() => {}); return closing;
  };
  server.onclose = () => { void close(); };
  input.once('end', close);
  try { await server.connect(new StdioServerTransport(input, output, { maxBufferSize: 1024 * 1024 })); }
  catch (error) { await close(); throw error; }
  return { server, remote, close };
}
