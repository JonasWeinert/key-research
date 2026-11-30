import { builtinModules } from "node:module";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, readRecord } from "./update.mjs";

export const ATTRIBUTION = "key-agent is an unofficial fork based on the T3 Code source code; it is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const RUNTIME = ["selectionTransition.ts", "pathExpansion.ts", "processGroup.ts"].map((name) => `packages/provider-core/src/server/${name}`);
const ALLOWED = new Set(["LICENSE", "README.md", "package.json", "upstream.json", ...RUNTIME]);
const BRAND = /\bT3\b|t3code|t3\.codes|@t3tools|T3Wordmark/i;
const read = (root, path) => readFileSync(join(root, "vendor/key-agent", path), "utf8");
export function audit(root = ROOT) {
  const record = readRecord(root);
  function walk(directory, prefix = "") {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error(`Unreviewed symlink: ${path}`);
      if (stat.isDirectory()) walk(path, `${prefix}${name}/`);
      else if (!ALLOWED.has(prefix + name)) throw new Error(`Unreviewed shipped file: ${prefix}${name}`);
    }
  }
  walk(join(root, "vendor/key-agent"));
  const license = read(root, "LICENSE");
  if (digest(license) !== record.files.find((file) => file.path === "LICENSE")?.sha256 || !license.includes("Copyright (c) 2026 T3 Tools Inc.")) throw new Error("Upstream licence/copyright changed");
  if (!read(root, "README.md").replace(/\s+/g, " ").includes(ATTRIBUTION)) throw new Error("Missing unofficial-fork attribution");
  const pkg = JSON.parse(read(root, "package.json"));
  if (pkg.name !== "@key-agent/kernel" || pkg.license !== "MIT") throw new Error("Invalid fork identity/licence");
  for (const key of ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies", "scripts"]) {
    if (Object.keys(pkg[key] ?? {}).length) throw new Error(`Unaudited kernel ${key}`);
  }
  for (const path of RUNTIME) {
    const code = read(root, path);
    if (BRAND.test(code)) throw new Error(`Upstream branding in runtime: ${path}`);
    for (const match of code.matchAll(/(?:from\s*|import\s*(?:\(\s*)?|require\s*\()\s*["']([^"']+)["']/g)) {
      if (!builtinModules.includes(match[1].replace(/^node:/, ""))) throw new Error(`Unaudited runtime import: ${match[1]}`);
    }
  }
  return { commit: record.commit, license: "MIT", runtimeFiles: RUNTIME.length, thirdPartyRuntimeDependencies: 0 };
}
export function notice(root = ROOT) {
  audit(root);
  return `key-agent: MIT\n${ATTRIBUTION}\n\n${read(root, "LICENSE")}`;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(audit())); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
