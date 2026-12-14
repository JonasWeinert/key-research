// Checks the packaged Key.app (dist:mac runs it last; `node scripts/check-package.mjs [Key.app]`
// checks one by hand). It fails when the bundle holds something it should not:
//   - a Rust binary that still has its symbols (build-backend.mjs strips release builds)
//   - a folder in app.asar other than out/main, out/preload and out/renderer
//   - a llama.cpp file llama-server does not need, or a llama-server that does not start
//   - a size over scripts/package-budget.json, or a resource the budget does not list
// `--update` rewrites the budget from this bundle (each size plus 5%, at least 1 MB of room):
// do that on purpose when something is meant to grow, and say why in the commit.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { llamaRuntimeFiles } from "./stage-llama.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const update = args.includes("--update");
const defaultApps = process.arch === "arm64"
  ? [join(here, "../release/mac-arm64/Key.app"), join(here, "../release/mac/Key.app")]
  : [join(here, "../release/mac/Key.app"), join(here, "../release/mac-arm64/Key.app")];
const app = resolve(args.find((arg) => !arg.startsWith("--")) ?? defaultApps.find((p) => existsSync(p)) ?? defaultApps[0]);
const resources = join(app, "Contents/Resources");
const budgetPath = join(here, "package-budget.json");
const problems = [];
if (!existsSync(resources)) throw new Error(`No packaged app at ${app}. Run npm run dist:mac first.`);

// 1. Symbols. A stripped binary keeps a handful of names; an unstripped host has over 100,000.
const rustBinaries = [...readdirSync(join(resources, "backend")).filter((name) => name.startsWith("key-")).map((name) => `backend/${name}`), "bin/key"];
for (const binary of rustBinaries) {
  const count = execFileSync("nm", ["-U", join(resources, binary)], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean).length;
  if (count > 100) problems.push(`${binary} has ${count} symbols: it was not built stripped (scripts/build-backend.mjs --release).`);
}

// 2. What app.asar holds.
const { listPackage } = createRequire(import.meta.url)("@electron/asar");
const allowed = new Set(["main", "preload", "renderer"]);
const folders = new Set();
for (const entry of listPackage(join(resources, "app.asar"))) {
  const parts = entry.split(/[\\/]/).filter(Boolean);
  if (parts[0] === "out" && parts[1]) folders.add(parts[1]);
  else if (parts[0] !== "out" && parts[0] !== "package.json") problems.push(`app.asar holds ${parts[0]}: only out/ and package.json belong in it.`);
}
for (const folder of folders) if (!allowed.has(folder)) problems.push(`app.asar holds out/${folder}: only out/main, out/preload and out/renderer are part of the app.`);
for (const folder of allowed) if (!folders.has(folder)) problems.push(`app.asar is missing out/${folder}.`);

// 3. llama.cpp: exactly what llama-server needs, and it starts.
const llama = join(resources, "backend/llama");
const needed = llamaRuntimeFiles(llama);
const extra = readdirSync(llama).filter((name) => !needed.includes(name));
if (extra.length) problems.push(`backend/llama holds files llama-server does not need: ${extra.join(", ")}.`);
try {
  execFileSync(join(llama, "llama-server"), ["--version"], { stdio: "ignore", timeout: 30_000 });
} catch (error) {
  problems.push(`backend/llama/llama-server does not start (${error.message.split("\n")[0]}).`);
}

// 4. Sizes, in MB on disk.
const megabytes = (path) => Number(execFileSync("du", ["-sk", path], { encoding: "utf8" }).split("\t")[0]) / 1024;
const sizes = { "Key.app": megabytes(app), "Contents/Frameworks": megabytes(join(app, "Contents/Frameworks")) };
for (const name of readdirSync(resources)) {
  if (name === "backend") for (const inner of readdirSync(join(resources, name))) sizes[`Contents/Resources/backend/${inner}`] = megabytes(join(resources, name, inner));
  else sizes[`Contents/Resources/${name}`] = megabytes(join(resources, name));
}
if (update) {
  const budget = Object.fromEntries(Object.entries(sizes).sort(([a], [b]) => a.localeCompare(b)).map(([name, size]) => [name, Math.ceil(Math.max(size * 1.05, size + 1))]));
  writeFileSync(budgetPath, `${JSON.stringify(budget, null, 2)}\n`);
  console.log(`Wrote ${budgetPath} from ${app} (${sizes["Key.app"].toFixed(0)} MB).`);
} else {
  const budget = JSON.parse(readFileSync(budgetPath, "utf8"));
  for (const [name, size] of Object.entries(sizes)) {
    if (!(name in budget)) problems.push(`${name} (${size.toFixed(1)} MB) is not in package-budget.json: a new resource needs a line there.`);
    else if (size > budget[name]) problems.push(`${name} is ${size.toFixed(1)} MB, over its ${budget[name]} MB budget.`);
  }
}

if (problems.length) {
  console.error(`Key.app did not pass its package check:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
  process.exit(1);
}
console.log(`Key.app passed its package check: ${sizes["Key.app"].toFixed(0)} MB, ${rustBinaries.length} stripped binaries, ${needed.length} llama.cpp files.`);
