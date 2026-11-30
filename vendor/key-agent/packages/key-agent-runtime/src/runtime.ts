import { isAbsolute } from "node:path";

import type {
  AccessMode,
  ApprovalDecision,
  McpEndpoint,
  ProviderDriver,
  ProviderId,
  ProviderSession,
  RuntimeEvent,
  SessionStart,
} from "./types.ts";
import { RUNTIME_VERSION } from "./version.ts";

export const PROTOCOL_VERSION = 1;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ACCESS: readonly AccessMode[] = ["ask", "auto", "full"];

function text(args: Record<string, unknown>, key: string, optional = false): string | undefined {
  const value = args[key];
  if (value === undefined && optional) return undefined;
  if (typeof value !== "string" || !value) throw new Error(`${key} must be a non-empty string`);
  return value;
}

function only(args: Record<string, unknown>, keys: readonly string[]) {
  for (const key of Object.keys(args)) if (!keys.includes(key)) throw new Error(`Unknown argument: ${key}`);
}

function sessionId(args: Record<string, unknown>): string {
  const id = text(args, "sessionId")!;
  if (!ID.test(id)) throw new Error("Invalid session id");
  return id;
}

function parseMcp(value: unknown): McpEndpoint[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("mcp must be a list");
  return value.map((entry) => {
    const { name, url, headers } = (entry ?? {}) as Record<string, unknown>;
    if (typeof name !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(name)) throw new Error("Invalid MCP server name");
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new Error("MCP servers must be HTTP endpoints");
    if (headers !== undefined && (typeof headers !== "object" || headers === null)) throw new Error("Invalid MCP headers");
    return { name, url, ...(headers ? { headers: headers as Record<string, string> } : {}) };
  });
}

/** Provider sessions behind Key's typed commands. Session metadata and Key action
 *  approvals stay in key-agent-core; this process only runs the user's agents. */
export class AgentRuntime {
  private readonly drivers = new Map<ProviderId, ProviderDriver>();
  private readonly sessions = new Map<string, ProviderSession>();
  private readonly starting = new Set<string>();

  constructor(drivers: readonly ProviderDriver[], private readonly emit: (event: RuntimeEvent) => void) {
    for (const driver of drivers) this.drivers.set(driver.id, driver);
  }

  async handle(command: string, args: Record<string, unknown>): Promise<unknown> {
    switch (command) {
      case "runtime.capabilities":
        only(args, []);
        return {
          protocolVersion: PROTOCOL_VERSION,
          version: RUNTIME_VERSION,
          providers: await this.detect(),
          sessions: [...this.sessions.keys()],
        };
      case "providers.detect":
        only(args, []);
        return this.detect();
      case "session.start":
        return this.start(args);
      case "turn.send": {
        only(args, ["sessionId", "text"]);
        const message = text(args, "text")!;
        if (message.length > 200_000) throw new Error("The message is too long");
        return this.session(args).send(message);
      }
      case "turn.interrupt":
        only(args, ["sessionId"]);
        await this.session(args).interrupt();
        return { interrupted: true };
      case "approval.respond": {
        only(args, ["sessionId", "requestId", "decision"]);
        const decision = args.decision as ApprovalDecision;
        if (decision !== "allow" && decision !== "deny") throw new Error("decision must be allow or deny");
        await this.session(args).respond(text(args, "requestId")!, decision);
        return { decision };
      }
      case "session.stop": {
        only(args, ["sessionId"]);
        const id = sessionId(args);
        const session = this.sessions.get(id);
        this.sessions.delete(id);
        await session?.stop();
        return { stopped: Boolean(session) };
      }
      default:
        throw new Error(`Unknown command: ${command}`);
    }
  }

  async shutdown() {
    const sessions = [...this.sessions.values()];
    this.sessions.clear();
    await Promise.allSettled(sessions.map((session) => session.stop()));
  }

  private detect() {
    return Promise.all([...this.drivers.values()].map((driver) => driver.detect()));
  }

  private session(args: Record<string, unknown>): ProviderSession {
    const session = this.sessions.get(sessionId(args));
    if (!session) throw new Error("No running agent session with that id");
    return session;
  }

  private async start(args: Record<string, unknown>) {
    only(args, ["sessionId", "provider", "cwd", "title", "model", "access", "resume", "command", "mcp"]);
    const id = sessionId(args);
    const driver = this.drivers.get(args.provider as ProviderId);
    if (!driver) throw new Error("Unknown provider");
    const cwd = text(args, "cwd")!;
    if (!isAbsolute(cwd)) throw new Error("cwd must be absolute");
    const access = (args.access ?? "ask") as AccessMode;
    if (!ACCESS.includes(access)) throw new Error("Unknown access mode");
    const command = args.command;
    if (command !== undefined && (!Array.isArray(command) || !command.every((part) => typeof part === "string" && part))) {
      throw new Error("command must be a list of strings");
    }
    if (this.sessions.has(id) || this.starting.has(id)) throw new Error("That session is already running");
    const options: SessionStart = {
      sessionId: id,
      provider: driver.id,
      cwd,
      title: text(args, "title")!,
      access,
      ...(args.model !== undefined ? { model: text(args, "model")! } : {}),
      ...(args.resume !== undefined ? { resume: text(args, "resume")! } : {}),
      ...(command ? { command: command as string[] } : {}),
      ...(args.mcp !== undefined ? { mcp: parseMcp(args.mcp) } : {}),
    };
    this.starting.add(id);
    try {
      const session = await driver.start(options, (event) => {
        if (event.type === "session.exited") this.sessions.delete(id);
        this.emit(event);
      });
      this.sessions.set(id, session);
      return { sessionId: id, provider: driver.id, nativeId: session.nativeId };
    } finally {
      this.starting.delete(id);
    }
  }
}
