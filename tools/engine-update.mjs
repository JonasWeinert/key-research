#!/usr/bin/env node
// Keeps Key's on-demand engines (crates/key-models/manifest.json `engines`) in step with their
// upstream releases, as tools/vendor-update.mjs does for vendored code.
//
//   node tools/engine-update.mjs check [id] [--strict]
//       Reports engines whose upstream (GitHub `release.github`) has a newer release than the
//       pinned `version`. Offline-tolerant: an unreachable GitHub is a warning. --strict exits 1
//       when something is outdated or could not be checked.
//   node tools/engine-update.mjs update <id> --version X [--revision <commit>] [--dry-run]
//       Downloads each platform's release assets for version X (the pinned upstream URLs with
//       the version replaced), records their sizes and SHA-256 and the new version. Key's
//       Hugging Face mirror (`repo`) must then hold the same files at `<platform>/<name>`:
//       upload them there and pass the mirror's commit as --revision (until then the pinned
//       revision stays and the store falls back to the upstream URLs, which match the hashes).
//   node tools/engine-update.mjs verify [id]
//       Offline: every engine names a version, a mirror revision, a licence, the plugin it
//       serves, and for each platform its files (size, 64-hex SHA-256) and a binary.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "crates/key-models/manifest.json");
const USER_AGENT = "key-engine-check (engine-update.mjs)";

const load = () => JSON.parse(readFileSync(manifestPath, "utf8"));
const save = (manifest) => writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
const flag = (args, name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const tagOf = (engine, version) => engine.release.tag.replaceAll("{version}", version);
const versionOf = (engine, tag) => {
  const [before, after] = engine.release.tag.split("{version}");
  return tag.startsWith(before) && tag.endsWith(after ?? "") ? tag.slice(before.length, tag.length - (after ?? "").length) : tag;
};

/** Compares dotted versions numerically (1.10 > 1.9). */
export function newer(a, b) {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

/** What an engine entry lacks (empty when complete). */
export function problems(engine) {
  const out = [];
  for (const key of ["id", "name", "title", "purpose", "version", "repo", "revision", "license", "licenseUrl", "upstream", "usedBy"]) if (!engine[key]) out.push(`${engine.id ?? "?"}: no ${key}`);
  if (/GPL/.test(engine.license ?? "") && !/LGPL/.test(engine.license)) out.push(`${engine.id}: ${engine.license} is not allowed (no GPL or AGPL)`);
  const platforms = Object.entries(engine.platforms ?? {});
  if (!platforms.length) out.push(`${engine.id}: no platforms`);
  for (const [name, p] of platforms) {
    if (!p.binary) out.push(`${engine.id} ${name}: no binary`);
    if (!p.files?.length) out.push(`${engine.id} ${name}: no files`);
    for (const f of p.files ?? []) {
      if (!(f.size > 0)) out.push(`${engine.id} ${name} ${f.path}: no size`);
      if (!/^[0-9a-f]{64}$/.test(f.sha256 ?? "")) out.push(`${engine.id} ${name} ${f.path}: no SHA-256`);
    }
    if (p.archive && !p.files?.some((f) => f.path === p.archive)) out.push(`${engine.id} ${name}: archive ${p.archive} is not one of its files`);
  }
  return out;
}

async function latest(engine) {
  const response = await fetch(`https://api.github.com/repos/${engine.release.github}/releases/latest`, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return versionOf(engine, (await response.json()).tag_name);
}

async function check(id, strict) {
  let bad = false;
  for (const engine of load().engines.filter((e) => !id || e.id === id)) {
    if (!engine.release) {
      console.log(`${engine.id} ${engine.version}: no release source recorded`);
      continue;
    }
    try {
      const version = await latest(engine);
      if (newer(version, engine.version)) {
        bad = true;
        console.log(`${engine.id}: ${engine.version} → ${version} (node tools/engine-update.mjs update ${engine.id} --version ${version})`);
      } else console.log(`${engine.id} ${engine.version}: current`);
    } catch (e) {
      bad = true;
      console.warn(`${engine.id}: could not check (${e.message})`);
    }
  }
  if (strict && bad) process.exit(1);
}

async function update(id, args) {
  const version = flag(args, "--version");
  if (!id || !version) throw new Error("update <id> --version X");
  const manifest = load();
  const engine = manifest.engines.find((e) => e.id === id);
  if (!engine) throw new Error(`No engine ${id}`);
  const from = engine.version;
  for (const [name, platform] of Object.entries(engine.platforms)) {
    for (const file of platform.files) {
      if (!file.upstream) throw new Error(`${id} ${name} ${file.path}: no upstream URL to update from`);
      const url = file.upstream.replaceAll(from, version).replaceAll(tagOf(engine, from), tagOf(engine, version));
      console.log(`${name}: ${url}`);
      const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, redirect: "follow" });
      if (!response.ok) throw new Error(`${url} answered ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      Object.assign(file, { path: file.path.replaceAll(from, version), size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), upstream: url });
    }
    if (platform.archive) platform.archive = platform.archive.replaceAll(from, version);
    platform.binary = platform.binary.replaceAll(from, version);
  }
  engine.version = version;
  const revision = flag(args, "--revision");
  if (revision) engine.revision = revision;
  else console.warn(`Upload the files to https://huggingface.co/${engine.repo} and pass its commit as --revision; ${engine.revision} stays until then.`);
  const issues = problems(engine);
  if (issues.length) throw new Error(issues.join("\n"));
  if (args.includes("--dry-run")) console.log(JSON.stringify(engine, null, 2));
  else save(manifest);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, id, ...rest] = process.argv.slice(2);
  const args = [id, ...rest].filter(Boolean);
  const named = id && !id.startsWith("--") ? id : undefined;
  try {
    if (command === "check") await check(named, args.includes("--strict"));
    else if (command === "update") await update(named, args);
    else if (command === "verify") {
      const issues = load().engines.filter((e) => !named || e.id === named).flatMap(problems);
      for (const issue of issues) console.error(issue);
      if (issues.length) process.exit(1);
      console.log("engines: complete");
    } else throw new Error("check [id] [--strict] | update <id> --version X [--revision C] [--dry-run] | verify [id]");
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
