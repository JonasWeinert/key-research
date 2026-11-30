// Finds the user's own agent tools. Key bundles none of them: each provider runs
// as the program the user installed and signed in to.
import { execFile } from "node:child_process";
import { accessSync, constants, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

/** Apps opened from the Finder get a minimal PATH; these are where installers put agent CLIs. */
export function searchPath(env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  // Key passes the user's own choice here; it replaces the guesses below.
  if (env.KEY_AGENT_PATH) return env.KEY_AGENT_PATH.split(delimiter).filter(Boolean);
  const dirs = (env.PATH ?? "").split(delimiter).filter(Boolean);
  const extra = [
    join(home, ".local/bin"),
    join(home, ".claude/local"),
    join(home, ".npm-global/bin"),
    join(home, ".bun/bin"),
    join(home, ".volta/bin"),
    join(home, ".cargo/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  try {
    const nvm = join(home, ".nvm/versions/node");
    const versions = readdirSync(nvm).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    extra.push(...versions.map((version) => join(nvm, version, "bin")));
  } catch {}
  return [...new Set([...dirs, ...extra])];
}

export function findExecutable(name: string, env: NodeJS.ProcessEnv = process.env, home = homedir()): string | null {
  for (const dir of searchPath(env, home)) {
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}

/** The environment a provider runs in: the tool's own directory first, so `#!/usr/bin/env node` finds its node. */
export function childEnv(executable: string, env: NodeJS.ProcessEnv = process.env, home = homedir()): NodeJS.ProcessEnv {
  const inherited = (env.PATH ?? "").split(delimiter).filter(Boolean);
  const path = [...new Set([dirname(executable), ...searchPath(env, home), ...inherited])].join(delimiter);
  const next: NodeJS.ProcessEnv = { ...env, PATH: path };
  delete next.ELECTRON_RUN_AS_NODE;
  return next;
}

export function readVersion(executable: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      executable,
      ["--version"],
      { env: childEnv(executable, env), timeout: 10_000, maxBuffer: 64 * 1024 },
      (error, stdout) => {
        if (error) return resolve(null);
        const line = stdout.trim().split(/\r?\n/)[0] ?? "";
        const match = line.match(/\d+\.\d+\.\d+(?:[-+][\w.]+)?/);
        resolve(match ? match[0] : line || null);
      },
    );
  });
}

export const INSTALL = {
  codex: {
    summary: "Install the Codex CLI, then run `codex login` once in Terminal.",
    command: "npm install -g @openai/codex",
    url: "https://developers.openai.com/codex/cli",
  },
  claude: {
    summary: "Install Claude Code, then run `claude` once in Terminal to sign in.",
    command: "curl -fsSL https://claude.ai/install.sh | bash",
    url: "https://docs.anthropic.com/en/docs/claude-code/setup",
  },
  acp: {
    summary: "Add the command of any agent that speaks the Agent Client Protocol.",
    command: null,
    url: "https://agentclientprotocol.com/overview/agents",
  },
} as const;
