// Audits what Key ships from the key-agent fork: only recorded upstream files and
// files the patch series adds, no T3 names or assets in code, imports limited to
// Node built-ins and `effect`, and a permissive licence for every package in the
// runtime's installed dependency closure.
import { builtinModules } from "node:module";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digest, readRecord } from "./update.mjs";

export const ATTRIBUTION = "key-agent is an unofficial fork based on the T3 Code source code; it is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const RUNTIME = "packages/key-agent-runtime";
const BRAND = /\bT3\b|t3code|t3\.codes|@t3tools|T3Wordmark/i;
/** Licences Key accepts for shipped code, as SPDX ids. */
export const PERMISSIVE = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "BlueOak-1.0.0", "MIT OR Apache-2.0", "(MIT OR Apache-2.0)", "Apache-2.0 OR MIT"]);
/** The runtime's only third-party runtime dependency, pinned exactly. */
const RUNTIME_DEPENDENCIES = { effect: "4.1.6" };
/** Build-only tools: they never enter the bundle. */
const BUILD_TOOLS = new Set(["esbuild", "typescript", "@types/node"]);
const read = (root, path) => readFileSync(join(root, "vendor/key-agent", path), "utf8");

/** Files the patch series creates (`--- /dev/null`). */
function patchedFiles(root) {
  const directory = join(root, "vendor/patches/key-agent");
  const added = new Set();
  for (const name of readdirSync(directory).filter((file) => file.endsWith(".patch"))) {
    const lines = readFileSync(join(directory, name), "utf8").split("\n");
    lines.forEach((line, index) => {
      if (line === "--- /dev/null" && lines[index + 1]?.startsWith("+++ b/")) added.add(lines[index + 1].slice(6));
    });
  }
  return added;
}

function importsOf(code) {
  return [...code.matchAll(/(?:^|[\s;])(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']|(?:^|[\s;(])import\s*\(?\s*["']([^"']+)["']|require\s*\(\s*["']([^"']+)["']/gm)].map((m) => m[1] ?? m[2] ?? m[3]);
}

function allowedImport(specifier, path) {
  if (specifier.startsWith(".")) return true;
  if (builtinModules.includes(specifier.replace(/^node:/, ""))) return true;
  if (specifier === "effect" || specifier.startsWith("effect/")) return true;
  return path === `${RUNTIME}/build.mjs` && specifier === "esbuild";
}

export function audit(root = ROOT) {
  const record = readRecord(root);
  const allowed = new Set(["upstream.json", ...record.files.map((file) => file.path), ...patchedFiles(root)]);
  const shipped = [];
  function walk(directory, prefix = "") {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error(`Unreviewed symlink: ${path}`);
      if (stat.isDirectory()) walk(path, `${prefix}${name}/`);
      else if (!allowed.has(prefix + name)) throw new Error(`Unreviewed shipped file: ${prefix}${name}`);
      else shipped.push(prefix + name);
    }
  }
  walk(join(root, "vendor/key-agent"));
  const license = read(root, "LICENSE");
  if (digest(license) !== record.files.find((file) => file.path === "LICENSE")?.sha256 || !license.includes("Copyright (c) 2026 T3 Tools Inc.")) throw new Error("Upstream licence/copyright changed");
  for (const readme of ["README.md", `${RUNTIME}/README.md`]) {
    if (!read(root, readme).replace(/\s+/g, " ").includes(ATTRIBUTION)) throw new Error(`Missing unofficial-fork attribution in ${readme}`);
  }
  const kernel = JSON.parse(read(root, "package.json"));
  if (kernel.name !== "@key-agent/kernel" || kernel.license !== "MIT") throw new Error("Invalid fork identity/licence");
  for (const key of ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies", "scripts"]) {
    if (Object.keys(kernel[key] ?? {}).length) throw new Error(`Unaudited kernel ${key}`);
  }
  const pkg = JSON.parse(read(root, `${RUNTIME}/package.json`));
  if (pkg.name !== "@key-agent/runtime" || pkg.license !== "MIT") throw new Error("Invalid runtime identity/licence");
  if (JSON.stringify(pkg.dependencies ?? {}) !== JSON.stringify(RUNTIME_DEPENDENCIES)) throw new Error("Unaudited runtime dependencies");
  for (const key of ["optionalDependencies", "peerDependencies"]) if (Object.keys(pkg[key] ?? {}).length) throw new Error(`Unaudited runtime ${key}`);
  for (const name of Object.keys(pkg.devDependencies ?? {})) if (!BUILD_TOOLS.has(name)) throw new Error(`Unaudited build tool: ${name}`);
  for (const path of shipped.filter((file) => /\.(?:ts|mjs|js|json)$/.test(file) && file !== "upstream.json")) {
    const code = read(root, path);
    if (BRAND.test(code)) throw new Error(`Upstream branding in runtime: ${path}`);
    if (path.endsWith(".json")) continue;
    for (const specifier of importsOf(code)) {
      if (!allowedImport(specifier, path)) throw new Error(`Unaudited runtime import: ${specifier} in ${path}`);
    }
  }
  return { commit: record.commit, license: "MIT", shippedFiles: shipped.length, runtimeDependencies: Object.keys(RUNTIME_DEPENDENCIES), thirdPartyRuntimeDependencies: Object.keys(RUNTIME_DEPENDENCIES).length };
}

function packageDir(from, name) {
  for (let directory = from; ; directory = dirname(directory)) {
    const candidate = join(directory, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    if (dirname(directory) === directory) throw new Error(`Runtime dependency ${name} is not installed`);
  }
}

/** Every package the runtime loads at run time, from an installed node_modules. */
export function runtimeClosure(modules) {
  const seen = new Map();
  const visit = (from, name) => {
    const directory = packageDir(from, name);
    const pkg = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) return;
    const licenseFile = readdirSync(directory).find((file) => /^(?:LICEN[CS]E|COPYING)(?:\.\w+)?$/i.test(file)) ?? null;
    const notices = readdirSync(directory).find((file) => /^THIRD[_-]PARTY[_-]NOTICES/i.test(file)) ?? null;
    seen.set(key, { name: pkg.name, version: pkg.version, license: typeof pkg.license === "string" ? pkg.license : null, directory, licenseFile, notices });
    for (const dependency of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) visit(directory, dependency);
  };
  for (const [name, version] of Object.entries(RUNTIME_DEPENDENCIES)) {
    visit(dirname(modules), name);
    const installed = [...seen.values()].find((entry) => entry.name === name);
    if (installed.version !== version) throw new Error(`${name} is ${installed.version}, not the pinned ${version}`);
  }
  return [...seen.values()];
}

/** Fails on any package without a permissive licence and its licence text. */
export function auditLicences(modules) {
  const closure = runtimeClosure(modules);
  for (const entry of closure) {
    if (!PERMISSIVE.has(entry.license)) throw new Error(`Non-permissive or undeclared licence: ${entry.name}@${entry.version} (${entry.license})`);
    if (!entry.licenseFile) throw new Error(`No licence text shipped with ${entry.name}@${entry.version}`);
  }
  return closure.map(({ name, version, license }) => ({ name, version, license }));
}

export function notice(root = ROOT, modules = null) {
  audit(root);
  let text = `key-agent: MIT\n${ATTRIBUTION}\n\n${read(root, "LICENSE")}`;
  if (modules) {
    auditLicences(modules);
    for (const entry of runtimeClosure(modules)) {
      text += `\n\n${entry.name} ${entry.version}: ${entry.license}\n\n${readFileSync(join(entry.directory, entry.licenseFile), "utf8")}`;
      if (entry.notices) text += `\n${readFileSync(join(entry.directory, entry.notices), "utf8")}`;
    }
  }
  return text;
}

/** Key's committed third-party notices (apps/key/build/THIRD-PARTY-NOTICES.txt, which packaging
 *  ships): they carry the fork's attribution and MIT text and every runtime package's licence,
 *  and name no Anthropic SDK, which Key does not bundle (Claude Code runs as the user's CLI). */
export const NOTICES = "apps/key-office/apps/key/build/THIRD-PARTY-NOTICES.txt";
export function auditNotices(text, runtimePackages = [{ name: "effect", license: "MIT" }]) {
  if (!text.includes(ATTRIBUTION)) throw new Error("Notices lack the unofficial-fork attribution");
  if (!text.includes("Copyright (c) 2026 T3 Tools Inc.")) throw new Error("Notices lack the fork's MIT copyright");
  for (const { name, license } of runtimePackages) {
    if (!new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")} [0-9][^ ]* \\(in the key-agent runtime\\): ${license}$`, "m").test(text)) throw new Error(`Notices lack ${name} (${license})`);
  }
  const sdk = /@anthropic-ai\/|claude-agent-sdk|anthropic-sdk/i.exec(text);
  if (sdk) throw new Error(`Notices name an Anthropic SDK (${sdk[0]}); Key must not bundle one`);
  return true;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = audit();
    if (process.argv[2]) report.licences = auditLicences(resolve(process.argv[2]));
    report.notices = auditNotices(readFileSync(join(ROOT, NOTICES), "utf8"));
    console.log(JSON.stringify(report));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
