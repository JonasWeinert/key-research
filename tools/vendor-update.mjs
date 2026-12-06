#!/usr/bin/env node
// Keeps vendored third-party code in step with upstream (see vendor/README.md).
//
//   node tools/vendor-update.mjs check [name] [--strict]
//       Reports vendored trees with a newer upstream release. Offline-tolerant: an
//       unreachable registry is a warning. --strict exits 1 when something is outdated
//       (or could not be checked), for CI.
//   node tools/vendor-update.mjs verify <name>
//       Rebuilds pristine upstream + the patch series in a temporary directory and fails
//       when the vendored tree differs (someone edited it by hand).
//   node tools/vendor-update.mjs update <name> [--version X] [--no-test]
//       Fetches upstream version X (default: the recorded one), replaces the vendored
//       tree, re-applies the patch series (failing loudly on any conflict), updates the
//       version pins and vendor/upstream.json, and runs the crate's tests.
//   node tools/vendor-update.mjs update key-docx [--ref <commit|branch>] [--no-test]
//       Submodules (a fork Key maintains: vendor/key-docx, vendor/key-pptx): checks out the fork's branch
//       (or `--ref`), records the commit and the upstream commit it builds on, stages the new
//       pin and runs its tests. Key's patches are the fork's own commits; `verify` checks the
//       checkout is the recorded, clean commit on top of the recorded upstream one.
//   node tools/vendor-update.mjs update craft-i18n [--no-test]
//       Data (vendor/craft-i18n, not committed): fetches craft-i18n at the commit key-docx pins
//       (vendor/key-docx/craft-i18n.rev), keeps only what Key ships (language-data/ and the
//       licences), builds the bundled Language packs from its manifest (pinned URLs and SHA-256,
//       only the locales and licence classes upstream.json allows), records the checksums and
//       runs its smoke. `fetch craft-i18n` (what build-backend.mjs runs) makes the same tree at
//       the recorded commit and fails unless it matches the recorded checksums.
//   node tools/vendor-update.mjs check craft-libs
//       Lockstep (offline): both forks pin one craft-libs revision, plugins/org.key.office/crates/key-office (the
//       combined key-office-host) and its lock the same one; fails otherwise. `check` runs it too.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "vendor/upstream.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const USER_AGENT = "key-vendor-check (vendor-update.mjs)";

const fail = (message) => {
  console.error(`vendor-update: ${message}`);
  process.exit(1);
};

function entry(name) {
  const e = manifest[name];
  if (!e || name.startsWith("$")) fail(`unknown vendored tree "${name}" (see vendor/upstream.json)`);
  return e;
}

const semver = (v) => v.split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
const newer = (a, b) => {
  const [x, y] = [semver(a), semver(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

async function getJson(url) {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

const git = (args, cwd = root) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
/** The commit a remote branch is at (network; undefined offline). */
function remoteHead(url, branch) {
  const out = spawnSync("git", ["ls-remote", url, `refs/heads/${branch}`], { encoding: "utf8", timeout: 15_000 });
  return out.status === 0 ? out.stdout.split(/\s/)[0] || undefined : undefined;
}

async function latest(e) {
  if (e.kind === "crate") return (await getJson(`https://crates.io/api/v1/crates/${e.crate}`)).crate.max_stable_version;
  if (e.kind === "binary" && e.latest) {
    const tag = (await getJson(e.latest)).tag_name; // "chromium/7763"
    return tag;
  }
  return undefined;
}

async function check(only, strict) {
  let outdated = 0,
    unknown = 0;
  for (const [name, e] of Object.entries(manifest)) {
    if (name.startsWith("$") || (only && name !== only) || e.kind === "original") continue;
    if (e.kind === "lockstep") {
      const problem = lockstep(e);
      if (problem) fail(`${name}: ${problem}`);
      console.log(`${name}: ${e.pinnedBy.length} pins and ${e.lock} at ${lockstepRev(e).slice(0, 10)}`);
      continue;
    }
    if (e.kind === "data") {
      const pinned = dataPin(e);
      if (pinned !== e.commit) {
        outdated++;
        console.log(`${name}: recorded ${e.commit.slice(0, 10)}, ${e.pinnedBy} now pins ${pinned.slice(0, 10)} (update ${name})`);
      } else console.log(`${name}: at ${e.pinnedBy} (${pinned.slice(0, 10)})`);
      const head = remoteHead(e.repository, e.branch);
      if (!head) {
        unknown++;
        console.warn(`${name}: could not reach ${e.repository}; skipped`);
      } else if (head !== e.commit) console.log(`${name}: upstream ${e.branch} is at ${head.slice(0, 10)} (moves when key-docx moves craft-i18n.rev)`);
      continue;
    }
    if (e.kind === "submodule") {
      const fork = remoteHead(e.repository, e.branch);
      const upstream = e.upstream && remoteHead(e.upstream.repository, e.upstream.branch);
      if (!fork) {
        unknown++;
        console.warn(`${name}: could not reach ${e.repository}; skipped`);
        continue;
      }
      if (fork !== e.commit) {
        outdated++;
        console.log(`${name}: pinned ${e.commit.slice(0, 10)}, fork ${e.branch} is at ${fork.slice(0, 10)} (update ${name})`);
      } else console.log(`${name}: pinned to the fork's ${e.branch}`);
      if (upstream && upstream !== e.upstream.commit) console.log(`${name}: upstream ${e.upstream.branch} moved to ${upstream.slice(0, 10)} (merge it in the fork, then update ${name})`);
      continue;
    }
    try {
      const current = e.kind === "binary" ? e.build : e.version;
      const found = await latest(e);
      if (!found) continue;
      const isNewer = e.kind === "binary" ? found !== current && Number(found.split("/").pop()) > Number(current.split("/").pop()) : newer(found, current);
      if (isNewer) {
        outdated++;
        console.log(`${name}: ${current} → ${found} available`);
      } else console.log(`${name}: ${current} is current`);
    } catch (error) {
      unknown++;
      console.warn(`${name}: could not check upstream (${error.message}); skipped`);
    }
  }
  if (strict && (outdated || unknown)) process.exit(1);
}

// ---- Lockstep (craft-libs) ----------------------------------------------------------------------

/** The `rev`s a manifest or lock names for `repository` (git dependencies and patches). */
function gitRevs(file, repository) {
  const text = readFileSync(join(root, file), "utf8");
  const repo = repository.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const revs = new Set();
  for (const m of text.matchAll(new RegExp(`"${repo}(?:\\.git)?"[^}\\n]*rev\\s*=\\s*"([0-9a-f]{7,40})"`, "g"))) revs.add(m[1]);
  for (const m of text.matchAll(new RegExp(`git\\+${repo}(?:\\.git)?\\?rev=([0-9a-f]{7,40})`, "g"))) revs.add(m[1]);
  return revs;
}

/** The one revision every pin names (undefined when they disagree). */
function lockstepRev(e) {
  const all = new Set([...e.pinnedBy, e.lock].filter((f) => existsSync(join(root, f))).flatMap((f) => [...gitRevs(f, e.repository)]));
  return all.size === 1 ? [...all][0] : undefined;
}

/** Why the pins of a lockstep dependency disagree, or undefined when they agree. */
function lockstep(e) {
  const seen = [];
  for (const file of [...e.pinnedBy, e.lock]) {
    if (!existsSync(join(root, file))) return `${file} is missing (git submodule update --init vendor/key-docx vendor/key-pptx)`;
    const revs = [...gitRevs(file, e.repository)];
    if (revs.length > 1) return `${file} pins ${revs.length} revisions (${revs.map((r) => r.slice(0, 10)).join(", ")}): one only`;
    if (revs.length === 1) seen.push([file, revs[0]]);
  }
  if (!seen.length) return `nothing pins ${e.repository}`;
  const differ = seen.filter(([, rev]) => rev !== seen[0][1]);
  if (differ.length)
    return `the pins differ: ${seen.map(([f, r]) => `${f} ${r.slice(0, 10)}`).join(", ")}. Move both forks to one revision (and plugins/org.key.office/crates/key-office/Cargo.toml), then update both submodules`;
  return undefined;
}

/** The crate archive: Cargo's download cache when it has it, else crates.io. */
async function crateArchive(e, version) {
  const registry = join(homedir(), ".cargo/registry/cache");
  if (existsSync(registry)) {
    for (const index of readdirSync(registry)) {
      const cached = join(registry, index, `${e.crate}-${version}.crate`);
      if (existsSync(cached)) return readFileSync(cached);
    }
  }
  const url = `https://static.crates.io/crates/${e.crate}/${e.crate}-${version}.crate`;
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) fail(`could not download ${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function patchSeries(e) {
  const dir = join(root, e.patches);
  const series = join(dir, "series");
  if (!existsSync(series)) return [];
  return readFileSync(series, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => join(dir, line.split("|")[0].trim()));
}

/** Pristine upstream (pruned) with the patch series applied, in a temporary directory. */
async function build(name, e, version) {
  const archive = await crateArchive(e, version);
  const sha256 = createHash("sha256").update(archive).digest("hex");
  if (version === e.version && e.sha256 && sha256 !== e.sha256) fail(`${e.crate} ${version}: checksum ${sha256} does not match the recorded ${e.sha256}`);
  const work = mkdtempSync(join(tmpdir(), `vendor-${name}-`));
  writeFileSync(join(work, "crate.tgz"), archive);
  execFileSync("tar", ["-xzf", join(work, "crate.tgz"), "-C", work]);
  const tree = join(work, `${e.crate}-${version}`);
  let commit;
  try {
    commit = JSON.parse(readFileSync(join(tree, ".cargo_vcs_info.json"), "utf8")).git?.sha1;
  } catch {}
  for (const path of e.prune ?? []) rmSync(join(tree, path), { recursive: true, force: true });
  for (const patch of patchSeries(e)) {
    const args = ["-p1", "--forward", "--batch", "--fuzz=0", "-d", tree, "-i", patch];
    const dry = spawnSync("patch", ["--dry-run", ...args], { encoding: "utf8" });
    if (dry.status !== 0) fail(`patch ${patch} does not apply to ${e.crate} ${version}:\n${dry.stdout}${dry.stderr}\nRefresh it against the new upstream (or drop it if upstream fixed the issue).`);
    execFileSync("patch", ["--quiet", ...args]);
  }
  return { work, tree, sha256, commit };
}

function upstreamNote(e, version, commit) {
  return `# ${e.crate} (vendored)

- Upstream: ${e.crate} ${version} from crates.io (https://static.crates.io/crates/${e.crate}/${e.crate}-${version}.crate),
  repository ${e.repository}${commit ? `, commit ${commit}` : ""}.
- This tree is that crate, pruned (${(e.prune ?? []).join(", ")}), with the patches in
  \`${e.patches}/series\` applied in order. Do not edit it by hand: add a patch and
  run \`node tools/vendor-update.mjs update ${Object.keys(manifest).find((k) => manifest[k] === e)} --version <same version>\`.
- Wired in through \`[patch.crates-io]\` in the root \`Cargo.toml\` and
  \`crates/key-desktop-host/Cargo.toml\`; dropping the fork is deleting those lines.

Generated by tools/vendor-update.mjs.
`;
}

/** A submodule's pending patches (`patches`): Key's changes not yet committed in the fork. Each
 *  must apply to the checkout as it is; one that is already in it has landed and leaves the series. */
function pendingPatches(name, e, dir) {
  if (!e.patches) return 0;
  const series = patchSeries(e);
  for (const patch of series) {
    const args = ["-p1", "--forward", "--batch", "--fuzz=0", "--dry-run", "-d", dir, "-i", patch];
    if (spawnSync("patch", args, { encoding: "utf8" }).status === 0) continue;
    const landed = spawnSync("patch", ["-p1", "--reverse", "--batch", "--fuzz=0", "--dry-run", "-d", dir, "-i", patch], { encoding: "utf8" }).status === 0;
    fail(landed ? `${patch} is already in ${e.path}: remove it from ${e.patches}/series` : `${patch} no longer applies to ${e.path}: refresh it against the fork`);
  }
  if (series.length) console.log(`${name}: ${series.length} pending patch(es) in ${e.patches} apply to the checkout (commit them in the fork, then drop them here)`);
  return series.length;
}

/** A submodule is clean, at the recorded commit (in the checkout and in Key's index), on top of the recorded upstream commit. */
function verifySubmodule(name, e) {
  const dir = join(root, e.path);
  if (!existsSync(join(dir, ".git"))) fail(`${e.path} is not checked out (git submodule update --init ${e.path})`);
  const head = git(["rev-parse", "HEAD"], dir);
  const pinned = git(["rev-parse", `:${e.path}`]);
  if (head !== e.commit) fail(`${e.path} is at ${head}, upstream.json records ${e.commit}`);
  if (pinned !== e.commit) fail(`Key's index pins ${e.path} to ${pinned}, upstream.json records ${e.commit}`);
  if (git(["status", "--porcelain"], dir)) fail(`${e.path} has local changes: commit them in the fork (Key's patches are its commits)`);
  if (e.upstream?.commit && spawnSync("git", ["merge-base", "--is-ancestor", e.upstream.commit, head], { cwd: dir }).status !== 0)
    fail(`${e.path} does not build on the recorded upstream commit ${e.upstream.commit}`);
  const patches = e.upstream?.commit ? git(["rev-list", "--count", `${e.upstream.commit}..${head}`], dir) : "?";
  console.log(`${name}: ${e.repository} ${head.slice(0, 10)} = upstream ${e.upstream?.commit?.slice(0, 10) ?? "?"} + ${patches} Key commits`);
  pendingPatches(name, e, dir);
}

function updateSubmodule(name, e, ref, test) {
  const dir = join(root, e.path);
  if (!existsSync(join(dir, ".git"))) execFileSync("git", ["submodule", "update", "--init", e.path], { cwd: root, stdio: "inherit" });
  if (git(["status", "--porcelain"], dir)) fail(`${e.path} has local changes: commit or stash them first`);
  execFileSync("git", ["fetch", "--quiet", e.repository, ref ?? e.branch], { cwd: dir, stdio: "inherit" });
  execFileSync("git", ["checkout", "--quiet", "--detach", "FETCH_HEAD"], { cwd: dir, stdio: "inherit" });
  const commit = git(["rev-parse", "HEAD"], dir);
  // The newest upstream commit the fork has merged.
  if (e.upstream && spawnSync("git", ["fetch", "--quiet", e.upstream.repository, e.upstream.branch], { cwd: dir, stdio: "inherit", timeout: 120_000 }).status === 0)
    e.upstream.commit = git(["merge-base", commit, "FETCH_HEAD"], dir);
  pendingPatches(name, e, dir);
  e.commit = commit;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  execFileSync("git", ["add", e.path, "vendor/upstream.json"], { cwd: root, stdio: "inherit" });
  console.log(`${name}: now ${commit.slice(0, 10)} (upstream ${e.upstream?.commit?.slice(0, 10) ?? "?"}); staged`);
  for (const [other, l] of Object.entries(manifest))
    if (l.kind === "lockstep" && l.pinnedBy.some((f) => f.startsWith(`${e.path}/`))) {
      const problem = lockstep(l);
      if (problem) console.warn(`vendor-update: ${other}: ${problem} (check fails until they agree)`);
    }
  if (test && e.test) {
    const run = spawnSync(e.test[0], e.test.slice(1), { cwd: root, stdio: "inherit" });
    if (run.status !== 0) fail(`${e.test.join(" ")} failed`);
  }
}

// ---- Data trees (craft-i18n's Language data) --------------------------------------------------
//
// The tree is never committed: it is made from the upstream archive at the pinned commit and
// checked against the recorded checksums, which are over the files (sha256 of the sorted
// "<sha256>  <path>" lines), so a re-compressed archive still verifies. Files are kept unmodified.

/** The commit the consumer pins (`pinnedBy`, e.g. vendor/key-docx/craft-i18n.rev). */
function dataPin(e) {
  const file = join(root, e.pinnedBy);
  if (!existsSync(file)) fail(`${e.pinnedBy} is missing (is vendor/key-docx checked out?)`);
  const rev = readFileSync(file, "utf8").trim();
  if (!/^[0-9a-f]{40}$/.test(rev)) fail(`${e.pinnedBy} does not hold a commit`);
  return rev;
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function* walk(dir, base = dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path, base);
    else if (entry.isFile()) yield relative(base, path).split("\\").join("/");
  }
}

/** Checksum of a tree: sha256 over its sorted "<sha256>  <path>" lines. */
function treeDigest(dir) {
  const lines = [...walk(dir)].sort().map((rel) => `${sha256(readFileSync(join(dir, rel)))}  ${rel}\n`);
  return { sha256: sha256(lines.join("")), files: lines.length, bytes: [...walk(dir)].reduce((n, rel) => n + statSync(join(dir, rel)).size, 0) };
}

async function download(url) {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(300_000) });
  if (!response.ok) fail(`could not download ${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** The `[[file]]` tables of craft-i18n's language-data/manifest.toml (plain `key = scalar` lines only). */
function parseManifest(text) {
  const files = [];
  let current;
  for (const [n, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "[[file]]") files.push((current = {}));
    else {
      const m = /^([A-Za-z0-9_]+)\s*=\s*(".*"|-?\d+|true|false)$/.exec(line);
      if (!m || !current) fail(`language-data/manifest.toml:${n + 1}: unexpected line (the format changed; teach parseManifest)`);
      current[m[1]] = JSON.parse(m[2]);
    }
  }
  return files;
}

/** craft-i18n's `checks/<locale>.toml` says `hidden = true` (kept out of its releases). */
function hiddenPack(data, locale) {
  const base = locale.split("-")[0];
  for (const l of [locale, base]) {
    const f = join(data, "checks", `${l}.toml`);
    if (existsSync(f)) return /^\s*hidden\s*=\s*true\b/m.test(readFileSync(f, "utf8"));
  }
  return false;
}

const tomlString = (s) => JSON.stringify(String(s));

/** One Language pack folder (craft-proof's layout: pack.toml, spelling.aff/.dic, hyphenation.pat,
 *  LICENCES/), from the manifest's pinned files. Every file must be in an allowed licence class. */
async function buildPack(e, data, files, locale, commit, cache, out) {
  const own = files.filter((f) => f.locale === locale);
  if (!own.length) fail(`no Language pack "${locale}" in craft-i18n's manifest`);
  if (hiddenPack(data, locale)) fail(`craft-i18n hides the "${locale}" pack (see language-data/checks/${locale}.toml); drop it from packs.locales`);
  const refused = own.filter((f) => !e.packs.classes.includes(f.class));
  if (refused.length)
    fail(`"${locale}" has files Key does not bundle (${[...new Set(refused.map((f) => `${f.licence}, ${f.class}`))].join("; ")}); see LICENSES.md (Language data)`);
  const dir = join(out, locale);
  mkdirSync(join(dir, "LICENCES"), { recursive: true });
  const names = { "spelling-aff": "spelling.aff", "spelling-dic": "spelling.dic", hyphenation: "hyphenation.pat" };
  const licenceTexts = [];
  for (const f of own) {
    const cached = join(cache, f.sha256);
    let bytes = existsSync(cached) ? readFileSync(cached) : undefined;
    if (!bytes || sha256(bytes) !== f.sha256) {
      bytes = await download(f.url);
      if (sha256(bytes) !== f.sha256 || bytes.length !== f.size) fail(`${f.url}: got ${bytes.length} bytes with SHA-256 ${sha256(bytes)}, the manifest pins ${f.size} bytes ${f.sha256}`);
      mkdirSync(cache, { recursive: true });
      writeFileSync(cached, bytes);
    }
    let target = names[f.kind];
    if (f.kind === "licence") {
      let name = basename(new URL(f.url).pathname);
      while (licenceTexts.includes(name)) name = `${f.kind}-${licenceTexts.length}-${name}`;
      licenceTexts.push(name);
      target = `LICENCES/${name}`;
    }
    if (!target) fail(`"${locale}": unknown manifest kind ${f.kind}`);
    if (existsSync(join(dir, target))) fail(`"${locale}": two ${f.kind} files`);
    writeFileSync(join(dir, target), bytes);
  }
  // The standard texts of the SPDX ids the files name (language-data/licences/<id>.txt).
  const licences = [...new Set(own.map((f) => f.licence))];
  const ids = [...new Set(licences.flatMap((l) => l.split(/\s+(?:AND|OR|WITH)\s+|[()]/).map((s) => s.trim()).filter(Boolean)))];
  for (const id of ids) {
    const text = join(data, "licences", `${id}.txt`);
    if (existsSync(text)) cpSync(text, join(dir, "LICENCES", `${id}.txt`));
  }
  const name = own.find((f) => f.name)?.name ?? locale;
  let toml = `# Built by Key's tools/vendor-update.mjs from craft-i18n ${commit} (language-data/manifest.toml); files unmodified.\n`;
  toml += `locale = ${tomlString(locale)}\nname = ${tomlString(name)}\nlicence = ${tomlString(licences.join(" AND "))}\nclass = ${tomlString("Embeddable")}\nversion = ${tomlString(commit)}\n`;
  for (const f of own) toml += `\n[[source]]\nkind = ${tomlString(f.kind)}\nurl = ${tomlString(f.url)}\ncommit = ${tomlString(f.commit)}\nsha256 = ${tomlString(f.sha256)}\nlicence = ${tomlString(f.licence)}\nclass = ${tomlString(f.class)}\n`;
  writeFileSync(join(dir, "pack.toml"), toml);
}

/** Every committed language-data file craft-proof may embed has an Embeddable row in craft-i18n's
 *  ATTRIBUTION.md (its own CI says the same; Key checks again because it ships the binary). */
function checkEmbedded(tree) {
  const attribution = readFileSync(join(tree, "ATTRIBUTION.md"), "utf8");
  const rows = new Map();
  for (const line of attribution.split("\n")) {
    const m = /^\| `(language-data\/[^`]+)` \|/.exec(line);
    if (m) rows.set(m[1], line.split("|").map((c) => c.trim()));
  }
  const data = join(tree, "language-data");
  for (const rel of walk(data)) {
    // Not data: the pack manifest and checks, the README and the standard licence texts.
    if (rel === "manifest.toml" || rel === "README.md" || rel.startsWith("checks/") || rel.startsWith("licences/")) continue;
    const row = rows.get(`language-data/${rel}`);
    if (!row) fail(`language-data/${rel} has no row in craft-i18n's ATTRIBUTION.md; decide its licence before Key embeds it`);
    if (row[5] !== "Embeddable") fail(`language-data/${rel} is ${row[5]} (${row[4]}); Key embeds Embeddable data only`);
  }
}

/** Make the data tree for `commit` in a temporary folder: { work, tree, packs }. */
async function buildData(e, commit) {
  const work = mkdtempSync(join(tmpdir(), "vendor-craft-i18n-"));
  const archive = join(work, "source.tar.gz");
  writeFileSync(archive, await download(e.source.replace("{commit}", commit)));
  execFileSync("tar", ["-xzf", archive, "-C", work]);
  const top = readdirSync(work).find((n) => n !== "source.tar.gz");
  const upstream = join(work, top);
  checkEmbedded(upstream);
  const tree = join(work, "tree");
  for (const keep of e.keep) {
    if (!existsSync(join(upstream, keep))) fail(`craft-i18n ${commit} has no ${keep}`);
    cpSync(join(upstream, keep), join(tree, keep), { recursive: true });
  }
  const data = join(tree, "language-data");
  const files = parseManifest(readFileSync(join(data, "manifest.toml"), "utf8"));
  const packs = join(work, "packs");
  mkdirSync(packs);
  for (const locale of e.packs.locales) await buildPack(e, data, files, locale, commit, join(root, e.path, ".cache"), packs);
  rmSync(join(work, top), { recursive: true, force: true });
  rmSync(archive);
  return { work, tree, packs };
}

/** Replace vendor/craft-i18n's fetched content with the built tree. */
function install(e, built, commit, digests) {
  const target = join(root, e.path);
  for (const keep of e.keep) rmSync(join(target, keep), { recursive: true, force: true });
  for (const keep of e.keep) renameSync(join(built.tree, keep), join(target, keep));
  rmSync(join(root, e.packs.path), { recursive: true, force: true });
  renameSync(built.packs, join(root, e.packs.path));
  rmSync(built.work, { recursive: true, force: true });
  writeFileSync(join(target, ".fetched"), `${JSON.stringify({ commit, sha256: digests.data.sha256, packs: digests.packs.sha256 })}\n`);
}

const digestsOf = (built) => ({ data: treeDigest(built.tree), packs: treeDigest(built.packs) });

/** `fetch`: the recorded tree, verified; nothing to do when the stamp says it is already there. */
async function fetchData(name, e) {
  const stamp = join(root, e.path, ".fetched");
  try {
    const s = JSON.parse(readFileSync(stamp, "utf8"));
    if (s.commit === e.commit && s.sha256 === e.sha256 && s.packs === e.packs.sha256) return console.log(`${name}: ${e.commit.slice(0, 10)} is in place`);
  } catch {}
  console.log(`${name}: fetching ${e.repository} ${e.commit.slice(0, 10)} and its Language packs`);
  const built = await buildData(e, e.commit);
  const d = digestsOf(built);
  if (d.data.sha256 !== e.sha256) fail(`${name} ${e.commit}: the files' checksum ${d.data.sha256} does not match the recorded ${e.sha256}`);
  if (d.packs.sha256 !== e.packs.sha256) fail(`${name}: the Language packs' checksum ${d.packs.sha256} does not match the recorded ${e.packs.sha256}`);
  install(e, built, e.commit, d);
  console.log(`${name}: ${d.data.files} files and ${e.packs.locales.length} Language packs (${(d.packs.bytes / 1048576).toFixed(1)} MB) in ${e.path}`);
}

/** `verify`: the recorded commit is the one key-docx pins, and the fetched tree is unchanged. */
function verifyData(name, e) {
  const pinned = dataPin(e);
  if (pinned !== e.commit) fail(`${e.pinnedBy} pins ${pinned}, upstream.json records ${e.commit} (update ${name})`);
  if (!existsSync(join(root, e.path, "language-data"))) fail(`${name} isn't fetched yet: run node tools/vendor-update.mjs fetch ${name}`);
  const data = treeDigest(join(root, e.path, "language-data"));
  // The tree's digest covers every kept path, as the build makes it.
  const kept = mkdtempSync(join(tmpdir(), "vendor-verify-"));
  for (const keep of e.keep) cpSync(join(root, e.path, keep), join(kept, keep), { recursive: true });
  const tree = treeDigest(kept);
  rmSync(kept, { recursive: true, force: true });
  const packs = treeDigest(join(root, e.packs.path));
  if (tree.sha256 !== e.sha256) fail(`${e.path} differs from craft-i18n ${e.commit} (checksum ${tree.sha256}, recorded ${e.sha256}); run fetch ${name}`);
  if (packs.sha256 !== e.packs.sha256) fail(`${e.packs.path} differs from the recorded packs (checksum ${packs.sha256}, recorded ${e.packs.sha256}); run fetch ${name}`);
  console.log(`${name}: craft-i18n ${e.commit.slice(0, 10)} (= ${e.pinnedBy}), ${data.files} Language data files, packs ${e.packs.locales.join(", ")}`);
}

/** `update`: move to the commit key-docx pins now (and the current packs list), recording the checksums. */
async function updateData(name, e, test) {
  const commit = dataPin(e);
  const built = await buildData(e, commit);
  const d = digestsOf(built);
  install(e, built, commit, d);
  Object.assign(e, { commit, sha256: d.data.sha256, files: d.data.files });
  Object.assign(e.packs, { sha256: d.packs.sha256, bytes: d.packs.bytes });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`${name}: now craft-i18n ${commit.slice(0, 10)}, ${d.data.files} files; packs ${e.packs.locales.join(", ")} (${(d.packs.bytes / 1048576).toFixed(1)} MB)`);
  if (test && e.test) {
    const run = spawnSync(e.test[0], e.test.slice(1), { cwd: root, stdio: "inherit" });
    if (run.status !== 0) fail(`${e.test.join(" ")} failed`);
  }
}

async function verify(name) {
  const e = entry(name);
  if (e.kind === "data") return verifyData(name, e);
  if (e.kind === "submodule") return verifySubmodule(name, e);
  if (e.kind === "lockstep") {
    const problem = lockstep(e);
    if (problem) fail(`${name}: ${problem}`);
    return console.log(`${name}: every pin is ${lockstepRev(e).slice(0, 10)}`);
  }
  if (e.kind !== "crate" || !e.patches) fail(`${name} has no patch series to verify`);
  const { work, tree } = await build(name, e, e.version);
  writeFileSync(join(tree, "UPSTREAM.md"), readFileSync(join(root, e.path, "UPSTREAM.md")));
  const diff = spawnSync("diff", ["-r", "-q", "-x", ".cargo-ok", "-x", ".gitattributes", "-x", ".github", "-x", ".gitignore", tree, join(root, e.path)], { encoding: "utf8" });
  rmSync(work, { recursive: true, force: true });
  if (diff.status !== 0) fail(`${e.path} differs from ${e.crate} ${e.version} + patches:\n${diff.stdout}${diff.stderr}`);
  console.log(`${name}: matches ${e.crate} ${e.version} + ${patchSeries(e).length} patches`);
}

async function update(name, version, test, ref) {
  const e = entry(name);
  if (e.kind === "submodule") return updateSubmodule(name, e, ref ?? version, test);
  if (e.kind === "lockstep") fail(`${name} is pinned by the forks: move it there (${e.pinnedBy.join(", ")}), then update both submodules`);
  if (e.kind === "data") {
    if (version || ref) fail(`${name} follows ${e.pinnedBy}; move that pin in key-docx instead of passing --version/--ref`);
    return updateData(name, e, test);
  }
  if (e.kind !== "crate") fail(`${name} is a ${e.kind}; update it with ${e.fetch ?? "its own script"}`);
  version ||= e.version;
  const { work, tree, sha256, commit } = await build(name, e, version);
  writeFileSync(join(tree, "UPSTREAM.md"), upstreamNote(e, version, commit));
  const target = join(root, e.path);
  rmSync(target, { recursive: true, force: true });
  cpSync(tree, target, { recursive: true });
  rmSync(work, { recursive: true, force: true });
  for (const pin of e.pins ?? []) {
    const path = join(root, pin);
    const text = readFileSync(path, "utf8");
    const next = text.replace(new RegExp(`(^${e.crate}\\s*=\\s*\\{[^}\\n]*version\\s*=\\s*")=?[^"]+(")`, "m"), `$1=${version}$2`);
    if (next === text && !text.includes(`"=${version}"`)) fail(`could not update the ${e.crate} pin in ${pin}`);
    writeFileSync(path, next);
  }
  Object.assign(e, { version, sha256, commit, source: `https://static.crates.io/crates/${e.crate}/${e.crate}-${version}.crate` });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`${name}: now ${e.crate} ${version} + ${patchSeries(e).length} patches`);
  if (test && e.test) {
    const run = spawnSync(e.test[0], e.test.slice(1), { cwd: root, stdio: "inherit" });
    if (run.status !== 0) fail(`${e.test.join(" ")} failed`);
  }
}

const [command, ...rest] = process.argv.slice(2);
const flag = (name) => rest.includes(name);
const option = (name) => {
  const at = rest.indexOf(name);
  return at >= 0 ? rest[at + 1] : undefined;
};
const positional = rest.filter((arg, i) => !arg.startsWith("--") && !(i > 0 && (rest[i - 1] === "--version" || rest[i - 1] === "--ref")))[0];

if (command === "check") await check(positional, flag("--strict"));
else if (command === "verify") await verify(positional ?? fail("verify <name>"));
else if (command === "update") await update(positional ?? fail("update <name> [--version X]"), option("--version"), !flag("--no-test"), option("--ref"));
else if (command === "fetch") {
  const name = positional ?? fail("fetch <name>");
  const e = entry(name);
  if (e.kind !== "data") fail(`${name} is a ${e.kind}; only data trees are fetched`);
  await fetchData(name, e);
} else {
  console.log("usage: vendor-update.mjs check [name] [--strict] | verify <name> | update <name> [--version X | --ref R] [--no-test] | fetch <data tree>");
  process.exit(command ? 1 : 0);
}
