#!/usr/bin/env node
// Regenerates crates/key-plugin-host/wit/deps/api/catalogue.wit, the typed `key:api` interfaces
// WASM plugins import, from the action catalogue (key-actions' desktop and main catalogues and
// the plugin packages' manifests), through key-plugin-host's wit test with KEY_PLUGIN_BLESS=1.
// apps/key-office/scripts/generate-api-reference.mjs runs it, so the WIT follows every
// catalogue change; a guest that uses a changed typed function needs a rebuild
// (tools/build-wasm-plugins.mjs).
//
//   node tools/regen-plugin-wit.mjs           rewrite catalogue.wit
//   node tools/regen-plugin-wit.mjs --check   fail when it is stale
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const check = process.argv.includes("--check");
const env = { ...process.env };
if (check) delete env.KEY_PLUGIN_BLESS;
else env.KEY_PLUGIN_BLESS = "1";
const run = spawnSync("cargo", ["test", "--quiet", "-p", "key-plugin-host", "--test", "wit", "the_api_wit_is_generated_from_the_catalogue"], { cwd: root, stdio: "inherit", env });
if (run.status !== 0) {
  console.error(check ? "catalogue.wit is stale: run `node tools/regen-plugin-wit.mjs` (or KEY_PLUGIN_BLESS=1 cargo test -p key-plugin-host --test wit)" : "catalogue.wit could not be regenerated");
  process.exit(run.status ?? 1);
}
console.log(check ? "catalogue.wit is current" : "catalogue.wit regenerated");
