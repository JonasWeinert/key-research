// A prerequisite report, not a runnable provider engine or a transitive licence audit.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const REQUIRED = [
  ["effect", "4.1.6"], ["@effect/platform-node", "4.1.6"],
  ["@anthropic-ai/claude-agent-sdk", "0.3.321"],
];
const PERMISSIVE = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "(MIT OR Apache-2.0)"]);
export function preflight(modules = join(ROOT, "target/t3code-upstream/node_modules")) {
  const problems = [];
  for (const [name, version] of REQUIRED) {
    const file = join(modules, name, "package.json");
    if (!existsSync(file)) { problems.push({ name, version, reason: "not installed" }); continue; }
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    if (pkg.version !== version) problems.push({ name, version, reason: `installed version is ${pkg.version}` });
    if (!PERMISSIVE.has(pkg.license)) problems.push({ name, version, reason: "no reviewed permissive licence", declaredLicense: pkg.license ?? null });
  }
  return { ready: problems.length === 0, problems, remaining: "Assemble adapters and audit the full resolved runtime graph, patches and licence texts before any provider runtime is shipped." };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = preflight(process.argv[2]); console.log(JSON.stringify(result, null, 2));
    if (!result.ready) process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
