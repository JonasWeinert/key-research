// Codex through the user's `codex app-server`, spoken with the upstream
// effect-codex-app-server client and its generated schemas.
import * as Effect from "effect/Effect";

import * as CodexClient from "../../../effect-codex-app-server/src/client.ts";
import * as CodexError from "../../../effect-codex-app-server/src/errors.ts";
import { findExecutable, INSTALL, readVersion } from "../discovery.ts";
import { errorText, makeScope } from "../effect.ts";
import { failureMessage, processStdio, startProcess } from "../process.ts";
import type {
  AccessMode,
  ApprovalDecision,
  EmitEvent,
  ProviderDriver,
  ProviderSession,
  ProviderStatus,
  SessionStart,
  TurnStatus,
} from "../types.ts";
import { RUNTIME_VERSION } from "../version.ts";

type Payload = Record<string, any>;

export function codexPolicy(access: AccessMode) {
  switch (access) {
    case "ask":
      return { approvalPolicy: "on-request", sandboxPolicy: { type: "readOnly", networkAccess: false } };
    case "auto":
      return {
        approvalPolicy: "on-request",
        sandboxPolicy: { type: "workspaceWrite", writableRoots: [], networkAccess: false },
      };
    case "full":
      return { approvalPolicy: "never", sandboxPolicy: { type: "dangerFullAccess" } };
  }
}

export function codexMcpConfig(start: SessionStart): Payload | undefined {
  if (!start.mcp?.length) return undefined;
  const config: Payload = {};
  for (const endpoint of start.mcp) {
    config[`mcp_servers.${endpoint.name}`] = {
      url: endpoint.url,
      ...(endpoint.headers ? { http_headers: endpoint.headers } : {}),
    };
  }
  return config;
}

const turnStatus = (status: unknown): TurnStatus =>
  status === "completed" ? "completed" : status === "interrupted" ? "interrupted" : "failed";

export function codexDriver(options: { executable?: () => string | null } = {}): ProviderDriver {
  const locate = options.executable ?? (() => findExecutable("codex"));
  return {
    id: "codex",
    label: "Codex",
    async detect(): Promise<ProviderStatus> {
      const path = locate();
      const version = path ? await readVersion(path) : null;
      return {
        id: "codex",
        label: "Codex",
        available: Boolean(path && version),
        path,
        version,
        install: path ? null : INSTALL.codex,
        problem: path && !version ? "codex did not report a version" : null,
      };
    },
    async start(start: SessionStart, emit: EmitEvent): Promise<ProviderSession> {
      const executable = locate();
      if (!executable) throw new Error("Codex is not installed");
      const agent = startProcess(executable, ["app-server"], start.cwd);
      const scope = makeScope();
      const { sessionId } = start;
      const approvals = new Map<string, (decision: ApprovalDecision) => void>();
      let threadId = "";
      let activeTurn: string | null = null;
      let lastError: string | null = null;
      // The thread's token total (Codex reports it as it goes) and where this turn started.
      let threadTokens = 0;
      let turnStartTokens = 0;
      let ended = false;
      const fail = (error: unknown): never => {
        throw new Error(failureMessage(agent, null) ?? errorText(error));
      };

      const client = await scope.run(CodexClient.make(processStdio(agent))).catch(fail);
      const request = <A>(method: string, params: unknown) =>
        scope.run(client.request(method as never, params as never) as Effect.Effect<A, unknown>);

      const on = (method: string, handler: (payload: Payload) => void) =>
        scope.run(
          client.handleServerNotification(method as never, ((payload: Payload) =>
            Effect.sync(() => {
              if (!payload.threadId || payload.threadId === threadId) handler(payload);
            })) as never),
        );
      const approval = (method: string, kind: "command" | "fileChange") =>
        scope.run(
          client.handleServerRequest(method as never, ((payload: Payload) =>
            Effect.callback<Payload>((resume) => {
              const requestId = `${kind}:${payload.itemId}`;
              approvals.set(requestId, (decision) => {
                approvals.delete(requestId);
                emit({ type: "approval.resolved", sessionId, requestId, decision });
                resume(Effect.succeed({ decision: decision === "allow" ? "accept" : "decline" }));
              });
              emit({
                type: "approval.requested",
                sessionId,
                requestId,
                kind,
                title: kind === "command" ? String(payload.command ?? "Run a command") : "Edit files",
                detail: typeof payload.reason === "string" ? payload.reason : null,
                cwd: typeof payload.cwd === "string" ? payload.cwd : null,
              });
            })) as never),
        );

      await Promise.all([
        on("thread/tokenUsage/updated", (p) => {
          const total = Number(p.tokenUsage?.total?.totalTokens);
          if (Number.isFinite(total)) threadTokens = total;
        }),
        on("turn/started", (p) => {
          turnStartTokens = threadTokens;
          activeTurn = p.turn.id;
          emit({ type: "turn.started", sessionId, turnId: p.turn.id });
        }),
        on("item/agentMessage/delta", (p) =>
          emit({ type: "message.delta", sessionId, turnId: p.turnId, itemId: p.itemId, text: p.delta }),
        ),
        on("item/reasoning/summaryTextDelta", (p) =>
          emit({ type: "reasoning.delta", sessionId, turnId: p.turnId, itemId: p.itemId, text: p.delta }),
        ),
        on("item/commandExecution/outputDelta", (p) =>
          emit({ type: "tool.output", sessionId, itemId: p.itemId, text: p.delta }),
        ),
        on("item/started", (p) => {
          const item = p.item;
          if (item.type === "commandExecution") {
            emit({ type: "tool.started", sessionId, turnId: p.turnId, itemId: item.id, kind: "command", title: item.command, detail: item.cwd ?? null });
          } else if (item.type === "fileChange") {
            const paths = (item.changes ?? []).map((change: Payload) => change.path).join(", ");
            emit({ type: "tool.started", sessionId, turnId: p.turnId, itemId: item.id, kind: "fileChange", title: "Edit files", detail: paths || null });
          } else if (item.type === "mcpToolCall") {
            emit({ type: "tool.started", sessionId, turnId: p.turnId, itemId: item.id, kind: "tool", title: `${item.server}.${item.tool}`, detail: null });
          }
        }),
        on("item/completed", (p) => {
          const item = p.item;
          if (item.type === "agentMessage") {
            emit({ type: "message.completed", sessionId, turnId: p.turnId, itemId: item.id, text: item.text });
          } else if (item.type === "commandExecution" || item.type === "fileChange" || item.type === "mcpToolCall") {
            if (item.type === "fileChange") {
              for (const change of item.changes ?? []) {
                emit({ type: "diff", sessionId, itemId: item.id, path: change.path, patch: change.diff });
              }
            }
            const status = item.status === "completed" ? "completed" : item.status === "declined" ? "declined" : "failed";
            emit({ type: "tool.completed", sessionId, itemId: item.id, status, output: item.aggregatedOutput ?? null });
          }
        }),
        on("error", (p) => {
          lastError = p.error?.message ?? "Codex reported an error";
        }),
        on("turn/completed", (p) => {
          activeTurn = null;
          const status = turnStatus(p.turn.status);
          const error = p.turn.error?.message ?? (status === "failed" ? lastError : null);
          lastError = null;
          const tokens = threadTokens > turnStartTokens ? threadTokens - turnStartTokens : null;
          turnStartTokens = threadTokens;
          emit({ type: "turn.completed", sessionId, turnId: p.turn.id, status, error, tokens });
        }),
        approval("item/commandExecution/requestApproval", "command"),
        approval("item/fileChange/requestApproval", "fileChange"),
        scope.run(
          client.handleUnknownServerRequest((method) =>
            Effect.fail(CodexError.CodexAppServerRequestError.methodNotFound(method) as never),
          ),
        ),
      ]);

      void agent.exited.then((exit) => {
        if (ended) return;
        ended = true;
        for (const resolve of approvals.values()) resolve("deny");
        emit({ type: "session.exited", sessionId, error: failureMessage(agent, exit) });
        void scope.close();
      });

      try {
        await request("initialize", {
          clientInfo: { name: "key-agent", title: "Key", version: RUNTIME_VERSION },
          capabilities: { experimentalApi: true },
        });
        await scope.run(client.notify("initialized" as never, undefined as never));
        const config = codexMcpConfig(start);
        const opened = await request<Payload>(start.resume ? "thread/resume" : "thread/start", {
          ...(start.resume ? { threadId: start.resume, excludeTurns: true } : {}),
          cwd: start.cwd,
          ...(start.model ? { model: start.model } : {}),
          ...(config ? { config } : {}),
        });
        threadId = opened.thread.id;
        emit({ type: "session.ready", sessionId, provider: "codex", nativeId: threadId, model: opened.model ?? start.model ?? null });
      } catch (error) {
        ended = true;
        await agent.stop();
        await scope.close();
        fail(error);
      }

      return {
        nativeId: threadId,
        async send(text) {
          if (activeTurn) throw new Error("A turn is already running");
          const result = await request<Payload>("turn/start", {
            threadId,
            input: [{ type: "text", text }],
            cwd: start.cwd,
            ...codexPolicy(start.access),
            approvalsReviewer: "user",
            summary: "auto",
            ...(start.model ? { model: start.model, collaborationMode: { mode: "default", settings: { model: start.model } } } : {}),
          }).catch(fail);
          activeTurn = result.turn.id;
          return { turnId: result.turn.id };
        },
        async interrupt() {
          if (!activeTurn) return;
          await request("turn/interrupt", { threadId, turnId: activeTurn }).catch(fail);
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
          await scope.close();
        },
      };
    },
  };
}
