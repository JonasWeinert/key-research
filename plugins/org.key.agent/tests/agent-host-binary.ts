// The debug key-agent-host the agent's main-side tests run. When it is missing it is built once
// (cargo locks the target folder, so test files that ask at the same time wait for one build).
// KEY_AGENT_HOST_BUILD=0 turns the build off; the tests that need the host then skip and say why.
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "../../..");
const targetDir = process.env.CARGO_TARGET_DIR ?? join(repo, "target");

export const agentHostBinary = join(targetDir, "debug/key-agent-host");

function ensure(): string | null {
  if (existsSync(agentHostBinary)) return null;
  if (process.env.KEY_AGENT_HOST_BUILD === "0") {
    return `key-agent-host is not built at ${agentHostBinary} and KEY_AGENT_HOST_BUILD=0`;
  }
  const built = spawnSync("cargo", ["build", "--quiet", "--manifest-path", "plugins/org.key.agent/crates/key-agent-core/Cargo.toml", "--bin", "key-agent-host"], {
    cwd: repo, encoding: "utf8", env: { ...process.env, CARGO_TARGET_DIR: targetDir },
  });
  if (built.error) return `could not run cargo to build key-agent-host (${built.error.message})`;
  if (built.status !== 0 || !existsSync(agentHostBinary)) {
    return `building key-agent-host failed: ${(built.stderr || "").trim().split("\n").slice(-3).join(" ")}`;
  }
  return null;
}

/** Why the host-backed tests skip, or null when the host is ready. */
export const agentHostMissing: string | null = ensure();
if (agentHostMissing) console.warn(`Skipping the agent host tests: ${agentHostMissing}. Build it with: cargo build --manifest-path plugins/org.key.agent/crates/key-agent-core/Cargo.toml --bin key-agent-host`);
