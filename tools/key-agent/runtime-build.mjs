// Builds the headless runtime from the vendored fork tree into one directory:
// the two bundles plus the licence texts that ship with them. The locked
// dependencies install outside the vendored tree, from pnpm's store (no network).
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const RUNTIME_SOURCE = join(ROOT, "vendor/key-agent/packages/key-agent-runtime");
export const RUNTIME_DEPS = join(ROOT, "target/key-agent-runtime-deps");
const LOCK_FILES = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"];

export function ensureInstalled(source = RUNTIME_SOURCE, deps = RUNTIME_DEPS) {
  mkdirSync(deps, { recursive: true });
  const stale = LOCK_FILES.some((name) => !existsSync(join(deps, name)) || readFileSync(join(deps, name), "utf8") !== readFileSync(join(source, name), "utf8"));
  if (!stale && existsSync(join(deps, "node_modules/effect/package.json"))) return join(deps, "node_modules");
  for (const name of LOCK_FILES) copyFileSync(join(source, name), join(deps, name));
  let result = spawnSync("pnpm", ["install", "--frozen-lockfile", "--offline"], { cwd: deps, encoding: "utf8" });
  if (result.status !== 0 && process.env.KEY_AGENT_ALLOW_FETCH === "1") {
    result = spawnSync("pnpm", ["install", "--frozen-lockfile"], { cwd: deps, encoding: "utf8" });
  }
  if (result.status !== 0) throw new Error(`pnpm install failed in ${deps} (set KEY_AGENT_ALLOW_FETCH=1 to fetch the locked packages once):\n${result.stderr || result.stdout}`);
  return join(deps, "node_modules");
}

export function buildRuntime(outdir = join(ROOT, "target/key-agent-runtime"), source = RUNTIME_SOURCE) {
  const modules = existsSync(join(source, "node_modules/effect/package.json")) ? join(source, "node_modules") : ensureInstalled(source);
  const result = spawnSync(process.execPath, [join(source, "build.mjs"), outdir], { encoding: "utf8", env: { ...process.env, KEY_AGENT_RUNTIME_MODULES: modules } });
  if (result.status !== 0) throw new Error(`runtime build failed:\n${result.stderr}`);
  const report = JSON.parse(result.stdout.trim().split("\n").at(-1));
  copyFileSync(join(source, "../../LICENSE"), join(outdir, "LICENSE"));
  copyFileSync(join(modules, "effect/LICENSE"), join(outdir, "LICENSE.effect"));
  return { ...report, modules, main: join(outdir, "key-agent-runtime.mjs"), lib: join(outdir, "key-agent-runtime-lib.mjs") };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(buildRuntime(process.argv[2] ? resolve(process.argv[2]) : undefined)));
}
