// Codex through the user's `codex app-server`, spoken with the upstream
// effect-codex-app-server client and its generated schemas.
import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

import * as Effect from "effect/Effect";

import * as CodexClient from "../../../effect-codex-app-server/src/client.ts";
import * as CodexError from "../../../effect-codex-app-server/src/errors.ts";
import { findExecutable, INSTALL, readVersion } from "../discovery.ts";
import { errorText, makeScope } from "../effect.ts";
import { failureMessage, processStdio, startProcess } from "../process.ts";
import { reversePatch, Snapshots } from "../snapshots.ts";
import type {
  AccessMode,
  ApprovalDecision,
  CatalogRequest,
  CommandInfo,
  EmitEvent,
  ModelInfo,
  ProviderCatalog,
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

/** Codex's own commands Key forwards to its app-server methods. Skills come on top. */
export const CODEX_COMMANDS: CommandInfo[] = [
  { name: "compact", description: "Summarise the conversation to free context", hint: null },
  { name: "review", description: "Review the uncommitted changes, or what you describe", hint: "[instructions]" },
];

export function codexModels(data: readonly Payload[]): ModelInfo[] {
  return data
    .filter((model) => !model.hidden && typeof (model.model ?? model.id) === "string")
    .map((model) => ({
      id: String(model.model ?? model.id),
      label: typeof model.displayName === "string" && model.displayName ? model.displayName : String(model.model ?? model.id),
      description: typeof model.description === "string" && model.description ? model.description : null,
      isDefault: model.isDefault === true,
    }));
}

export type CodexSkill = { name: string; path: string; description: string | null };
export function codexSkills(response: Payload): CodexSkill[] {
  const skills: CodexSkill[] = [];
  for (const entry of response.data ?? []) {
    for (const skill of entry.skills ?? []) {
      if (skill.enabled === false || typeof skill.name !== "string" || typeof skill.path !== "string") continue;
      if (skills.some((known) => known.name === skill.name)) continue;
      skills.push({ name: skill.name, path: skill.path, description: skill.shortDescription ?? skill.description ?? null });
    }
  }
  return skills;
}

export const codexCommands = (skills: readonly CodexSkill[]): CommandInfo[] => [
  ...CODEX_COMMANDS,
  ...skills
    .filter((skill) => !CODEX_COMMANDS.some((command) => command.name === skill.name))
    .map((skill) => ({ name: skill.name, description: skill.description, hint: null })),
];

/** "/name rest" split, or null when the text is not a slash command. */
export function slashCommand(text: string): { name: string; rest: string } | null {
  const match = /^\/([\w:.-]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  return match ? { name: match[1]!, rest: (match[2] ?? "").trim() } : null;
}

/** The contents of a changed file before Codex's change, from the change itself. */
export function codexBefore(change: Payload, now: string | null): { contents: string | null } | null {
  const kind = change.kind?.type;
  if (kind === "add") return { contents: null };
  if (kind === "delete") return typeof change.diff === "string" ? { contents: change.diff } : null;
  if (now === null || typeof change.diff !== "string") return null;
  const before = reversePatch(now, change.diff);
  return before === null ? null : { contents: before };
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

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
    async catalog(request: CatalogRequest): Promise<ProviderCatalog> {
      const executable = locate();
      if (!executable) throw new Error("Codex is not installed");
      const agent = startProcess(executable, ["app-server"], request.cwd);
      const scope = makeScope();
      try {
        const client = await scope.run(CodexClient.make(processStdio(agent)));
        const call = <A>(method: string, params: unknown) =>
          Promise.race([
            scope.run(client.request(method as never, params as never) as Effect.Effect<A, unknown>),
            agent.exited.then((exit): never => {
              throw new Error(failureMessage(agent, exit) ?? "Codex stopped before it listed its models");
            }),
          ]);
        await call("initialize", { clientInfo: { name: "key-agent", title: "Key", version: RUNTIME_VERSION }, capabilities: { experimentalApi: true } });
        await scope.run(client.notify("initialized" as never, undefined as never));
        const models: Payload[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < 5; page++) {
          const listed: Payload = await call<Payload>("model/list", { ...(cursor ? { cursor } : {}) });
          models.push(...(listed.data ?? []));
          cursor = typeof listed.nextCursor === "string" && listed.nextCursor ? listed.nextCursor : null;
          if (!cursor) break;
        }
        const skills = await call<Payload>("skills/list", { cwds: [request.cwd] }).then(codexSkills, () => []);
        return { provider: "codex", models: codexModels(models), commands: codexCommands(skills), rewind: true };
      } catch (error) {
        throw new Error(failureMessage(agent, null) ?? errorText(error));
      } finally {
        await agent.stop();
        await scope.close();
      }
    },
    async start(start: SessionStart, emit: EmitEvent): Promise<ProviderSession> {
      const executable = locate();
      if (!executable) throw new Error("Codex is not installed");
      const agent = startProcess(executable, ["app-server"], start.cwd);
      const scope = makeScope();
      const { sessionId } = start;
      const snapshots = new Snapshots(start.snapshots, sessionId, start.cwd, emit);
      /** Each changed file as it was when Codex announced the change (before it applies it). */
      const announced = new Map<string, string | null>();
      let skills: CodexSkill[] | null = null;
      const approvals = new Map<string, (decision: ApprovalDecision) => void>();
      let threadId = "";
      let activeTurn: string | null = null;
      /** A command that starts its turn on its own (compact) waits for the turn's id. */
      let pendingTurn: ((turnId: string) => void) | null = null;
      let lastError: string | null = null;
      // The thread's token total (Codex reports it as it goes) and where this turn started.
      let threadTokens = 0;
      let turnStartTokens = 0;
      let ended = false;
      const fail = (error: unknown): never => {
        throw new Error(failureMessage(agent, null) ?? errorText(error));
      };

      /** Keeps each applied file as it was before: worked back from the change itself, else
       *  the copy read when Codex announced it (if Codex had not written it yet). */
      const snapshotChanges = async (item: Payload) => {
        for (const change of item.changes ?? []) {
          if (typeof change.path !== "string") continue;
          const path = isAbsolute(change.path) ? change.path : resolve(start.cwd, change.path);
          const now = await readText(path);
          const derived = codexBefore(change, now);
          const early = announced.get(`${item.id}\u0000${path}`);
          announced.delete(`${item.id}\u0000${path}`);
          if (derived) snapshots.take(item.id, path, derived.contents);
          else if (early !== undefined && early !== now) snapshots.take(item.id, path, early);
        }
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
          pendingTurn?.(p.turn.id);
          pendingTurn = null;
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
            if (snapshots.enabled) {
              for (const change of item.changes ?? []) {
                const path = typeof change.path === "string" ? (isAbsolute(change.path) ? change.path : resolve(start.cwd, change.path)) : null;
                if (path) void readText(path).then((text) => { if (!announced.has(`${item.id}\u0000${path}`)) announced.set(`${item.id}\u0000${path}`, text); });
              }
            }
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
            if (item.type === "fileChange" && status === "completed" && snapshots.enabled) void snapshotChanges(item);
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
        // Edit and resend: the thread's history ends before the edited turn.
        if (start.rewind) await request("thread/revert", { threadId, beforeTurnId: start.rewind.beforeTurnId });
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
          // Codex's own slash commands are app-server methods; a skill goes as a skill input.
          const command = slashCommand(text);
          if (command?.name === "compact") {
            const turnId = await new Promise<string>((resolveTurn, reject) => {
              pendingTurn = resolveTurn;
              request("thread/compact/start", { threadId }).catch((error) => {
                pendingTurn = null;
                reject(error);
              });
            }).catch(fail);
            return { turnId };
          }
          if (command?.name === "review") {
            const result = await request<Payload>("review/start", {
              threadId,
              delivery: "inline",
              target: command.rest ? { type: "custom", instructions: command.rest } : { type: "uncommittedChanges" },
            }).catch(fail);
            activeTurn = result.turn.id;
            return { turnId: result.turn.id };
          }
          // Skills are asked for once, when a slash command first needs them.
          if (command && !skills) skills = await request<Payload>("skills/list", { cwds: [start.cwd] }).then(codexSkills, () => []);
          const skill = command ? skills?.find((known) => known.name === command.name) : undefined;
          const input = skill
            ? [{ type: "skill", name: skill.name, path: skill.path }, ...(command!.rest ? [{ type: "text", text: command!.rest }] : [])]
            : [{ type: "text", text }];
          const result = await request<Payload>("turn/start", {
            threadId,
            input,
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
