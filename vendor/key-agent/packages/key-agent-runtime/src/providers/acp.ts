// Any Agent Client Protocol agent the user configures, spoken with the upstream
// effect-acp client (it negotiates ACP v1 or v2).
import * as Effect from "effect/Effect";

import * as AcpClient from "../../../effect-acp/src/client.ts";
import { findExecutable, INSTALL } from "../discovery.ts";
import { errorText, makeScope } from "../effect.ts";
import { failureMessage, processStdio, startProcess } from "../process.ts";
import type {
  ApprovalDecision,
  ApprovalKind,
  EmitEvent,
  ProviderDriver,
  ProviderSession,
  ProviderStatus,
  SessionStart,
} from "../types.ts";
import { RUNTIME_VERSION } from "../version.ts";

type Payload = Record<string, any>;

const kindOf = (kind: unknown): ApprovalKind =>
  kind === "execute" ? "command" : kind === "edit" || kind === "delete" || kind === "move" ? "fileChange" : "tool";

function contentText(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  const text = content
    .map((part: Payload) => (part?.type === "content" && part.content?.type === "text" ? part.content.text : ""))
    .join("");
  return text || null;
}

function diffPatch(path: string, oldText: string | null | undefined, newText: string): string {
  const before = oldText ? oldText.replace(/\n$/, "").split("\n") : [];
  const after = newText.replace(/\n$/, "").split("\n");
  return `--- ${oldText == null ? "/dev/null" : `a/${path}`}\n+++ b/${path}\n@@ -1,${before.length} +1,${after.length} @@\n${[
    ...before.map((line) => `-${line}`),
    ...after.map((line) => `+${line}`),
  ].join("\n")}\n`;
}

export function acpMcpServers(start: SessionStart) {
  return (start.mcp ?? []).map((endpoint) => ({
    type: "http",
    name: endpoint.name,
    url: endpoint.url,
    headers: Object.entries(endpoint.headers ?? {}).map(([name, value]) => ({ name, value })),
  }));
}

export function acpDriver(): ProviderDriver {
  return {
    id: "acp",
    label: "ACP agent",
    async detect(): Promise<ProviderStatus> {
      return { id: "acp", label: "ACP agent", available: true, path: null, version: null, install: INSTALL.acp, problem: null };
    },
    async start(start: SessionStart, emit: EmitEvent): Promise<ProviderSession> {
      const [command, ...args] = start.command ?? [];
      if (!command) throw new Error("Choose the command that starts the ACP agent");
      const executable = command.includes("/") ? command : findExecutable(command);
      if (!executable) throw new Error(`${command} is not installed`);
      const agent = startProcess(executable, args, start.cwd);
      const scope = makeScope();
      const { sessionId } = start;
      const approvals = new Map<string, (decision: ApprovalDecision) => void>();
      let nativeId = "";
      let turn: { id: string; cancelled: boolean } | null = null;
      let turns = 0;
      let ended = false;
      const fail = (error: unknown): never => {
        throw new Error(failureMessage(agent, null) ?? errorText(error));
      };

      const acp = await scope.run(AcpClient.make(processStdio(agent) as never)).catch(fail);
      const run = <A>(effect: Effect.Effect<A, unknown, any>) => scope.run(effect as Effect.Effect<A, unknown>);

      const messages = new Map<string, string>();
      await run(
        acp.handleSessionUpdate((notification: Payload) =>
          Effect.sync(() => {
            if (notification.sessionId !== nativeId || !turn) return;
            const update = notification.update ?? {};
            const turnId = turn.id;
            switch (update.sessionUpdate) {
              case "agent_message_chunk":
              case "agent_thought_chunk": {
                const text = update.content?.type === "text" ? update.content.text : "";
                if (!text) return;
                const itemId = update.messageId ?? `${turnId}:${update.sessionUpdate === "agent_message_chunk" ? "message" : "thought"}`;
                if (update.sessionUpdate === "agent_thought_chunk") {
                  emit({ type: "reasoning.delta", sessionId, turnId, itemId, text });
                  return;
                }
                messages.set(itemId, (messages.get(itemId) ?? "") + text);
                emit({ type: "message.delta", sessionId, turnId, itemId, text });
                return;
              }
              case "tool_call": {
                emit({ type: "tool.started", sessionId, turnId, itemId: update.toolCallId, kind: kindOf(update.kind), title: update.title ?? "Tool", detail: contentText(update.content) });
                for (const part of update.content ?? []) {
                  if (part?.type === "diff") emit({ type: "diff", sessionId, itemId: update.toolCallId, path: part.path, patch: diffPatch(part.path, part.oldText, part.newText) });
                }
                return;
              }
              case "tool_call_update": {
                for (const part of update.content ?? []) {
                  if (part?.type === "diff") emit({ type: "diff", sessionId, itemId: update.toolCallId, path: part.path, patch: diffPatch(part.path, part.oldText, part.newText) });
                }
                if (update.status === "completed" || update.status === "failed") {
                  const raw = update.rawOutput;
                  const output = contentText(update.content) ?? (typeof raw === "string" ? raw : raw?.stdout ?? null);
                  emit({ type: "tool.completed", sessionId, itemId: update.toolCallId, status: update.status, output });
                }
                return;
              }
            }
          }),
        ),
      );
      await run(
        acp.handleRequestPermission((request: Payload) =>
          Effect.callback<Payload>((resume) => {
            const tool = request.toolCall ?? {};
            const requestId = `permission:${tool.toolCallId ?? approvals.size}`;
            const options: Payload[] = request.options ?? [];
            const pick = (kinds: string[]) => kinds.map((kind) => options.find((o) => o.kind === kind)).find(Boolean);
            approvals.set(requestId, (decision) => {
              approvals.delete(requestId);
              emit({ type: "approval.resolved", sessionId, requestId, decision });
              const option = decision === "allow" ? pick(["allow_once", "allow_always"]) : pick(["reject_once", "reject_always"]);
              resume(Effect.succeed({ outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } }));
            });
            emit({ type: "approval.requested", sessionId, requestId, kind: kindOf(tool.kind), title: tool.title ?? "Allow this action?", detail: contentText(tool.content), cwd: start.cwd });
          }) as never,
        ),
      );

      void agent.exited.then((exit) => {
        if (ended) return;
        ended = true;
        for (const resolve of approvals.values()) resolve("deny");
        const error = failureMessage(agent, exit);
        if (turn) emit({ type: "turn.completed", sessionId, turnId: turn.id, status: "failed", error });
        turn = null;
        emit({ type: "session.exited", sessionId, error });
        void scope.close();
      });

      try {
        const init = await run<Payload>(
          acp.agent.initialize({
            protocolVersion: 2,
            clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
            clientInfo: { name: "key-agent", title: "Key", version: RUNTIME_VERSION },
          } as never),
        );
        const mcpServers = acpMcpServers(start);
        if (start.resume && init.agentCapabilities?.loadSession) {
          await run(acp.agent.loadSession({ sessionId: start.resume, cwd: start.cwd, mcpServers } as never));
          nativeId = start.resume;
        } else {
          const created = await run<Payload>(acp.agent.createSession({ cwd: start.cwd, mcpServers } as never));
          nativeId = created.sessionId;
        }
        emit({ type: "session.ready", sessionId, provider: "acp", nativeId, model: start.model ?? null });
      } catch (error) {
        ended = true;
        await agent.stop();
        await scope.close();
        fail(error);
      }

      return {
        get nativeId() {
          return nativeId;
        },
        async send(text) {
          if (turn) throw new Error("A turn is already running");
          turns += 1;
          const current = { id: `${nativeId}:${turns}`, cancelled: false };
          turn = current;
          messages.clear();
          emit({ type: "turn.started", sessionId, turnId: current.id });
          run<Payload>(acp.agent.prompt({ sessionId: nativeId, prompt: [{ type: "text", text }] } as never)).then(
            (response) => {
              if (turn !== current) return;
              turn = null;
              for (const [itemId, message] of messages) emit({ type: "message.completed", sessionId, turnId: current.id, itemId, text: message });
              const cancelled = current.cancelled || response.stopReason === "cancelled";
              const refused = response.stopReason === "refusal";
              emit({ type: "turn.completed", sessionId, turnId: current.id, status: cancelled ? "interrupted" : refused ? "failed" : "completed", error: refused ? "The agent declined to continue." : null });
            },
            (error) => {
              if (turn !== current) return;
              turn = null;
              emit({ type: "turn.completed", sessionId, turnId: current.id, status: current.cancelled ? "interrupted" : "failed", error: current.cancelled ? null : failureMessage(agent, errorText(error)) });
            },
          );
          return { turnId: current.id };
        },
        async interrupt() {
          if (!turn) return;
          turn.cancelled = true;
          for (const resolve of [...approvals.values()]) resolve("deny");
          await run(acp.agent.cancel({ sessionId: nativeId } as never)).catch(fail);
        },
        async respond(requestId, decision) {
          const resolve = approvals.get(requestId);
          if (!resolve) throw new Error("That approval is no longer pending");
          resolve(decision);
        },
        async stop() {
          ended = true;
          for (const resolve of [...approvals.values()]) resolve("deny");
          await agent.stop();
          await scope.close();
        },
      };
    },
  };
}
