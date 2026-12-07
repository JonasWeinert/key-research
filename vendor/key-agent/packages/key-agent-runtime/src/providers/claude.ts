// Claude Code through the user's installed `claude` CLI in its streaming JSON
// mode. Key bundles no Anthropic SDK: it writes user messages and control
// requests to the CLI's stdin and reads its stream-json events. Permission
// prompts arrive as `can_use_tool` control requests and go to Key's approvals.
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { findExecutable, INSTALL, readVersion } from "../discovery.ts";
import { failureMessage, readJsonLines, startProcess } from "../process.ts";
import { Snapshots } from "../snapshots.ts";
import type {
  AccessMode,
  ApprovalDecision,
  ApprovalKind,
  CatalogRequest,
  CommandInfo,
  EmitEvent,
  ModelInfo,
  ProviderCatalog,
  ProviderDriver,
  ProviderSession,
  ProviderStatus,
  SessionStart,
} from "../types.ts";

type Frame = Record<string, any>;

export const DENY_MESSAGE = "The user declined this action in Key.";

/** The MCP servers as Claude Code reads them from `--mcp-config`. */
export function claudeMcpConfig(start: SessionStart): Frame | null {
  if (!start.mcp?.length) return null;
  return {
    mcpServers: Object.fromEntries(
      start.mcp.map((endpoint) => [
        endpoint.name,
        { type: "http", url: endpoint.url, ...(endpoint.headers ? { headers: endpoint.headers } : {}) },
      ]),
    ),
  };
}

/** Writes the MCP config to a private file: its headers carry a bearer token, which must not
 *  appear in the process list. Returns the file and how to remove it. */
export function writeMcpConfig(config: Frame): { path: string; remove: () => void } {
  const directory = mkdtempSync(join(tmpdir(), "key-agent-mcp-"));
  const path = join(directory, "mcp.json");
  writeFileSync(path, JSON.stringify(config), { mode: 0o600, flag: "wx" });
  return { path, remove: () => rmSync(directory, { recursive: true, force: true }) };
}

const STREAM_ARGS = ["-p", "--output-format", "stream-json", "--input-format", "stream-json", "--verbose"];

export function claudeArgs(start: SessionStart, nativeId: string, mcpConfigPath?: string): string[] {
  const args = [...STREAM_ARGS, "--include-partial-messages", "--permission-prompt-tool", "stdio"];
  if (start.rewind && start.resume) {
    // Edit and resend: a fork of the conversation that ends at the turn before the
    // edited one. Rewinding to the start is a new conversation.
    if (start.rewind.checkpoint) {
      args.push("--resume", start.resume, "--fork-session", "--resume-session-at", start.rewind.checkpoint);
    }
    args.push("--session-id", nativeId);
  } else args.push(...(start.resume ? ["--resume", start.resume] : ["--session-id", nativeId]));
  if (start.model) args.push("--model", start.model);
  args.push(...accessArgs(start.access));
  if (mcpConfigPath) {
    args.push("--mcp-config", mcpConfigPath);
    // Key asks about its own tools itself (writes on its card), so Claude Code does not ask again.
    args.push("--allowedTools", ...start.mcp!.map((endpoint) => `mcp__${endpoint.name}`));
  }
  // A clean start: only Key's MCP servers and the project's settings, not the person's own
  // plugins, MCP servers and user settings.
  if (start.isolated) args.push("--strict-mcp-config", "--setting-sources", "project,local");
  if (start.systemPrompt) args.push("--append-system-prompt", start.systemPrompt);
  return args;
}

function accessArgs(access: AccessMode): string[] {
  if (access === "auto") return ["--permission-mode", "acceptEdits"];
  if (access === "full") return ["--dangerously-skip-permissions"];
  return [];
}

const EDIT_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
export function toolKind(name: string): ApprovalKind {
  if (name === "Bash") return "command";
  return EDIT_TOOLS.has(name) ? "fileChange" : "tool";
}

function toolTitle(name: string, input: Frame | undefined): string {
  if (name === "Bash" && typeof input?.command === "string") return input.command;
  if (typeof input?.file_path === "string") return `${name} ${input.file_path}`;
  return name;
}

const lines = (text: string) => (text ? text.replace(/\n$/, "").split("\n") : []);
/** A small unified diff for the diff pane, from the edit the tool proposes. */
export function toolPatch(name: string, input: Frame | undefined): { path: string; patch: string } | null {
  const path = input?.file_path;
  if (typeof path !== "string") return null;
  const header = `--- a/${path}\n+++ b/${path}\n`;
  if (name === "Write" && typeof input?.content === "string") {
    const added = lines(input.content);
    return { path, patch: `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${added.length} @@\n${added.map((l) => `+${l}`).join("\n")}\n` };
  }
  const edits: Frame[] = name === "MultiEdit" ? (input?.edits ?? []) : name === "Edit" ? [input ?? {}] : [];
  const hunks = edits
    .filter((edit) => typeof edit.old_string === "string" && typeof edit.new_string === "string")
    .map((edit) => {
      const before = lines(edit.old_string);
      const after = lines(edit.new_string);
      return `@@ -1,${before.length} +1,${after.length} @@\n${[...before.map((l) => `-${l}`), ...after.map((l) => `+${l}`)].join("\n")}\n`;
    });
  return hunks.length ? { path, patch: header + hunks.join("") } : null;
}

/** The tools whose writes Key keeps a copy before (Claude Code's PreToolUse hook). */
export const SNAPSHOT_HOOK = "key-snapshot";
export const claudeHooks = (snapshots: boolean) =>
  snapshots ? { PreToolUse: [{ matcher: [...EDIT_TOOLS].join("|"), hookCallbackIds: [SNAPSHOT_HOOK] }] } : null;
const editedPath = (input: Frame | undefined): string | null =>
  typeof input?.file_path === "string" ? input.file_path : typeof input?.notebook_path === "string" ? input.notebook_path : null;

/** Claude Code's model and command lists from its `initialize` answer. */
export function claudeCatalog(response: Frame): { models: ModelInfo[]; commands: CommandInfo[] } {
  const models: ModelInfo[] = (Array.isArray(response.models) ? response.models : [])
    .filter((model: Frame) => typeof model?.value === "string" && model.value)
    .map((model: Frame) => ({
      id: model.value,
      label: typeof model.displayName === "string" && model.displayName ? model.displayName : model.value,
      description: typeof model.description === "string" && model.description ? model.description : null,
      isDefault: model.value === "default",
    }));
  const commands: CommandInfo[] = (Array.isArray(response.commands) ? response.commands : [])
    .filter((command: Frame) => typeof command?.name === "string" && command.name)
    .map((command: Frame) => ({
      name: String(command.name).replace(/^\//, ""),
      description: typeof command.description === "string" && command.description ? command.description : null,
      hint: typeof command.argumentHint === "string" && command.argumentHint ? command.argumentHint : null,
    }));
  return { models, commands };
}

function resultText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("") || null;
  }
  return null;
}

export function claudeDriver(options: { executable?: () => string | null } = {}): ProviderDriver {
  const locate = options.executable ?? (() => findExecutable("claude"));
  return {
    id: "claude",
    label: "Claude Code",
    async detect(): Promise<ProviderStatus> {
      const path = locate();
      const version = path ? await readVersion(path) : null;
      return {
        id: "claude",
        label: "Claude Code",
        available: Boolean(path && version),
        path,
        version,
        install: path ? null : INSTALL.claude,
        problem: path && !version ? "claude did not report a version" : null,
      };
    },
    async catalog(request: CatalogRequest): Promise<ProviderCatalog> {
      const executable = locate();
      if (!executable) throw new Error("Claude Code is not installed");
      // Its `initialize` answer lists the models and commands; no conversation starts.
      const agent = startProcess(executable, STREAM_ARGS, request.cwd);
      const requestId = randomUUID();
      try {
        const response = await new Promise<Frame>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("Claude Code did not list its models in time")), 30_000);
          readJsonLines(agent.child.stdout, (frame) => {
            const answer = frame.type === "control_response" ? ((frame.response ?? {}) as Frame) : null;
            if (answer?.request_id !== requestId) return;
            clearTimeout(timer);
            if (answer.subtype === "success") resolve(answer.response ?? {});
            else reject(new Error(String(answer.error ?? "Claude Code refused the request")));
          });
          void agent.exited.then((exit) => {
            clearTimeout(timer);
            reject(new Error(failureMessage(agent, exit) ?? "Claude Code stopped before it listed its models"));
          });
          agent.child.stdin.write(`${JSON.stringify({ type: "control_request", request_id: requestId, request: { subtype: "initialize", hooks: null } })}\n`);
        });
        return { provider: "claude", rewind: true, ...claudeCatalog(response) };
      } finally {
        await agent.stop();
      }
    },
    async start(start: SessionStart, emit: EmitEvent): Promise<ProviderSession> {
      const executable = locate();
      if (!executable) throw new Error("Claude Code is not installed");
      const { sessionId } = start;
      // A rewind forks the conversation under a new id.
      const nativeId = start.rewind ? randomUUID() : (start.resume ?? randomUUID());
      const snapshots = new Snapshots(start.snapshots, sessionId, start.cwd, emit);
      let checkpoint: string | null = null;
      const mcpConfig = claudeMcpConfig(start);
      const mcpFile = mcpConfig ? writeMcpConfig(mcpConfig) : null;
      // A Key tool call can wait on the person's approval card: give MCP calls an hour, not
      // Claude Code's minute (the call is still stopped when the turn is).
      const agent = startProcess(executable, claudeArgs(start, nativeId, mcpFile?.path), start.cwd, { MCP_TOOL_TIMEOUT: process.env.MCP_TOOL_TIMEOUT ?? "3600000" });
      // Claude Code reads the file at startup; it is removed once the CLI has exited.
      void agent.exited.finally(() => mcpFile?.remove());
      const controls = new Map<string, { resolve: (value: Frame) => void; reject: (error: Error) => void }>();
      const approvals = new Map<string, (decision: ApprovalDecision) => void>();
      const declined = new Set<string>();
      const completed = new Map<string, string>();
      let turn: { id: string; interrupted: boolean } | null = null;
      let turns = 0;
      let ended = false;

      const write = (frame: Frame) => {
        if (!agent.child.stdin.writableEnded) agent.child.stdin.write(`${JSON.stringify(frame)}\n`);
      };
      const control = (request: Frame) =>
        new Promise<Frame>((resolve, reject) => {
          const requestId = randomUUID();
          controls.set(requestId, { resolve, reject });
          write({ type: "control_request", request_id: requestId, request });
        });
      const finishTurn = (status: "completed" | "interrupted" | "failed", error: string | null, tokens: number | null = null) => {
        if (!turn) return;
        const { id } = turn;
        turn = null;
        emit({ type: "turn.completed", sessionId, turnId: id, status, error, checkpoint, tokens });
      };

      const onControlRequest = (frame: Frame) => {
        const requestId = String(frame.request_id);
        const request = frame.request ?? {};
        if (request.subtype === "hook_callback") {
          // Before Claude Code writes a file: keep its contents for a revert.
          const input = (request.input ?? {}) as Frame;
          const path = editedPath(input.tool_input);
          const itemId = typeof request.tool_use_id === "string" ? request.tool_use_id : typeof input.tool_use_id === "string" ? input.tool_use_id : null;
          if (request.callback_id === SNAPSHOT_HOOK && path && itemId) snapshots.take(itemId, path);
          write({ type: "control_response", response: { subtype: "success", request_id: requestId, response: {} } });
          return;
        }
        if (request.subtype !== "can_use_tool") {
          write({ type: "control_response", response: { subtype: "error", request_id: requestId, error: `Key does not handle ${request.subtype}` } });
          return;
        }
        const name = String(request.tool_name ?? "tool");
        const input = request.input as Frame | undefined;
        const toolUseId = typeof request.tool_use_id === "string" ? request.tool_use_id : null;
        approvals.set(requestId, (decision) => {
          approvals.delete(requestId);
          if (decision === "deny" && toolUseId) declined.add(toolUseId);
          emit({ type: "approval.resolved", sessionId, requestId, decision });
          write({
            type: "control_response",
            response: {
              subtype: "success",
              request_id: requestId,
              response:
                decision === "allow"
                  ? { behavior: "allow", updatedInput: input ?? {} }
                  : { behavior: "deny", message: DENY_MESSAGE },
            },
          });
        });
        emit({
          type: "approval.requested",
          sessionId,
          requestId,
          kind: toolKind(name),
          title: toolTitle(name, input),
          detail: typeof request.description === "string" ? request.description : null,
          cwd: start.cwd,
        });
      };

      const onAssistant = (frame: Frame) => {
        if (frame.parent_tool_use_id) return;
        const message = frame.message ?? {};
        const turnId = turn?.id ?? "";
        if (typeof frame.uuid === "string") checkpoint = frame.uuid;
        for (const block of message.content ?? []) {
          if (block.type === "text" && block.text) {
            const text = (completed.get(message.id) ?? "") + block.text;
            completed.set(message.id, text);
            emit({ type: "message.completed", sessionId, turnId, itemId: message.id, text });
          } else if (block.type === "tool_use") {
            // The hook keeps the copy; this covers a CLI without hook callbacks.
            const path = EDIT_TOOLS.has(block.name) ? editedPath(block.input) : null;
            if (path && snapshots.enabled) snapshots.take(block.id, path);
            emit({ type: "tool.started", sessionId, turnId, itemId: block.id, kind: toolKind(block.name), title: toolTitle(block.name, block.input), detail: null });
            const patch = toolPatch(block.name, block.input);
            if (patch) emit({ type: "diff", sessionId, itemId: block.id, ...patch });
          }
        }
      };

      const onUser = (frame: Frame) => {
        if (frame.parent_tool_use_id) return;
        for (const block of frame.message?.content ?? []) {
          if (block?.type !== "tool_result") continue;
          const status = declined.has(block.tool_use_id) ? "declined" : block.is_error ? "failed" : "completed";
          emit({ type: "tool.completed", sessionId, itemId: block.tool_use_id, status, output: resultText(block.content) });
        }
      };

      const streamItems = new Map<number, string>();
      const onStreamEvent = (frame: Frame) => {
        if (frame.parent_tool_use_id || !turn) return;
        const event = frame.event ?? {};
        if (event.type === "message_start") streamItems.set(-1, event.message?.id ?? "");
        if (event.type !== "content_block_delta") return;
        const itemId = streamItems.get(-1) ?? "";
        if (event.delta?.type === "text_delta") {
          emit({ type: "message.delta", sessionId, turnId: turn.id, itemId, text: event.delta.text });
        } else if (event.delta?.type === "thinking_delta" && event.delta.thinking) {
          emit({ type: "reasoning.delta", sessionId, turnId: turn.id, itemId: `${itemId}:thinking`, text: event.delta.thinking });
        }
      };

      readJsonLines(agent.child.stdout, (frame) => {
        switch (frame.type) {
          case "control_response": {
            const response: Frame = frame.response ?? {};
            const pending = controls.get(String(response.request_id));
            if (!pending) return;
            controls.delete(String(response.request_id));
            if (response.subtype === "success") pending.resolve(response.response ?? {});
            else pending.reject(new Error(String(response.error ?? "Claude Code refused the request")));
            return;
          }
          case "control_request":
            return onControlRequest(frame);
          case "control_cancel_request": {
            const resolve = approvals.get(String(frame.request_id));
            if (resolve) {
              approvals.delete(String(frame.request_id));
              emit({ type: "approval.resolved", sessionId, requestId: String(frame.request_id), decision: "deny" });
            }
            return;
          }
          case "stream_event":
            return onStreamEvent(frame);
          case "assistant":
            return onAssistant(frame);
          case "user":
            return onUser(frame);
          case "result": {
            const usage = (frame.usage ?? {}) as Record<string, unknown>;
            const count = (key: string) => (typeof usage[key] === "number" ? (usage[key] as number) : 0);
            // Fresh tokens only: cache reads are counted again on every step of a turn, so adding
            // them makes a short turn look like hundreds of thousands of tokens.
            const tokens = count("input_tokens") + count("output_tokens") + count("cache_creation_input_tokens") || null;
            if (turn?.interrupted) return finishTurn("interrupted", null, tokens);
            const failed = frame.is_error === true || frame.subtype !== "success";
            const error = failed ? (resultText(frame.result) ?? ((frame.errors ?? []) as string[]).join("\n") ?? String(frame.subtype)) : null;
            return finishTurn(failed ? "failed" : "completed", error || null, tokens);
          }
        }
      });

      void agent.exited.then((exit) => {
        if (ended) return;
        ended = true;
        const error = failureMessage(agent, exit);
        for (const pending of controls.values()) pending.reject(new Error(error ?? "Claude Code stopped"));
        controls.clear();
        approvals.clear();
        finishTurn("failed", error);
        emit({ type: "session.exited", sessionId, error });
      });

      let initialized: Frame;
      try {
        initialized = await Promise.race([
          control({ subtype: "initialize", hooks: claudeHooks(snapshots.enabled) }),
          agent.exited.then((exit): never => {
            throw new Error(failureMessage(agent, exit) ?? "Claude Code stopped before it was ready");
          }),
        ]);
      } catch (error) {
        ended = true;
        await agent.stop();
        throw error;
      }
      emit({ type: "session.ready", sessionId, provider: "claude", nativeId, model: start.model ?? null });
      const catalog = claudeCatalog(initialized);
      emit({ type: "session.catalog", sessionId, models: catalog.models.length ? catalog.models : null, commands: catalog.commands });

      return {
        nativeId,
        async send(text) {
          if (turn) throw new Error("A turn is already running");
          if (ended) throw new Error("Claude Code has stopped");
          turns += 1;
          turn = { id: `${nativeId}:${turns}`, interrupted: false };
          completed.clear();
          emit({ type: "turn.started", sessionId, turnId: turn.id });
          write({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
          return { turnId: turn.id };
        },
        async interrupt() {
          if (!turn) return;
          turn.interrupted = true;
          for (const [requestId, resolve] of approvals) {
            approvals.delete(requestId);
            resolve("deny");
          }
          await control({ subtype: "interrupt" });
          finishTurn("interrupted", null);
        },
        async respond(requestId, decision) {
          const resolve = approvals.get(requestId);
          if (!resolve) throw new Error("That approval is no longer pending");
          resolve(decision);
        },
        async stop() {
          ended = true;
          for (const resolve of approvals.values()) resolve("deny");
          await agent.stop();
        },
      };
    },
  };
}
