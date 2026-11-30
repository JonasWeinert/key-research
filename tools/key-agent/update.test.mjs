import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { digest, operate } from "./update.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "key-agent-update-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(ROOT, "vendor/key-agent"), join(root, "vendor/key-agent"), { recursive: true });
  cpSync(join(ROOT, "vendor/patches/key-agent"), join(root, "vendor/patches/key-agent"), { recursive: true });
  const source = join(root, "source");
  cpSync(join(ROOT, "vendor/key-agent"), source, { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: source, encoding: "utf8", env: { ...process.env, GIT_DIR: undefined, GIT_INDEX_FILE: undefined, GIT_WORK_TREE: undefined } }).trim();
  const series = readFileSync(join(root, "vendor/patches/key-agent/series"), "utf8").split("\n").map((line) => line.split("#")[0].trim()).filter(Boolean);
  for (const patch of series.reverse()) git("apply", "--reverse", join(root, "vendor/patches/key-agent", patch));
  rmSync(join(source, "upstream.json"));
  git("init", "--quiet");
  git("config", "user.name", "Kernel Test"); git("config", "user.email", "kernel@example.invalid");
  const commit = () => { git("add", "."); git("-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "Fixture source"); return git("rev-parse", "HEAD"); };
  const recordPath = join(root, "vendor/key-agent/upstream.json");
  const record = JSON.parse(readFileSync(recordPath, "utf8")); record.commit = commit();
  writeFileSync(recordPath, JSON.stringify(record));
  operate("rebuild", { root, source });
  return { root, source, git, commit, recordPath };
}
test("export verifies exact source hashes and detects both file and inventory drift", (t) => {
  const f = fixture(t);
  assert.equal(operate("verify", f).commit, JSON.parse(readFileSync(f.recordPath)).commit);
  writeFileSync(join(f.root, "vendor/key-agent/extra.txt"), "unexpected");
  assert.throws(() => operate("verify", f), /drifted/);
  rmSync(join(f.root, "vendor/key-agent/extra.txt"));
  writeFileSync(join(f.root, "vendor/key-agent/LICENSE"), "changed");
  assert.throws(() => operate("verify", f), /drifted/);
  operate("rebuild", f);
  const record = JSON.parse(readFileSync(f.recordPath)); record.files[0].sha256 = "0".repeat(64);
  writeFileSync(f.recordPath, JSON.stringify(record));
  assert.throws(() => operate("rebuild", f), /checksum mismatch/);
});
test("upstream movement is reported and a clean rebase reapplies the patch series", (t) => {
  const f = fixture(t);
  assert.equal(operate("check", f).changed, false);
  const path = "packages/provider-core/src/server/pathExpansion.ts";
  writeFileSync(join(f.source, path), readFileSync(join(f.source, path), "utf8") + "\n// Upstream fixture update.\n");
  const next = f.commit();
  assert.equal(operate("check", f).changed, true);
  assert.equal(operate("update", { ...f, ref: next }).commit, next);
  assert.equal(operate("verify", f).commit, next);
  assert.match(readFileSync(join(f.root, "vendor/key-agent/packages/provider-core/src/server/selectionTransition.ts"), "utf8"), /structural contract fields/);
});
test("conflicting upstream changes preserve the installed tree and version record", (t) => {
  const f = fixture(t);
  const before = readFileSync(f.recordPath, "utf8");
  const path = "packages/provider-core/src/server/selectionTransition.ts";
  const installed = readFileSync(join(f.root, "vendor/key-agent", path), "utf8");
  writeFileSync(join(f.source, path), "export const incompatible = true;\n");
  const next = f.commit();
  assert.throws(() => operate("update", { ...f, ref: next }), /patch|apply/);
  assert.equal(readFileSync(f.recordPath, "utf8"), before);
  assert.equal(readFileSync(join(f.root, "vendor/key-agent", path), "utf8"), installed);
  assert.equal(operate("verify", f).commit, JSON.parse(before).commit);
});
test("unsafe manifest paths cannot escape the staging directory", (t) => {
  const f = fixture(t);
  const record = JSON.parse(readFileSync(f.recordPath));
  record.files.push({ path: "../escape", sha256: digest("escape") });
  writeFileSync(f.recordPath, JSON.stringify(record));
  assert.throws(() => operate("rebuild", f), /Unsafe extraction path/);
});
test("explicit upstream watch fetches origin without moving the installed fork or checkout", (t) => {
  const f = fixture(t);
  f.git("branch", "-M", "main");
  const remote = join(f.root, "remote");
  execFileSync("git", ["clone", "--quiet", "--bare", f.source, remote]);
  f.git("remote", "add", "origin", remote);
  const original = f.git("rev-parse", "HEAD");
  const path = join(f.source,"packages/provider-core/src/server/processGroup.ts");
  writeFileSync(path, readFileSync(path,"utf8") + "\n// Upstream movement.\n");
  const next = f.commit(); f.git("push", "--quiet", "origin", "main");
  f.git("reset", "--quiet", "--hard", original);
  assert.deepEqual(operate("check", { ...f, fetch: true }), { pinned: original, upstream: next, changed: true });
  assert.equal(f.git("rev-parse", "HEAD"), original);
  assert.equal(JSON.parse(readFileSync(f.recordPath)).commit, original);
  assert.equal(operate("verify",f).commit, original);
});
