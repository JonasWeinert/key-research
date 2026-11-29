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
if (existsSync(`${docx}/crates/key-host/Cargo.toml`)) {
  // Its spelling and hyphenation data (craft-i18n's language-data/ at the commit key-docx pins,
  // vendor/craft-i18n), embedded through CRAFT_I18N_DIR; the same fetch makes the Language packs
  // the app bundles. A release must have it; a development build goes on without it.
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
    ["build", ...(release ? ["--release"] : []), "--manifest-path", "vendor/key-docx/Cargo.toml", "-p", "key-docx-host"],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        CARGO_TARGET_DIR: "apps/key/src-tauri/target",
        ...(haveLanguageData ? { CRAFT_I18N_DIR: languageData } : {}),
        ...(release ? { CRAFT_I18N_REQUIRED: "1" } : {}),
      },
    },
  );
} else if (existsSync(`${docx}/Cargo.toml`)) console.warn("vendor/key-docx has no key-docx-host yet (crates/key-host); DOCX files will not open.");
else console.warn("vendor/key-docx is not checked out (git submodule update --init vendor/key-docx); DOCX files will not open.");

await fetchLlama(`${root}apps/key/src-tauri/target/${release ? "release" : "debug"}`);
