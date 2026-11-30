// Bundles the runtime and the upstream protocol sources it imports into two
// self-contained ES modules. `effect` is the only third-party package inside.
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outdir = resolve(process.argv[2] ?? join(here, "dist"));
// Key installs the locked dependencies outside its vendored source tree.
const modules = process.env.KEY_AGENT_RUNTIME_MODULES ?? join(here, "node_modules");
const { build } = createRequire(join(modules, "..", "package.json"))("esbuild");

const result = await build({
  entryPoints: { "key-agent-runtime": join(here, "src/main.ts"), "key-agent-runtime-lib": join(here, "src/index.ts") },
  outdir,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  splitting: false,
  sourcemap: false,
  minify: true,
  keepNames: true,
  legalComments: "eof",
  metafile: true,
  nodePaths: [modules],
  banner: { js: "// key-agent runtime. MIT licence; see LICENSE and THIRD_PARTY_NOTICES." },
  logLevel: "warning",
});

const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const match = input.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)\//);
  if (match) packages.add(match[1]);
}
process.stdout.write(`${JSON.stringify({ outdir, packages: [...packages].sort() })}\n`);
