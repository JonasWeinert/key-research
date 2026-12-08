import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fetchLlama } from "./fetch-llama.mjs";
// `--release` builds the optimised host the packaged app ships (dist:mac); without it, the
// debug host development runs use.
const release = process.argv.includes("--release");
const root = fileURLToPath(new URL("../../../../../", import.meta.url));
// Every host is built into one target directory. Most are workspaces of their own, so the root
// Cargo.toml's release profile does not reach them: a release strips symbols here, for all of
// them alike (scripts/check-package.mjs refuses a packaged binary that still has them).
const cargoEnv = { ...process.env, CARGO_TARGET_DIR: "target/backend", ...(release ? { CARGO_PROFILE_RELEASE_STRIP: "symbols" } : {}) };
execFileSync(
  "cargo",
  ["build", ...(release ? ["--release"] : []), "--manifest-path", "crates/key-desktop-host/Cargo.toml"],
  {
    cwd: root,
    stdio: "inherit",
    env: cargoEnv,
  },
);

// The kernel authority (crates/key-kernel): main starts key-kernel-host and every action call
// is decided there.
execFileSync(
  "cargo",
  ["build", ...(release ? ["--release"] : []), "--manifest-path", "crates/key-kernel/Cargo.toml", "--bin", "key-kernel-host"],
  { cwd: root, stdio: "inherit", env: cargoEnv },
);

// The WASM plugin host (crates/key-plugin-host, K8): main supervises it; it runs the plugin
// packages under plugins/packages (built by tools/build-wasm-plugins.mjs, committed).
execFileSync(
  "cargo",
  ["build", ...(release ? ["--release"] : []), "-p", "key-plugin-host", "--bin", "key-plugin-host"],
  { cwd: root, stdio: "inherit", env: cargoEnv },
);

// The `key` command-line tool (plugins/org.key.cli/crates/key-cli, its own workspace): Key.app ships it as
// Resources/bin/key, and Settings › Command Line links it onto the shell's PATH.
execFileSync(
  "cargo",
  ["build", ...(release ? ["--release"] : []), "--manifest-path", "plugins/org.key.cli/crates/key-cli/Cargo.toml"],
  { cwd: root, stdio: "inherit", env: cargoEnv },
);

// The office editors' host (plugins/org.key.office/crates/key-office: DOCX through vendor/key-docx, Key's WordCraft fork,
// and PPTX through vendor/key-pptx, Key's DeckCraft fork): its own workspace, built into the same
// target directory so key-office-host lands beside key-desktop-host.
const forks = ["vendor/key-docx", "vendor/key-pptx"];
const missing = forks.filter((fork) => !existsSync(`${root}${fork}/Cargo.toml`));
if (!missing.length) {
  // Both forks pin one craft-libs revision (so the host builds each of its crates once).
  execFileSync(process.execPath, [`${root}tools/vendor-update.mjs`, "check", "craft-libs"], { cwd: root, stdio: "inherit" });
  // The DOCX engine's spelling and hyphenation data (craft-i18n's language-data/ at the commit
  // key-docx pins, vendor/craft-i18n), embedded through CRAFT_I18N_DIR; the same fetch makes the
  // Language packs the app bundles. A release must have it; a development build goes on without it.
  const languageData = `${root}vendor/craft-i18n`;
  let haveLanguageData = true;
  try {
    execFileSync(process.execPath, [`${root}tools/vendor-update.mjs`, "fetch", "craft-i18n"], { cwd: root, stdio: "inherit" });
  } catch (error) {
    if (release) throw error;
    haveLanguageData = false;
    console.warn("craft-i18n could not be fetched: the DOCX editor builds with English spelling only and no hyphenation.");
  }
  execFileSync(
    "cargo",
    ["build", ...(release ? ["--release"] : []), "--manifest-path", "plugins/org.key.office/crates/key-office/Cargo.toml", "-p", "key-office-host"],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...cargoEnv,
        ...(haveLanguageData ? { CRAFT_I18N_DIR: languageData } : {}),
        ...(release ? { CRAFT_I18N_REQUIRED: "1" } : {}),
      },
    },
  );
} else console.warn(`${missing.join(" and ")} not checked out (git submodule update --init ${missing.join(" ")}); documents will not open.`);

// The agent (docs/program/c-key-agent.md): key-agent-core's state host beside the other hosts,
// and the headless provider runtime bundled from the vendored fork (vendor/key-agent).
execFileSync("cargo", ["build", ...(release ? ["--release"] : []), "--manifest-path", "plugins/org.key.agent/crates/key-agent-core/Cargo.toml"], {
  cwd: root,
  stdio: "inherit",
  env: cargoEnv,
});
execFileSync(process.execPath, [`${root}tools/key-agent/runtime-build.mjs`, `${root}target/key-agent-runtime`], { cwd: root, stdio: "inherit" });

await fetchLlama(`${root}target/backend/${release ? "release" : "debug"}`);
