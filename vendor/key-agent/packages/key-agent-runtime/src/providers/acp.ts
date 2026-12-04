// Any Agent Client Protocol agent the user configures, spoken with the upstream
// effect-acp client (it negotiates ACP v1 or v2).
import * as Effect from "effect/Effect";

import * as AcpClient from "../../../effect-acp/src/client.ts";
import { findExecutable, INSTALL } from "../discovery.ts";
import { errorText, makeScope } from "../effect.ts";
import { failureMessage, processStdio, startProcess } from "../process.ts";
import { Snapshots } from "../snapshots.ts";
import type {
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

/** The agent's model selector (a config option in the "model" category), as a model list. */
export function acpModels(configOptions: unknown): { configId: string; models: ModelInfo[] } | null {
  if (!Array.isArray(configOptions)) return null;
  const option = configOptions.find((entry: Payload) => entry?.category === "model" && entry?.type === "select");
  if (!option) return null;
  const flat: Payload[] = (option.options ?? []).flatMap((entry: Payload) => (Array.isArray(entry?.options) ? entry.options : [entry]));
  return {
    configId: String(option.configId),
    models: flat
      .filter((entry) => typeof entry?.value === "string")
      .map((entry) => ({
        id: entry.value,
        label: typeof entry.name === "string" && entry.name ? entry.name : entry.value,
        description: typeof entry.description === "string" && entry.description ? entry.description : null,
        isDefault: entry.value === option.currentValue,
      })),
  };
}

export const acpCommands = (commands: unknown): CommandInfo[] =>
  (Array.isArray(commands) ? commands : [])
    .filter((command: Payload) => typeof command?.name === "string" && command.name)
    .map((command: Payload) => ({
      name: String(command.name).replace(/^\//, ""),
      description: typeof command.description === "string" && command.description ? command.description : null,
      hint: typeof command.input?.hint === "string" && command.input.hint ? command.input.hint : null,
    }));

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
    async catalog(request: CatalogRequest): Promise<ProviderCatalog> {
      const [command, ...args] = request.command ?? [];
      if (!command) return { provider: "acp", models: [], commands: [], rewind: false };
      const executable = command.includes("/") ? command : findExecutable(command);
      if (!executable) throw new Error(`${command} is not installed`);
      const agent = startProcess(executable, args, request.cwd);
      const scope = makeScope();
      try {
        const acp = await scope.run(AcpClient.make(processStdio(agent) as never));
        const run = <A>(effect: Effect.Effect<A, unknown, any>) =>
          Promise.race([
            scope.run(effect as Effect.Effect<A, unknown>),
            agent.exited.then((exit): never => {
              throw new Error(failureMessage(agent, exit) ?? "The agent stopped before it listed its models");
            }),
          ]);
        let commands: CommandInfo[] = [];
        let listed: () => void = () => {};
        const arrived = new Promise<void>((resolve) => (listed = resolve));
        await run(
          acp.handleSessionUpdate((notification: Payload) =>
            Effect.sync(() => {
              if (notification.update?.sessionUpdate !== "available_commands_update") return;
              commands = acpCommands(notification.update.availableCommands);
              listed();
            }),
          ),
        );
        await run(acp.agent.initialize({ protocolVersion: 2, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "key-agent", title: "Key", version: RUNTIME_VERSION } } as never));
        const created = await run<Payload>(acp.agent.createSession({ cwd: request.cwd, mcpServers: [] } as never));
        // Agents announce their commands just after the session opens, if at all.
        await Promise.race([arrived, new Promise((resolve) => setTimeout(resolve, 1500))]);
        return { provider: "acp", models: acpModels(created.configOptions)?.models ?? [], commands, rewind: false };
      } catch (error) {
        throw new Error(failureMessage(agent, null) ?? errorText(error));
      } finally {
        await agent.stop();
        await scope.close();
      }
    },
    async start(start: SessionStart, emit: EmitEvent): Promise<ProviderSession> {
      const [command, ...args] = start.command ?? [];
      if (!command) throw new Error("Choose the command that starts the ACP agent");
      // ACP has no way to end a conversation at an earlier turn.
      if (start.rewind) throw new Error("This agent can't rewind its conversation");
      const executable = command.includes("/") ? command : findExecutable(command);
      if (!executable) throw new Error(`${command} is not installed`);
      const agent = startProcess(executable, args, start.cwd);
      const scope = makeScope();
      const { sessionId } = start;
      const snapshots = new Snapshots(start.snapshots, sessionId, start.cwd, emit);
      let models: ModelInfo[] | null = null;
      const keepDiffs = (toolCallId: string, content: unknown) => {
        for (const part of Array.isArray(content) ? content : []) {
          // The agent reports each file's text before its change: that is the copy to keep.
          if (part?.type === "diff" && typeof part.path === "string") snapshots.take(toolCallId, part.path, part.oldText ?? null);
        }
      };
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
            if (notification.sessionId !== nativeId) return;
            const update = notification.update ?? {};
            if (update.sessionUpdate === "available_commands_update") {
              emit({ type: "session.catalog", sessionId, models, commands: acpCommands(update.availableCommands) });
              return;
            }
            if (!turn) return;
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
                keepDiffs(update.toolCallId, update.content);
                emit({ type: "tool.started", sessionId, turnId, itemId: update.toolCallId, kind: kindOf(update.kind), title: update.title ?? "Tool", detail: contentText(update.content) });
                for (const part of update.content ?? []) {
                  if (part?.type === "diff") emit({ type: "diff", sessionId, itemId: update.toolCallId, path: part.path, patch: diffPatch(part.path, part.oldText, part.newText) });
                }
                return;
              }
              case "tool_call_update": {
                keepDiffs(update.toolCallId, update.content);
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
          const selector = acpModels(created.configOptions);
          models = selector?.models ?? null;
          // The model the user chose in Key, when the agent offers a model selector.
          if (selector && start.model && start.model !== selector.models.find((m) => m.isDefault)?.id && selector.models.some((m) => m.id === start.model)) {
            await run(acp.agent.setSessionConfigOption({ sessionId: nativeId, configId: selector.configId, value: start.model } as never));
          }
        }
        emit({ type: "session.ready", sessionId, provider: "acp", nativeId, model: start.model ?? null });
        if (models) emit({ type: "session.catalog", sessionId, models, commands: [] });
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
