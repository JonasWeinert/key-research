#!/usr/bin/env node
// Stands in for an agent CLI (codex, claude or an ACP agent) by replaying a
// transcript over real stdio: `expect_outbound` reads and checks the next line the
// runtime wrote, `emit_inbound` writes a recorded line. `<id:name>` binds a value
// on first sight and must match afterwards; `<any>` matches anything;
// `<workspace>` is this process's working directory. A transcript with several
// `runtime_exit` segments serves one segment per start. `<mcp>` captures the MCP
// endpoint Key passed (Codex config, ACP mcpServers); `expect_args` with `mcpConfig`
// reads it from Claude's private `--mcp-config` file. `mcp_call` then calls that
// endpoint over loopback HTTP as the agent would, and checks the answer; each answer
// is appended to `<transcript>.mcp` for the test.
//   replay-peer.mjs --transcript <file> [agent args...]
import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const argv = process.argv.slice(2);
const at = argv.indexOf("--transcript");
const file = argv[at + 1];
const args = argv.filter((_, index) => index !== at && index !== at + 1);
const entries = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const start = entries[0];

if (args[0] === "--version") {
  process.stdout.write(`${start.provider === "codex" ? "codex-cli " : ""}${start.version} (replay)\n`);
  process.exit(0);
}

const runFile = `${file}.run`;
const run = existsSync(runFile) ? Number(readFileSync(runFile, "utf8")) : 0;
writeFileSync(runFile, String(run + 1));
const segments = [[]];
for (const entry of entries.slice(1)) {
  segments.at(-1).push(entry);
  if (entry.type === "runtime_exit") segments.push([]);
}
const script = segments[run] ?? [];
const bindings = new Map();
const workspace = process.cwd();

function fail(message) {
  appendFileSync(`${file}.error`, `${message}\n`);
  process.stderr.write(`replay mismatch: ${message}\n`);
  process.exit(3);
}

let mcp = null;
function captureMcp(actual, path) {
  const servers = Array.isArray(actual)
    ? actual.map((server) => ({ name: server.name, url: server.url, headers: Object.fromEntries((server.headers ?? []).map((h) => [h.name, h.value])) }))
    : Object.entries(actual?.mcpServers ?? actual ?? {}).map(([name, server]) => ({ name: name.replace(/^mcp_servers\./, ""), url: server.url, headers: server.http_headers ?? server.headers ?? {} }));
  const key = servers.find((server) => server.name === "key");
  if (!key || !/^http:\/\/127\.0\.0\.1:\d+\/mcp\?/.test(key.url) || !/^Bearer key_/.test(key.headers.Authorization ?? "")) fail(`${path}: no Key MCP endpoint in ${JSON.stringify(actual)}`);
  mcp = key;
}

let rpc = 0;
async function mcpCall(entry) {
  if (!mcp) fail(`${entry.label}: no MCP endpoint was given`);
  const url = new URL(mcp.url);
  if (entry.workspace) url.searchParams.set("workspaceId", entry.workspace);
  const params = entry.method === "tools/call" ? { name: entry.name, arguments: entry.arguments } : {};
  const response = await fetch(url, {
    method: "POST",
    headers: { ...mcp.headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method: entry.method, params }),
  });
  const body = await response.json();
  appendFileSync(`${file}.mcp`, `${JSON.stringify({ label: entry.label, status: response.status, body })}\n`);
  const result = body.result;
  if (!result) fail(`${entry.label}: ${JSON.stringify(body)}`);
  const { tools, hidden, isError, contains } = entry.expect;
  if (tools || hidden) {
    const names = result.tools.map((tool) => tool.name);
    // What Claude's API, Claude Code and Claude Desktop accept as a tool name.
    for (const name of names) if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) fail(`${entry.label}: ${name} is not a valid MCP tool name`);
    for (const name of tools ?? []) if (!names.includes(name)) fail(`${entry.label}: ${name} missing from ${names}`);
    for (const name of hidden ?? []) if (names.includes(name)) fail(`${entry.label}: ${name} should be hidden`);
  }
  if (isError !== undefined && Boolean(result.isError) !== isError) fail(`${entry.label}: isError ${result.isError} in ${JSON.stringify(result)}`);
  if (contains && !JSON.stringify(result).includes(contains)) fail(`${entry.label}: "${contains}" not in ${JSON.stringify(result)}`);
}

function match(pattern, actual, path) {
  if (pattern === "<any>") return;
  if (pattern === "<mcp>") return captureMcp(actual, path);
  if (pattern === "<workspace>") {
    if (actual !== workspace) fail(`${path}: expected the workspace, got ${JSON.stringify(actual)}`);
    return;
  }
  if (typeof pattern === "string" && /^<id:[^>]+>$/.test(pattern)) {
    if (!bindings.has(pattern)) bindings.set(pattern, actual);
    else if (JSON.stringify(bindings.get(pattern)) !== JSON.stringify(actual)) fail(`${path}: ${pattern} was ${JSON.stringify(bindings.get(pattern))}, got ${JSON.stringify(actual)}`);
    return;
  }
  if (Array.isArray(pattern)) {
    if (!Array.isArray(actual) || actual.length !== pattern.length) fail(`${path}: expected ${JSON.stringify(pattern)}, got ${JSON.stringify(actual)}`);
    pattern.forEach((item, index) => match(item, actual[index], `${path}[${index}]`));
    return;
  }
  if (pattern && typeof pattern === "object") {
    if (!actual || typeof actual !== "object" || Array.isArray(actual)) fail(`${path}: expected an object, got ${JSON.stringify(actual)}`);
    const keys = (value) => Object.keys(value).filter((key) => !["jsonrpc", "traceId", "spanId", "sampled"].includes(key) && value[key] !== undefined).sort();
    if (JSON.stringify(keys(pattern)) !== JSON.stringify(keys(actual))) fail(`${path}: keys ${keys(actual)} instead of ${keys(pattern)} in ${JSON.stringify(actual)}`);
    for (const key of keys(pattern)) match(pattern[key], actual[key], `${path}.${key}`);
    return;
  }
  if (pattern !== actual) fail(`${path}: expected ${JSON.stringify(pattern)}, got ${JSON.stringify(actual)}`);
}

function fill(value) {
  if (value === "<workspace>") return workspace;
  if (typeof value === "string" && bindings.has(value)) return bindings.get(value);
  if (Array.isArray(value)) return value.map(fill);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item)]));
  return value;
}

function checkArgs(entry) {
  const required = entry.args ?? [];
  for (let index = 0; index < required.length; index += 1) {
    const token = required[index];
    const position = args.indexOf(token);
    if (position < 0) fail(`missing argument ${token} in ${JSON.stringify(args)}`);
    const value = required[index + 1];
    if (token.startsWith("--") && value !== undefined && !value.startsWith("-")) {
      if (args[position + 1] !== value) fail(`argument ${token} is ${args[position + 1]}, expected ${value}`);
      index += 1;
    }
  }
  for (const token of entry.present ?? []) if (!args.includes(token)) fail(`missing argument ${token}`);
  for (const token of entry.absent ?? []) if (args.includes(token)) fail(`unexpected argument ${token}`);
  if (entry.mcpConfig) {
    const at = args.indexOf("--mcp-config");
    if (at < 0) fail("missing --mcp-config");
    if (args.some((arg) => arg.includes("Bearer"))) fail("a bearer token is in the arguments");
    if ((statSync(args[at + 1]).mode & 0o077) !== 0) fail("the MCP config file is readable by others");
    captureMcp(JSON.parse(readFileSync(args[at + 1], "utf8")), "--mcp-config");
  }
}

const lines = [];
let waiting = null;
let closed = false;
const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  if (!line.trim()) return;
  if (waiting) {
    const resolve = waiting;
    waiting = null;
    resolve(line);
  } else lines.push(line);
});
input.on("close", () => {
  closed = true;
  if (waiting) waiting(null);
});
const next = () => (lines.length ? Promise.resolve(lines.shift()) : closed ? Promise.resolve(null) : new Promise((resolve) => (waiting = resolve)));

for (const entry of script) {
  if (entry.type === "expect_args") checkArgs(entry);
  else if (entry.type === "mcp_call") await mcpCall(entry);
  else if (entry.type === "emit_inbound") process.stdout.write(`${JSON.stringify(fill(entry.frame))}\n`);
  else if (entry.type === "expect_outbound") {
    const line = await next();
    if (line === null) fail(`input ended before ${entry.label ?? "an expected frame"}`);
    let frame;
    try {
      frame = JSON.parse(line);
    } catch {
      fail(`not JSON: ${line}`);
    }
    match(entry.frame, frame, entry.label ?? "frame");
  } else if (entry.type === "runtime_exit") {
    // A server stays up until its client lets go; nothing more may arrive.
    const extra = await next();
    if (extra !== null) fail(`unexpected frame after the transcript: ${extra}`);
    process.exit(0);
  }
}
