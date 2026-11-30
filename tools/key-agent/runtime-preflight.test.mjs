import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { preflight } from "./runtime-preflight.mjs";
test("provider preflight fails for absent pins, wrong versions and unreviewed licences", (t) => {
  const modules = mkdtempSync(join(tmpdir(), "key-agent-prerequisites-"));
  t.after(() => rmSync(modules, { recursive: true, force: true }));
  assert.equal(preflight(modules).problems.length, 3);
  function pkg(name, version, license) {
    const path = join(modules, name, "package.json"); mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ name, version, license }));
  }
  pkg("effect", "4.1.5", "MIT");
  pkg("@effect/platform-node", "4.1.6", "MIT");
  pkg("@anthropic-ai/claude-agent-sdk", "0.3.321", "SEE LICENSE IN LICENSE.md");
  const result = preflight(modules);
  assert.equal(result.ready, false);
  assert.deepEqual(result.problems.map((p) => p.reason), ["installed version is 4.1.5", "no reviewed permissive licence"]);
  // Even a green prerequisite check explicitly requires a full runtime audit and replay.
  assert.match(result.remaining, /full resolved runtime graph/);
});
