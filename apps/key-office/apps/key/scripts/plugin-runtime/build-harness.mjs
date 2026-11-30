#!/usr/bin/env node
// Builds what the plugin runtime's end-to-end runs need: the app's preloads (electron-vite),
// the harness page (vite), the harness main (esbuild) and the example plugin.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const app = resolve(here, "../..");
const office = resolve(app, "../..");
const bin = (name) => resolve(office, "node_modules/.bin", name);
const run = (cmd, args) => execFileSync(cmd, args, { cwd: app, stdio: "inherit" });
if (!process.argv.includes("--main-only")) {
  run(bin("electron-vite"), ["build"]);
  run(bin("vite"), ["build", "-c", "plugin-harness.vite.config.ts", "--logLevel", "warn"]);
}
await build({
  entryPoints: [resolve(here, "harness-main.ts")],
  outfile: resolve(app, "out/plugin-harness-main/main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  logLevel: "warning",
  plugins: [{
    name: "raw",
    setup(b) {
      b.onResolve({ filter: /\?raw$/ }, (args) => ({ path: resolve(args.resolveDir, args.path.slice(0, -4)), namespace: "raw" }));
      b.onLoad({ filter: /.*/, namespace: "raw" }, (args) => ({ contents: `export default ${JSON.stringify(readFileSync(args.path, "utf8"))};`, loader: "js" }));
    },
  }],
});
run(process.execPath, [resolve(app, "../../../../plugins/examples/reading-time/build.mjs"), "--minify"]);
// K1's kernel host, so the runs decide every plugin call for real (KEY_HARNESS_KERNEL).
if (!process.argv.includes("--no-kernel")) {
  const repo = resolve(app, "../../../..");
  execFileSync("cargo", ["build", "--manifest-path", "crates/key-kernel/Cargo.toml", "--bin", "key-kernel-host"], { cwd: repo, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? resolve(repo, "target") } });
}
