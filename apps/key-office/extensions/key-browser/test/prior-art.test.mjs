import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const record = JSON.parse(readFileSync(join(root, "prior-art.json"), "utf8"));
const copyleft = /\b(A?GPL|LGPL)\b/i;

test("every prior-art project named in the brief has a recorded, permissive decision", () => {
  const names = record.projects.map((p) => p.name);
  for (const name of ["Obsidian Web Clipper", "Defuddle", "Mozilla Readability", "dom_smoothie", "wikimedia/html-metadata", "metascraper", "trafilatura", "htmldate", "Citation.js", "GhostText", "text-field-edit", "Harper browser extension"])
    assert.ok(names.includes(name), name);
  for (const p of record.projects) {
    assert.ok(["read", "not used", "ported", "vendored"].includes(p.decision), p.name);
    assert.doesNotMatch(p.licence, copyleft, p.name);
    assert.match(p.url, /^https:\/\//);
    assert.ok(p.used_for.length > 20, p.name);
  }
  for (const d of record.dependencies) assert.doesNotMatch(d.licence, copyleft, d.name);
});

test("anything ported or vendored carries its revision, notice, patches and update path", () => {
  for (const entry of [...record.ported, ...record.vendored]) {
    for (const key of ["name", "licence", "revision", "notice", "patches", "update"]) assert.ok(entry[key] !== undefined && entry[key] !== "", `${entry.name}: ${key}`);
    assert.doesNotMatch(entry.licence, copyleft, entry.name);
    assert.ok(Array.isArray(entry.patches));
  }
  for (const p of record.projects.filter((p) => ["ported", "vendored"].includes(p.decision)))
    assert.ok([...record.ported, ...record.vendored].some((e) => e.name === p.name), `${p.name} has no ported/vendored record`);
  // Shipped sources carry no third-party copyright header that the record does not explain.
  // (src/icons holds Key's own logo as PNGs, rendered by scripts/build-extension-icons.mjs.)
  for (const file of readdirSync(join(root, "src"), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name)) {
    const head = readFileSync(join(root, "src", file), "utf8").slice(0, 2000);
    if (/copyright|SPDX-License-Identifier|licensed under/i.test(head))
      assert.ok([...record.ported, ...record.vendored].some((e) => (e.files ?? []).includes(`src/${file}`)), `src/${file} has a licence header but no record`);
  }
});

test("both extension packages build with their manifests and ship no test-only package", () => {
  const out = mkdtempSync(join(tmpdir(), "key-extension-build-"));
  try {
    execFileSync(process.execPath, [join(root, "build.mjs")], { env: { ...process.env, KEY_BROWSER_BUILD_DIR: out }, stdio: "pipe" });
    const chrome = JSON.parse(readFileSync(join(out, "chrome/manifest.json"), "utf8"));
    const firefox = JSON.parse(readFileSync(join(out, "firefox/manifest.json"), "utf8"));
    assert.equal(chrome.manifest_version, 3);
    assert.equal(firefox.manifest_version, 2);
    for (const browser of ["chrome", "firefox"]) {
      const files = readdirSync(join(out, browser));
      for (const required of ["background.js", "capture.js", "panel.html", "tokens.css", "registry.js", "citation-links.js", "build.json"]) assert.ok(files.includes(required), `${browser}: ${required}`);
      assert.ok(!files.some((f) => /node_modules|editors|ckeditor|lexical|monaco|quill/i.test(f)), `${browser}: test-only package shipped`);
      // The packaged tokens include the icon tile tokens in all three theme blocks.
      assert.equal(readFileSync(join(out, browser, "tokens.css"), "utf8").match(/--kx-icon-tile-dark-glyph:/g)?.length, 3);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("a copyleft test-only package carries the lead's recorded test-only decision", () => {
  for (const p of record.test_only.packages.filter((p) => copyleft.test(p.licence))) {
    assert.equal(p.decision_needed, undefined, p.name);
    assert.match(p.decision, /lead/, p.name);
    assert.match(p.decision, /test-only/, p.name);
    assert.match(p.decision, /never bundled, copied from or shipped/i, p.name);
  }
});
