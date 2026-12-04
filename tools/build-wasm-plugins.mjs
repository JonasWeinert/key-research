#!/usr/bin/env node
// Builds Key's WASM plugins from their Rust sources: wasm32-unknown-unknown with wit-bindgen,
// wrapped into a component (key-plugin-host's `componentize` example), copied into the
// package folder, and the folder's content digest pinned in its `digests.json`
// (key-plugin-host refuses a package whose digest does not match).
//
//   node tools/build-wasm-plugins.mjs            build every guest
//   node tools/build-wasm-plugins.mjs springer   build the named ones
//
// Builds on the repository's pinned toolchain (rust-toolchain.toml), which lists the
// wasm32-unknown-unknown target, so rustup adds it on first use.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const target = join(root, "target/wasm-guests");
const hostTarget = process.env.CARGO_TARGET_DIR ?? join(root, "target");

/** name → crate folder, the core module it builds, and where the component goes. */
const GUESTS = {
  probe: { crate: "crates/key-plugin-host/tests/probe", module: "key_plugin_probe.wasm", out: "crates/key-plugin-host/tests/fixtures/probe.wasm" },
  springer: { crate: "plugins/wasm/springer", module: "key_plugin_springer.wasm", out: "plugins/packages/org.key.springer/springer.wasm", pin: "plugins/packages" },
  wordcount: { crate: "plugins/examples/wordcount", module: "key_example_wordcount.wasm", out: "plugins/examples/packages/org.example.wordcount/wordcount.wasm", pin: "plugins/examples/packages" },
};

/** The pinned toolchain must have the target (rust-toolchain.toml's `targets` adds it). */
function checkTarget() {
  let installed = "";
  try { installed = execFileSync("rustup", ["target", "list", "--installed"], { cwd: root, encoding: "utf8" }); } catch { /* rustup missing: cargo says why */ }
  if (installed && !installed.split("\n").includes("wasm32-unknown-unknown")) {
    throw new Error("The pinned toolchain has no wasm32-unknown-unknown target: run `rustup target add wasm32-unknown-unknown` in the repository");
  }
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(GUESTS);
checkTarget();
for (const name of names) {
  const guest = GUESTS[name];
  if (!guest) throw new Error(`Unknown guest ${name} (${Object.keys(GUESTS).join(", ")})`);
  execFileSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "--manifest-path", join(root, guest.crate, "Cargo.toml")], {
    cwd: root, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: target },
  });
  const out = join(root, guest.out);
  mkdirSync(dirname(out), { recursive: true });
  const module = join(target, "wasm32-unknown-unknown/release", guest.module);
  execFileSync("cargo", ["run", "-q", "-p", "key-plugin-host", "--example", "componentize", "--", module, out], {
    cwd: root, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: hostTarget },
  });
  if (guest.pin) {
    const folder = dirname(out);
    const digest = execFileSync("cargo", ["run", "-q", "-p", "key-plugin-host", "--bin", "key-plugin-host", "--", "digest", folder], {
      cwd: root, encoding: "utf8", env: { ...process.env, CARGO_TARGET_DIR: hostTarget },
    }).trim();
    const file = join(root, guest.pin, "digests.json");
    const pins = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    pins[folder.split("/").pop()] = digest;
    writeFileSync(file, `${JSON.stringify(Object.fromEntries(Object.entries(pins).sort()), null, 2)}\n`);
    console.log(`${name}: ${digest}`);
  } else {
    console.log(`${name}: ${guest.out}`);
  }
}
