// One source, two packages: dist/chrome (load unpacked, or zip for the store) and dist/firefox.
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { build as bundle } from "esbuild";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const files = ["background.js", "pair.js", "find-pdf.js", "model.js", "popup.html", "popup.js", "ui.css", "options.html", "options.js", "capture.js", "editor.js", "adapters.js", "trigger.js", "content.js", "picker.html", "picker.js", "picker.css", "commands.js"];
const registry = await bundle({ stdin: { contents: `export { CommandRegistry } from "./apps/key/src/renderer/commands/registry.ts"; export { default as browserCommands } from "./apps/key/src/shared/browser-commands.json";`, resolveDir: `${root}../../`, loader: "ts" }, bundle: true, write: false, format: "iife", globalName: "KeyCommandRegistry", platform: "browser", target: "es2022" });
const registryJs = registry.outputFiles[0].text;
const fingerprint = createHash("sha256");
fingerprint.update(registryJs);
for (const browser of ["chrome", "firefox"]) fingerprint.update(readFileSync(`${root}manifest.${browser}.json`));
for (const file of files) fingerprint.update(readFileSync(`${root}src/${file}`));
const nativeCss = readFileSync(`${root}../../apps/key/src/renderer/native.css`, "utf8");
// Copy only the token blocks, keeping Key's light/dark/system values as the source of truth.
const tokenCss = nativeCss.slice(0, nativeCss.indexOf("\n}", nativeCss.indexOf("@media (prefers-color-scheme: dark)")) + 2);
fingerprint.update(tokenCss);
const build = fingerprint.digest("hex");
for (const browser of ["chrome", "firefox"]) {
  const out = `${root}dist/${browser}`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const file of files) cpSync(`${root}src/${file}`, `${out}/${file}`);
  cpSync(`${root}manifest.${browser}.json`, `${out}/manifest.json`);
  writeFileSync(`${out}/registry.js`, registryJs);
  writeFileSync(`${out}/tokens.css`, tokenCss);
  writeFileSync(`${out}/shadow-tokens.css`, tokenCss.replaceAll(':root[data-theme="dark"]', ':host([data-theme="dark"])').replaceAll(':root:not([data-theme="light"])', ':host(:not([data-theme="light"]))').replaceAll(":root", ":host"));
  writeFileSync(`${out}/build.json`, JSON.stringify({ build }));
}
console.log("Key browser extension: dist/chrome and dist/firefox");
