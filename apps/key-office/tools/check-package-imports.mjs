#!/usr/bin/env node
// Plugin packages (plugins/org.key.*) have no node_modules of their own. A bare npm import from a
// package's ui/, main/ or tests/ resolves only when the app names it twice
// (docs/architecture/plugin-packages.md §4, "Bare imports"):
//   1. apps/key/package-dedupe.ts `DEDUPE`: Vite, electron-vite and vitest resolve it from the
//      app for every importer (one copy, the app's version);
//   2. apps/key/tsconfig.json `paths`: TypeScript finds its types from outside the app.
// This check fails when either is missing, naming the file and the line to add.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, relative, resolve } from "node:path";

const office = resolve(import.meta.dirname, "..");
const repo = resolve(office, "../..");
const app = join(office, "apps/key");

// Specifiers that are not npm packages from node_modules: the app's own source aliases (they map
// into the repository; `@tauri-apps/api/*` is the app's shim, aliased in the Vite configs), the
// test runner and Electron (provided by the runtime, never bundled).
const NOT_NPM = [/^@key\//, /^@key-reader\//, /^@tauri-apps\/api\//, /^vitest$/, /^electron$/];
// Same folders as tsconfig.json's include and exclude.
const EXCLUDED = [/^plugins\/org\.key\.pdf\/ui\/reader\//, /^plugins\/org\.key\.office\/ui\/[^/]+\/dev\//, /\/node_modules\//];

function dedupeList() {
  const source = readFileSync(join(app, "package-dedupe.ts"), "utf8");
  const block = source.slice(source.indexOf("export const DEDUPE"), source.indexOf("];", source.indexOf("export const DEDUPE")));
  return [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

function pathKeys() {
  // tsconfig.json has comments; strip them before parsing the paths block.
  const text = readFileSync(join(app, "tsconfig.json"), "utf8").replace(/^\s*\/\/.*$/gm, "");
  const paths = JSON.parse(text).compilerOptions.paths;
  return Object.keys(paths);
}

function files(dir, out = []) {
  let entries;
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    const path = join(dir, name);
    if (name === "node_modules") continue;
    if (statSync(path).isDirectory()) files(path, out);
    else if (/\.(ts|tsx|mts|mjs|js|jsx)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(path);
  }
  return out;
}

const IMPORT = /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?(?:[^'"`;]*?\sfrom\s*)?["']([^"'.\/][^"']*)["']|import\(\s*["']([^"'.\/][^"']*)["']\s*\)|vi\.mock\(\s*["']([^"'.\/][^"']*)["']/g;

export function packageName(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

export function matchesPath(specifier, keys) {
  return keys.some((key) => key === specifier || (key.endsWith("/*") && specifier.startsWith(key.slice(0, -1))));
}

export function check() {
  const dedupe = new Set(dedupeList());
  const keys = pathKeys();
  const builtins = new Set(builtinModules);
  const problems = [];
  const plugins = readdirSync(join(repo, "plugins")).filter((name) => name.startsWith("org.key."));
  for (const plugin of plugins) {
    for (const part of ["ui", "main", "tests"]) {
      for (const file of files(join(repo, "plugins", plugin, part))) {
        const rel = relative(repo, file);
        if (EXCLUDED.some((re) => re.test(rel))) continue;
        const source = readFileSync(file, "utf8");
        for (const match of source.matchAll(IMPORT)) {
          const specifier = match[1] ?? match[2] ?? match[3];
          if (!specifier || specifier.startsWith("node:") || builtins.has(packageName(specifier))) continue;
          if (NOT_NPM.some((re) => re.test(specifier))) continue;
          const line = source.slice(0, match.index).split("\n").length;
          const name = packageName(specifier);
          if (!dedupe.has(name) && !dedupe.has(specifier)) problems.push(`${rel}:${line}: "${specifier}" — add "${name}" to DEDUPE in apps/key/package-dedupe.ts`);
          if (!matchesPath(specifier, keys)) problems.push(`${rel}:${line}: "${specifier}" — add a "${specifier}" (or "${name}/*") entry to apps/key/tsconfig.json paths`);
        }
      }
    }
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = check();
  if (problems.length) {
    console.error(`Bare imports from plugin packages the app does not resolve (docs/architecture/plugin-packages.md §4):\n${problems.join("\n")}`);
    process.exit(1);
  }
  console.log("check-package-imports: every bare import from a plugin package is in DEDUPE and tsconfig paths");
}
