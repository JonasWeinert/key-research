// One source, two packages: dist/chrome (load unpacked, or zip for the store) and dist/firefox.
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { build as bundle } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const outputRoot = process.env.KEY_BROWSER_BUILD_DIR || `${root}dist`;
const files = ["background.js", "panel-routing.js", "panel-protocol.js", "save-model.js", "capture-jobs.js", "panel-capture.js", "captions-page.js", "panel-save.js", "item-types.js", "panel-icons.js", "panel-kit.js", "contributions.js", "panel-cite.js", "panel-document.js", "pdf-bytes.js", "panel.html", "panel.js", "panel.css", "pair.js", "find-pdf.js", "model.js", "popup.html", "popup.js", "ui.css", "options.html", "options.css", "options.js", "capture.js", "editor.js", "adapters.js", "overleaf.js", "google-docs.js", "trigger.js", "content.js", "pill-detect.js", "pill.js", "document-api.js", "google-docs-read.js", "document-scan.js", "docs-oauth.js", "commands.js", "outbox.js"];
const registry = await bundle({ stdin: { contents: `export { CommandRegistry } from "./apps/key/src/renderer/commands/registry.ts"; export { default as browserCommands } from "./apps/key/src/shared/browser-commands.json";`, resolveDir: `${root}../../`, loader: "ts" }, bundle: true, write: false, format: "iife", globalName: "KeyCommandRegistry", platform: "browser", target: "es2022" });
const registryJs = registry.outputFiles[0].text;
const links = await bundle({ entryPoints: [`${root}src/citation-links.ts`], bundle: true, write: false, format: "iife", globalName: "KeyCitationLinks", platform: "browser", target: "es2022" });
const linksJs = links.outputFiles[0].text;
const fingerprint = createHash("sha256");
fingerprint.update(registryJs);
fingerprint.update(linksJs);
for (const browser of ["chrome", "firefox"]) fingerprint.update(readFileSync(`${root}manifest.${browser}.json`));
for (const file of files) fingerprint.update(readFileSync(`${root}src/${file}`));
// The toolbar and store icons, rendered from the logo by scripts/build-extension-icons.mjs.
const icons = [16, 32, 48, 128].map((size) => `icons/key-${size}.png`);
for (const icon of icons) fingerprint.update(readFileSync(`${root}src/${icon}`));
const nativeCss = readFileSync(`${root}../../apps/key/src/renderer/native.css`, "utf8");
// Copy only the token blocks, keeping Key's light/dark/system values as the source of truth.
const tokenCss = nativeCss.slice(0, nativeCss.indexOf("\n}", nativeCss.indexOf("@media (prefers-color-scheme: dark)")) + 2);
fingerprint.update(tokenCss);
const build = fingerprint.digest("hex");
for (const browser of ["chrome", "firefox"]) {
  const out = `${outputRoot}/${browser}`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const file of files) cpSync(`${root}src/${file}`, `${out}/${file}`);
  mkdirSync(`${out}/icons`);
  for (const icon of icons) cpSync(`${root}src/${icon}`, `${out}/${icon}`);
  cpSync(`${root}manifest.${browser}.json`, `${out}/manifest.json`);
  writeFileSync(`${out}/registry.js`, registryJs);
  writeFileSync(`${out}/citation-links.js`, linksJs);
  writeFileSync(`${out}/tokens.css`, tokenCss);
  writeFileSync(`${out}/shadow-tokens.css`, tokenCss.replaceAll(':root[data-theme="dark"]', ':host([data-theme="dark"])').replaceAll(':root:not([data-theme="light"])', ':host(:not([data-theme="light"]))').replaceAll(":root", ":host"));
  writeFileSync(`${out}/build.json`, JSON.stringify({ build }));
}
console.log("Key browser extension: dist/chrome and dist/firefox");
