// One source, two packages: dist/chrome (load unpacked, or zip for the store) and dist/firefox.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
for (const browser of ["chrome", "firefox"]) {
  const out = `${root}dist/${browser}`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const file of ["background.js", "pair.js", "find-pdf.js"]) cpSync(`${root}src/${file}`, `${out}/${file}`);
  cpSync(`${root}manifest.${browser}.json`, `${out}/manifest.json`);
}
console.log("Key browser extension: dist/chrome and dist/firefox");
