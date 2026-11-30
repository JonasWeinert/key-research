import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { ATTRIBUTION, NOTICES, audit, auditLicences, auditNotices, notice } from "./audit.mjs";
import { mkdirSync } from "node:fs";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "key-agent-audit-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(ROOT, "vendor/key-agent"), join(root, "vendor/key-agent"), { recursive: true });
  cpSync(join(ROOT, "vendor/patches/key-agent"), join(root, "vendor/patches/key-agent"), { recursive: true });
  return root;
}
test("retained runtime has no unaudited packages or branding and notices retain MIT text", () => {
  assert.deepEqual(audit().runtimeDependencies, ["effect"]);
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
test("audit rejects runtime dependencies beyond the pinned effect and unlisted build tools", (t) => {
  const root = fixture(t);
  const path = join(root, "vendor/key-agent/packages/key-agent-runtime/package.json");
  const pkg = JSON.parse(readFileSync(path));
  writeFileSync(path, JSON.stringify({ ...pkg, dependencies: { ...pkg.dependencies, "@anthropic-ai/claude-agent-sdk": "0.3.321" } }));
  assert.throws(() => audit(root), /Unaudited runtime dependencies/);
  writeFileSync(path, JSON.stringify({ ...pkg, devDependencies: { ...pkg.devDependencies, leftpad: "1.0.0" } }));
  assert.throws(() => audit(root), /Unaudited build tool/);
  writeFileSync(path, JSON.stringify(pkg));
  const file = join(root, "vendor/key-agent/packages/key-agent-runtime/src/types.ts");
  writeFileSync(file, readFileSync(file, "utf8") + '\nimport "@anthropic-ai/claude-agent-sdk";\n');
  assert.throws(() => audit(root), /Unaudited runtime import/);
});
test("the licence check walks the installed closure and fails on a non-permissive package", (t) => {
  const modules = join(mkdtempSync(join(tmpdir(), "key-agent-licences-")), "node_modules");
  t.after(() => rmSync(dirname(modules), { recursive: true, force: true }));
  const pkg = (name, fields, license = "MIT") => {
    const directory = join(modules, name);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "package.json"), JSON.stringify({ name, ...fields }));
    if (license) writeFileSync(join(directory, "LICENSE"), license);
    else rmSync(join(directory, "LICENSE"), { force: true });
  };
  pkg("effect", { version: "4.1.6", license: "MIT", dependencies: { helper: "1.0.0" } });
  pkg("helper", { version: "1.0.0", license: "ISC" });
  assert.deepEqual(auditLicences(modules).map((entry) => entry.name), ["effect", "helper"]);
  pkg("helper", { version: "1.0.0", license: "SEE LICENSE IN LICENSE.md" });
  assert.throws(() => auditLicences(modules), /Non-permissive.*helper/);
  pkg("helper", { version: "1.0.0", license: "MIT" }, null);
  assert.throws(() => auditLicences(modules), /No licence text/);
  pkg("effect", { version: "4.1.5", license: "MIT" });
  assert.throws(() => auditLicences(modules), /not the pinned 4.1.6/);
});

test("Key's committed notices carry key-agent and effect (MIT) and no Anthropic SDK", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const text = readFileSync(join(root, NOTICES), "utf8");
  assert.equal(auditNotices(text), true);
  assert.throws(() => auditNotices(text.replace(/^effect .*$/m, "")), /lack effect/);
  assert.throws(() => auditNotices(`${text}\n@anthropic-ai/claude-agent-sdk 0.3.321: SEE LICENSE IN README.md\n`), /Anthropic SDK/);
  assert.throws(() => auditNotices(text.replace(ATTRIBUTION, "")), /attribution/);
});
