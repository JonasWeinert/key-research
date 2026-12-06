// Checks Key Cite for Word and copies it into dist/word-key-cite/: the task pane Key's local API
// serves (/addins/word-key-cite/…) and manifest.xml, which Key writes into Word's sideload folder
// with its own address. Icons are Key's app icon, resized (macOS sips).
//   node integrations/word-key-cite/build.mjs
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const out = join(root, "dist", "word-key-cite");
const icon = join(root, "../../apps/key-office/apps/key/build/icon.png");

const files = readdirSync(src).filter((f) => !f.startsWith("."));
for (const file of files.filter((f) => f.endsWith(".js"))) execFileSync(process.execPath, ["--check", join(src, file)], { stdio: "inherit" });
for (const required of ["manifest.xml", "taskpane.html", "taskpane.js", "taskpane.css", "key-cite-core.js"])
  if (!files.includes(required)) throw new Error(`Missing ${required}`);
const manifest = readFileSync(join(src, "manifest.xml"), "utf8");
const version = manifest.match(/<Version>([\d.]+)<\/Version>/)?.[1];
if (!version || !/<Id>[0-9a-f-]{36}<\/Id>/.test(manifest) || !manifest.includes("{{ORIGIN}}/addins/word-key-cite/taskpane.html"))
  throw new Error("manifest.xml needs an Id, a Version and the {{ORIGIN}} task pane address");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const file of files) copyFileSync(join(src, file), join(out, file));
for (const size of [32, 64]) execFileSync("sips", ["-z", String(size), String(size), icon, "--out", join(out, `icon-${size}.png`)], { stdio: "ignore" });
console.log(`Built ${out} (Key Cite for Word ${version})`);
