// Derives Key's provider replay fixtures from upstream's recorded transcripts
// (MIT, apps/server/src/orchestration-v2/testkit/fixtures at the pinned commit).
// Inbound provider frames are kept as recorded, apart from branding in paths and
// user agents. Outbound frames are rewritten to what key-agent sends; request ids
// become `<id:name>` bindings and `<any>` matches any value. Claude recordings were
// taken at the Agent SDK boundary; their CLI control frames are reconstructed here
// in the CLI's stream-json control protocol, with the CLI's own output unchanged.
//   node tools/key-agent/fixtures/derive.mjs
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const SOURCE = join(ROOT, "target/t3code-upstream");
const { commit } = JSON.parse(readFileSync(join(ROOT, "vendor/key-agent/upstream.json"), "utf8"));
const BASE = "apps/server/src/orchestration-v2/testkit/fixtures";
export const DENY_MESSAGE = "The user declined this action in Key.";

function upstream(path) {
  const result = spawnSync("git", ["show", `${commit}:${BASE}/${path}`], { cwd: SOURCE, encoding: "utf8", maxBuffer: 64 << 20 });
  if (result.status !== 0) throw new Error(`git show ${path}: ${result.stderr}`);
  return result.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

/** Upstream recorded in its own checkout and app; neither name belongs in Key's tree. */
function scrub(value) {
  return JSON.parse(
    JSON.stringify(value)
      .replaceAll("/home/replay-user/t3code/packages/effect-codex-app-server", "/home/replay-user/workspace")
      .replaceAll("t3code_desktop", "codex_desktop")
      .replace(/t3code/gi, "workspace")
      .replaceAll("t3-orchestrator", "replay")
      .replaceAll("T3 Code", "Client"),
  );
}

const header = (entries, protocol, path, extra = {}) => {
  const [start, ...rest] = entries;
  return [
    { ...start, protocol, metadata: { ...scrub(start.metadata ?? {}), derivedFrom: `${BASE}/${path}`, upstreamCommit: commit, ...extra } },
    ...rest,
  ];
};

// --- Codex app-server ---------------------------------------------------------
const CODEX_ACCESS = {
  "on-request/readOnly": "ask",
  "never/workspaceWrite": "auto",
  "never/dangerFullAccess": "full",
};
const CODEX_POLICY = {
  ask: { approvalPolicy: "on-request", sandboxPolicy: { type: "readOnly", networkAccess: false } },
  auto: { approvalPolicy: "on-request", sandboxPolicy: { type: "workspaceWrite", writableRoots: [], networkAccess: false } },
  full: { approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } },
};

function codex(path) {
  const entries = upstream(path);
  const dropped = new Set();
  const requestIds = new Set();
  const out = [];
  let access = null;
  let model = null;
  let segment = 0;
  for (const entry of entries) {
    const frame = entry.frame;
    if (entry.type === "runtime_exit") segment += 1;
    const key = (id) => `<id:${segment}-${id}>`;
    if (entry.type === "expect_outbound" && frame.method) {
      if (frame.method === "config/read" || frame.method === "thread/name/set") {
        dropped.add(`${segment}:${frame.id}`);
        continue;
      }
      const next = { ...frame };
      if (frame.id !== undefined) {
        requestIds.add(`${segment}:${frame.id}`);
        next.id = key(frame.id);
      }
      if (frame.method === "initialize") {
        next.params = { clientInfo: { name: "key-agent", title: "Key", version: "<any>" }, capabilities: { experimentalApi: true } };
      } else if (frame.method === "thread/start" || frame.method === "thread/resume") {
        model = frame.params.model;
        next.params = {
          ...(frame.method === "thread/resume" ? { threadId: frame.params.threadId, excludeTurns: true } : {}),
          cwd: "<workspace>",
          model,
        };
      } else if (frame.method === "turn/start") {
        const p = frame.params;
        access = CODEX_ACCESS[`${p.approvalPolicy}/${p.sandboxPolicy.type}`];
        if (!access) throw new Error(`Unmapped Codex policy in ${path}`);
        next.params = {
          threadId: p.threadId,
          input: p.input.map(({ type, text }) => ({ type, text })),
          cwd: "<workspace>",
          ...CODEX_POLICY[access],
          approvalsReviewer: "user",
          summary: "auto",
          model: p.model,
          collaborationMode: { mode: "default", settings: { model: p.model } },
        };
      }
      out.push({ ...entry, frame: next });
      continue;
    }
    if (entry.type === "emit_inbound" && frame && frame.id !== undefined && !frame.method) {
      if (dropped.has(`${segment}:${frame.id}`)) continue;
      if (requestIds.has(`${segment}:${frame.id}`)) {
        out.push({ ...entry, frame: scrub({ ...frame, id: key(frame.id) }) });
        continue;
      }
    }
    if (entry.type === "emit_inbound" && frame?.method === "thread/name/updated") continue;
    out.push(entry.type === "emit_inbound" ? { ...entry, frame: scrub(frame) } : entry);
  }
  return header(out, "codex.app-server", path, { keyAccess: access, keyModel: model });
}

// --- Claude Code CLI (stream-json) -------------------------------------------------
function claude(path) {
  const entries = upstream(path);
  const out = [];
  const permissions = [];
  let access = "ask";
  let model = null;
  let count = 0;
  for (const entry of entries) {
    const frame = entry.frame ?? {};
    if (entry.type === "expect_outbound" && frame.type === "query.open") {
      count += 1;
      const o = frame.options;
      model = o.model;
      access = o.permissionMode === "bypassPermissions" ? "full" : o.permissionMode === "acceptEdits" ? "auto" : "ask";
      const args = ["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--permission-prompt-tool", "stdio", "--model", o.model];
      out.push({ type: "expect_args", label: `args:${count}`, args: o.resume ? [...args, "--resume", o.resume] : [...args, "--session-id"], absent: o.resume ? ["--session-id"] : ["--resume"], ...(access === "full" ? { present: ["--dangerously-skip-permissions"] } : {}) });
      out.push({ type: "expect_outbound", label: `initialize:${count}`, frame: { type: "control_request", request_id: `<id:init-${count}>`, request: { subtype: "initialize", hooks: "<any>" } } }); // Key may set its snapshot hook
      out.push({ type: "emit_inbound", label: `initialized:${count}`, frame: { type: "control_response", response: { subtype: "success", request_id: `<id:init-${count}>`, response: { commands: [], models: [] } } } });
      continue;
    }
    if (entry.type === "expect_outbound" && frame.type === "prompt.offer") {
      out.push({ ...entry, frame: frame.message });
      continue;
    }
    if (entry.type === "emit_inbound" && frame.type === "permission.request") {
      const requestId = `permission-${permissions.length + 1}`;
      permissions.push({ requestId, input: frame.input });
      out.push({
        ...entry,
        frame: scrub({
          type: "control_request",
          request_id: requestId,
          request: {
            subtype: "can_use_tool",
            tool_name: frame.toolName,
            input: frame.input,
            permission_suggestions: frame.options?.suggestions ?? [],
            tool_use_id: frame.options?.toolUseID,
            description: frame.options?.description,
          },
        }),
      });
      continue;
    }
    if (entry.type === "expect_outbound" && frame.type === "permission.response") {
      const { requestId, input } = permissions.at(-1);
      const allow = frame.result.behavior === "allow";
      out.push({
        ...entry,
        frame: scrub({
          type: "control_response",
          response: {
            subtype: "success",
            request_id: requestId,
            response: allow ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: DENY_MESSAGE },
          },
        }),
      });
      continue;
    }
    if (entry.type === "expect_outbound" && frame.type === "query.interrupt") {
      out.push({ ...entry, frame: { type: "control_request", request_id: "<id:interrupt>", request: { subtype: "interrupt" } } });
      out.push({ type: "emit_inbound", label: "interrupted", frame: { type: "control_response", response: { subtype: "success", request_id: "<id:interrupt>" } } });
      continue;
    }
    out.push(entry.type === "emit_inbound" ? { ...entry, frame: scrub(frame) } : entry);
  }
  return header(out, "claude-code.stream-json", path, { keyAccess: access, keyModel: model });
}

// --- ACP (JSON-RPC over stdio) ------------------------------------------------------
function acpFrame(frame, direction, ids) {
  const base = { jsonrpc: "2.0" };
  if (frame.kind === "notification") return { ...base, method: frame.method, params: frame.params };
  if (frame.kind === "request" && direction === "out") return { ...base, id: `<id:${frame.method}>`, method: frame.method, params: frame.params };
  if (frame.kind === "response" && direction === "in") return { ...base, id: `<id:${frame.method}>`, result: frame.result };
  if (frame.kind === "request" && direction === "in") {
    ids.set(frame.method, ids.size + 1);
    return { ...base, id: ids.get(frame.method), method: frame.method, params: frame.params };
  }
  return { ...base, id: ids.get(frame.method), result: frame.result };
}

function acpPrompt(params) {
  const text = params.prompt[0].text.match(/<user_request>\n([\s\S]*)\n<\/user_request>/)?.[1];
  return { ...params, prompt: [{ type: "text", text }] };
}

function acp(path) {
  const entries = upstream(path);
  const ids = new Map();
  const out = entries.map((entry) => {
    if (entry.type !== "expect_outbound" && entry.type !== "emit_inbound") return entry;
    let frame = acpFrame(entry.frame, entry.type === "expect_outbound" ? "out" : "in", ids);
    if (frame.method === "initialize" && entry.type === "expect_outbound") frame = { ...frame, params: "<any>" };
    if (frame.method === "session/prompt" && entry.type === "expect_outbound") frame = { ...frame, params: acpPrompt(frame.params) };
    return { ...entry, frame: scrub(frame) };
  });
  return header(out, "acp.jsonrpc", path, { keyAccess: "ask" });
}

/** Reconnect: the recorded simple session, then a fresh process that loads it again. */
function acpReconnect() {
  const first = acp("simple/registry_transcript.ndjson");
  const [start, ...rest] = first;
  const second = rest
    .filter((entry) => entry.type !== "runtime_exit")
    .map((entry) => {
      if (entry.frame?.method === "session/new") {
        return { ...entry, label: "session.load", frame: { ...entry.frame, id: "<id:session/load>", method: "session/load", params: { sessionId: "grok-replay-session-1", cwd: "<workspace>", mcpServers: "<any>" } } };
      }
      if (entry.label === "session.created") return { ...entry, label: "session.loaded", frame: { ...entry.frame, id: "<id:session/load>", result: {} } };
      return entry;
    });
  return [{ ...start, scenario: "reconnect", metadata: { ...start.metadata, composed: "second segment reuses the recorded frames with session/load" } }, ...rest, ...second, { type: "runtime_exit", status: "success" }];
}

// Key's own tools, called by the provider through the MCP endpoint Key passes in
// session.start: one read, a write the user approves, the same write declined, a
// destructive write (one card answers both the gate and B2), a tool the current view
// hides, a call into another workspace and one by its dotted action id. Tool names are
// action ids with `_` for `.`; the read leaves workspaceId for Key to fill in. Composed onto the recorded simple turns;
// the peer makes these calls over real loopback HTTP while the turn is running.
export const KEY_TOOL_CALLS = [
  { type: "mcp_call", label: "list", method: "tools/list", expect: { tools: ["library_source_get", "library_source_update", "library_source_delete"], hidden: ["office_document_outline"] } },
  { type: "mcp_call", label: "read", method: "tools/call", name: "library_source_get", arguments: { id: "s1" }, expect: { isError: false, contains: "Attention Is All You Need" } },
  { type: "mcp_call", label: "write approved", method: "tools/call", name: "library_source_update", arguments: { workspaceId: "w", ids: ["s1"], edit: { patch: { title: "Approved" } } }, expect: { isError: false, contains: "updated" } },
  { type: "mcp_call", label: "write declined", method: "tools/call", name: "library_source_update", arguments: { workspaceId: "w", ids: ["s1"], edit: { patch: { title: "Declined" } } }, expect: { isError: true, contains: "declined" } },
  { type: "mcp_call", label: "destructive approved", method: "tools/call", name: "library_source_delete", arguments: { workspaceId: "w", ids: ["s2"] }, expect: { isError: false, contains: "deleted" } },
  { type: "mcp_call", label: "hidden", method: "tools/call", name: "office_document_outline", arguments: { doc: 1 }, expect: { isError: true, contains: "not available in the current view" } },
  { type: "mcp_call", label: "other workspace", method: "tools/call", workspace: "other", name: "library_source_get", arguments: { workspaceId: "other", id: "s1" }, expect: { isError: true, contains: "outside this client's grant" } },
  { type: "mcp_call", label: "dotted name", method: "tools/call", name: "library.source.get", arguments: { workspaceId: "w", id: "s1" }, expect: { isError: false, contains: "Attention Is All You Need" } },
];

/** A recorded simple turn with Key's MCP endpoint expected at start and KEY_TOOL_CALLS
 *  made before the turn completes. */
function keyTools(entries, provider) {
  const [start, ...rest] = entries;
  const out = [{ ...start, scenario: "key_tools", metadata: { ...start.metadata, composed: "Key's MCP tool calls inserted into the recorded simple turn" } }];
  const finishing = { codex: (e) => e.frame?.method === "turn/completed", claude: (e) => e.frame?.type === "result", acp: (e) => e.label === "prompt.completed" }[provider];
  let inserted = false;
  for (const entry of rest) {
    if (!inserted && entry.type === "emit_inbound" && finishing(entry)) { out.push(...KEY_TOOL_CALLS); inserted = true; }
    if (provider === "codex" && entry.frame?.method === "thread/start" && entry.type === "expect_outbound") out.push({ ...entry, frame: { ...entry.frame, params: { ...entry.frame.params, config: "<mcp>" } } });
    else if (provider === "claude" && entry.type === "expect_args") out.push({ ...entry, mcpConfig: true });
    else if (provider === "acp" && entry.frame?.method === "session/new") out.push({ ...entry, frame: { ...entry.frame, params: { ...entry.frame.params, mcpServers: "<mcp>" } } });
    else out.push(entry);
  }
  if (!inserted) throw new Error(`No turn end in the ${provider} simple fixture`);
  return out;
}

const write = (name, entries) => {
  const file = join(HERE, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`);
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const scenario of ["simple", "tool_call_read_only_on_request", "turn_interrupt", "provider_thread_resume"]) {
    write(`codex/${scenario}.ndjson`, codex(`${scenario}/codex_transcript.ndjson`));
  }
  for (const [scenario, file] of [["simple", "simple"], ["tool_call_denied_write", "tool_call_denied_write"], ["tool_call_allowed", "tool_call_read_only_on_request"], ["turn_interrupt", "turn_interrupt"], ["idle_resume", "claude_idle_resume"]]) {
    write(`claude/${scenario}.ndjson`, claude(`${file}/claude_transcript.ndjson`));
  }
  for (const scenario of ["simple", "tool_call_read_only_on_request", "turn_interrupt"]) {
    write(`acp/${scenario}.ndjson`, acp(`${scenario}/registry_transcript.ndjson`));
  }
  write("acp/reconnect.ndjson", acpReconnect());
  write("codex/key_tools.ndjson", keyTools(codex("simple/codex_transcript.ndjson"), "codex"));
  write("claude/key_tools.ndjson", keyTools(claude("simple/claude_transcript.ndjson"), "claude"));
  write("acp/key_tools.ndjson", keyTools(acp("simple/registry_transcript.ndjson"), "acp"));
}
