import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ATTRIBUTION, audit, notice } from "./audit.mjs";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "key-agent-audit-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(ROOT, "vendor/key-agent"), join(root, "vendor/key-agent"), { recursive: true });
  return root;
}
test("retained runtime has no unaudited packages or branding and notices retain MIT text", () => {
  assert.equal(audit().thirdPartyRuntimeDependencies, 0);
  assert.ok(notice().includes(ATTRIBUTION));
  assert.ok(notice().endsWith(readFileSync(join(ROOT, "vendor/key-agent/LICENSE"), "utf8")));
  const generator = readFileSync(join(ROOT, "apps/key-office/tools/gen-third-party-notices.mjs"), "utf8");
  assert.ok(generator.includes(ATTRIBUTION));
  assert.ok(generator.includes('readRepo("vendor/key-agent/LICENSE")'));
  const registry = JSON.parse(readFileSync(join(ROOT, "vendor/upstream.json")))["key-agent"];
  assert.equal(registry.record, "vendor/key-agent/upstream.json");
  assert.equal(registry.workflow, "tools/key-agent/update.mjs");
});
test("audit rejects branding and unreviewed assets", (t) => {
  const root = fixture(t);
  const file = join(root, "vendor/key-agent/packages/provider-core/src/server/processGroup.ts");
  const original = readFileSync(file, "utf8");
  writeFileSync(file, original + '\nexport const label = "T3 Code";\n');
  assert.throws(() => audit(root), /branding/);
  writeFileSync(file, original);
  writeFileSync(join(root, "vendor/key-agent/icon.svg"), "asset");
  assert.throws(() => audit(root), /Unreviewed shipped file/);
});
test("audit rejects dependencies and non-builtin imports even without a manifest entry", (t) => {
  const root = fixture(t);
  const path = join(root, "vendor/key-agent/package.json");
  const pkg = JSON.parse(readFileSync(path));
  writeFileSync(path, JSON.stringify({ ...pkg, dependencies: { effect: "4.1.6" } }));
  assert.throws(() => audit(root), /Unaudited kernel dependencies/);
  writeFileSync(path, JSON.stringify(pkg));
  const file = join(root, "vendor/key-agent/packages/provider-core/src/server/processGroup.ts");
  writeFileSync(file, readFileSync(file, "utf8") + '\nimport "unreviewed";\n');
  // Bare side-effect imports are also imports and must be audited.
  assert.throws(() => audit(root), /Unaudited runtime import/);
});
test("audit rejects modified licence and missing unofficial attribution", (t) => {
  const root = fixture(t);
  const path = join(root, "vendor/key-agent/LICENSE");
  const license = readFileSync(path, "utf8");
  writeFileSync(path, license.replace("Copyright", "Removed"));
  assert.throws(() => audit(root), /licence/);
  writeFileSync(path, license);
  writeFileSync(join(root, "vendor/key-agent/README.md"), "# key-agent\n");
  assert.throws(() => audit(root), /attribution/);
});
