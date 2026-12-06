#!/usr/bin/env node
// Builds the plugin's worker bundle (dist/main.js): one classic script with React and
// @key/plugin-ui inside, as Key's sandbox loads it. Run: node plugins/examples/local-transcriber/build.mjs
import { build } from "../../../apps/key-office/node_modules/esbuild/lib/main.js";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const office = resolve(here, "../../../apps/key-office");
await build({
  entryPoints: [resolve(here, "src/index.ts")],
  outfile: resolve(here, "dist/main.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome130",
  jsx: "automatic",
  minify: process.argv.includes("--minify"),
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  // One React: Key's (a copy elsewhere above the checkout must not win).
  alias: { "@key/plugin-ui": resolve(office, "packages/plugin-ui/src/index.ts"), react: resolve(office, "node_modules/react") },
  nodePaths: [resolve(office, "node_modules")],
  logLevel: "warning",
});
