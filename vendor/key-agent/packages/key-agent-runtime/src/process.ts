import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

import * as Effect from "effect/Effect";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

import { signalProcessGroup } from "../../provider-core/src/server/processGroup.ts";
import { childEnv } from "./discovery.ts";

const STDERR_TAIL = 8192;

export interface AgentProcess {
  readonly child: ChildProcessWithoutNullStreams;
  /** Resolves with the exit description once the process has ended. */
  readonly exited: Promise<string | null>;
  stderrTail(): string;
  stop(): Promise<void>;
}

/** Starts an agent CLI in its own process group, so stopping it also stops what it ran. */
export function startProcess(executable: string, args: readonly string[], cwd: string, env: Record<string, string> = {}): AgentProcess {
  const child = spawn(executable, [...args], {
    cwd,
    env: { ...childEnv(executable), ...env },
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  let tail = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    tail = (tail + chunk).slice(-STDERR_TAIL);
  });
  child.stdin.on("error", () => {});
  const exited = new Promise<string | null>((resolve) => {
    child.once("error", (error) => resolve(error.message));
    child.once("exit", (code, signal) =>
      resolve(code === 0 ? null : signal ? `stopped by ${signal}` : `exited with status ${code}`),
    );
  });
  const signal = (name: NodeJS.Signals) => {
    try {
      if (child.pid && process.platform !== "win32") signalProcessGroup(child.pid, name);
      else child.kill(name);
    } catch {}
  };
  return {
    child,
    exited,
    stderrTail: () => tail,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.stdin.end();
      signal("SIGTERM");
      const timer = setTimeout(() => signal("SIGKILL"), 3000);
      await exited;
      clearTimeout(timer);
    },
  };
}

const encoder = new TextEncoder();

/** The child's pipes as an Effect `Stdio`, the shape the upstream protocol clients take. */
export function processStdio(agent: AgentProcess): Stdio.Stdio {
  const stdout = agent.child.stdout as AsyncIterable<Uint8Array>;
  return Stdio.make({
    args: Effect.succeed([]),
    stdin: Stream.fromAsyncIterable(stdout, (cause) => cause as never),
    stdout: () =>
      Sink.forEach((chunk: string | Uint8Array) =>
        Effect.sync(() => {
          if (!agent.child.stdin.writableEnded) {
            agent.child.stdin.write(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
          }
        }),
      ),
    stderr: () => Sink.drain,
  });
}

/** Splits newline-delimited JSON from a stream; lines that are not JSON go to `onNoise`. */
export function readJsonLines(
  stream: NodeJS.ReadableStream,
  onFrame: (frame: Record<string, unknown>) => void,
  onNoise: (line: string) => void = () => {},
) {
  let rest = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    rest += chunk;
    let index: number;
    while ((index = rest.indexOf("\n")) >= 0) {
      const line = rest.slice(0, index).trim();
      rest = rest.slice(index + 1);
      if (!line) continue;
      let frame: unknown;
      try {
        frame = JSON.parse(line);
      } catch {
        onNoise(line);
        continue;
      }
      if (frame && typeof frame === "object" && !Array.isArray(frame)) onFrame(frame as Record<string, unknown>);
      else onNoise(line);
    }
  });
}

export function failureMessage(agent: AgentProcess, fallback: string | null): string | null {
  const lines = agent.stderrTail().trim().split(/\r?\n/).filter(Boolean);
  const last = lines.findLast((line) => /error|fatal|not logged in|login|auth/i.test(line)) ?? lines.at(-1);
  return last ? last.slice(0, 500) : fallback;
}
