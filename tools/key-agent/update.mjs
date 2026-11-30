import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const digest = (data) => createHash("sha256").update(data).digest("hex");
function safePath(path) {
  if (typeof path !== "string" || !path || isAbsolute(path) || path.includes("\\") || path.split("/").some((p) => !p || p === "." || p === ".." || p === ".git")) throw new Error(`Unsafe extraction path: ${path}`);
  return path;
}
function run(command, args, cwd, extraEnv = {}) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", timeout: 30_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_DIR: undefined, GIT_INDEX_FILE: undefined, GIT_WORK_TREE: undefined, ...extraEnv } });
  if (result.error || result.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}
export function readRecord(root = ROOT) {
  const record = JSON.parse(readFileSync(join(root, "vendor/key-agent/upstream.json"), "utf8"));
  if (!/^[a-f0-9]{40}$/.test(record.commit) || !Array.isArray(record.files) || !record.files.length) throw new Error("Invalid upstream record");
  if (record.path !== "vendor/key-agent" || record.patches !== "vendor/patches/key-agent") throw new Error("Unexpected fork paths");
  const seen = new Set();
  for (const file of record.files) {
    safePath(file.path);
    if (file.path === "upstream.json" || seen.has(file.path) || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("Invalid source file record");
    seen.add(file.path);
  }
  return record;
}
function patchSeries(root, record) {
  const directory = join(root, record.patches);
  const patches = readFileSync(join(directory, "series"), "utf8").split(/\r?\n/).map((line) => line.split("#")[0].trim()).filter(Boolean);
  if (!patches.length || new Set(patches).size !== patches.length) throw new Error("Invalid patch series");
  return patches.map((name) => join(directory, safePath(name)));
}
function files(directory, prefix = "") {
  return readdirSync(directory).sort().flatMap((name) => {
    const path = join(directory, name);
    if (lstatSync(path).isSymbolicLink()) throw new Error(`Unexpected symlink: ${path}`);
    return lstatSync(path).isDirectory() ? files(path, `${prefix}${name}/`) : [`${prefix}${name}`];
  });
}
function build(root, source, record, commit, checkHashes) {
  // Stage on the same filesystem; a failed export or patch cannot touch the old tree.
  const work = mkdtempSync(join(root, "vendor/.key-agent-build-"));
  const next = { ...record, commit, files: [] };
  try {
    for (const file of record.files) {
      const entry = run("git", ["ls-tree", commit, "--", file.path], source);
      if (!/^100(?:644|755) blob /.test(entry)) throw new Error(`Missing or non-regular source: ${file.path}`);
      const content = run("git", ["show", `${commit}:${file.path}`], source);
      const sha256 = digest(content);
      if (checkHashes && sha256 !== file.sha256) throw new Error(`Source checksum mismatch: ${file.path}`);
      next.files.push({ path: file.path, sha256 });
      const destination = join(work, file.path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, content);
    }
    // Inside Key's checkout, git apply would resolve paths against Key's root and
    // silently skip every file outside the staging directory. Stop discovery here.
    const isolated = { GIT_CEILING_DIRECTORIES: dirname(work) };
    for (const patch of patchSeries(root, record)) {
      run("git", ["apply", "--check", patch], work, isolated);
      run("git", ["apply", patch], work, isolated);
    }
    // Force a complete file/symlink walk before installation.
    files(work);
    writeFileSync(join(work, "upstream.json"), `${JSON.stringify(next, null, 2)}\n`);
    return work;
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
}
export function operate(command, { root = ROOT, source = join(root, "target/t3code-upstream"), ref, fetch = false } = {}) {
  const record = readRecord(root);
  if (fetch) {
    if (!["update", "check"].includes(command)) throw new Error("--fetch is only valid with check/update");
    run("git", ["fetch", "origin"], source);
  }
  if (command === "check") {
    const head = run("git", ["rev-parse", fetch ? "origin/main" : "HEAD"], source).trim();
    return { pinned: record.commit, upstream: head, changed: head !== record.commit };
  }
  if (!["verify", "rebuild", "update"].includes(command)) throw new Error(`Unknown command: ${command}`);
  if (ref && command !== "update") throw new Error("--ref is only valid with update");
  const commit = command === "update" ? run("git", ["rev-parse", "--verify", "--end-of-options", `${ref ?? "origin/main"}^{commit}`], source).trim() : record.commit;
  const work = build(root, source, record, commit, command !== "update");
  const destination = join(root, record.path);
  try {
    if (command === "verify") {
      const expected = files(work);
      const actual = files(destination);
      if (JSON.stringify(expected) !== JSON.stringify(actual) || expected.some((file) => digest(readFileSync(join(work, file))) !== digest(readFileSync(join(destination, file))))) throw new Error("Fork has drifted from upstream + patches");
    } else {
      const backup = mkdtempSync(join(root, "vendor/.key-agent-backup-"));
      const saved = join(backup, "tree");
      try {
        renameSync(destination, saved);
        try { renameSync(work, destination); } catch (error) { renameSync(saved, destination); throw error; }
      } finally { rmSync(backup, { recursive: true, force: true }); }
    }
    return { commit, files: files(destination).length };
  } finally {
    if (existsSync(work)) rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, ...args] = process.argv.slice(2);
    const options = {};
    for (let index = 0; index < args.length; index++) {
      if (args[index] === "--fetch") options.fetch = true;
      else if (["--source", "--ref"].includes(args[index]) && args[index + 1]) options[args[index++].slice(2)] = args[index];
      else throw new Error(`Unknown or incomplete option: ${args[index]}`);
    }
    console.log(JSON.stringify(operate(command, options)));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
