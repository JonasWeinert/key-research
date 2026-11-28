import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchLlama } from "./fetch-llama.mjs";
// `--release` builds the optimised host the packaged app ships (dist:mac); without it, the
// debug host development runs use.
const release = process.argv.includes("--release");
const root = fileURLToPath(new URL("../../../../../", import.meta.url));
execFileSync(
  "cargo",
  ["build", ...(release ? ["--release"] : []), "--manifest-path", "crates/key-desktop-host/Cargo.toml"],
  {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, CARGO_TARGET_DIR: "apps/key/src-tauri/target" },
  },
);

// The DOCX editor's host (vendor/key-docx, Key's WordCraft fork): its own workspace, built into
// the same target directory so it lands beside key-desktop-host.
const docx = `${root}vendor/key-docx`;
if (existsSync(`${docx}/crates/key-host/Cargo.toml`))
  execFileSync(
    "cargo",
    ["build", ...(release ? ["--release"] : []), "--manifest-path", "vendor/key-docx/Cargo.toml", "-p", "key-docx-host"],
    { cwd: root, stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: "apps/key/src-tauri/target" } },
  );
else if (existsSync(`${docx}/Cargo.toml`)) console.warn("vendor/key-docx has no key-docx-host yet (crates/key-host); DOCX files will not open.");
else console.warn("vendor/key-docx is not checked out (git submodule update --init vendor/key-docx); DOCX files will not open.");

await fetchLlama(`${root}apps/key/src-tauri/target/${release ? "release" : "debug"}`);
