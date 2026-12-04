// node --test tools/check-ui-standards.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { faintControlProblems, lineProblems, monoProblems, onSpacingScale, roundedRowProblems } from "./check-ui-standards.mjs";

test("spacing sits on the 4px grid with 2px and 6px half-steps", () => {
  for (const n of [0, 0.5, 1, 2, 4, 6, 8, 12, 16, 28, -8]) assert.ok(onSpacingScale(n), String(n));
  for (const n of [3, 5, 7, 9, 10, 14, 18, -10]) assert.ok(!onSpacingScale(n), String(n));
  assert.deepEqual(lineProblems("  padding: 8px 12px;"), []);
  assert.equal(lineProblems("  padding: 10px 12px;").length, 1);
  assert.equal(lineProblems("  margin: 0 -14px 3px;").length, 2);
  assert.deepEqual(lineProblems("  gap: var(--kx-space-2);"), []);
  assert.deepEqual(lineProblems("  padding: 0 calc(var(--kx-gutter) - 2px);"), []);
});

test("font sizes and radii use tokens; a raw fallback inside var() counts as a token", () => {
  assert.equal(lineProblems("  font-size: 12.5px;").length, 1);
  assert.equal(lineProblems("  font: 500 12px var(--kx-font);").length, 1);
  assert.equal(lineProblems("  font: 13px/1.4 var(--kx-font);").length, 1);
  assert.deepEqual(lineProblems("  font: var(--kx-weight-medium) var(--kx-font-size-small) var(--kx-font);"), []);
  assert.deepEqual(lineProblems("  font-size: var(--key-ui-text-xs, 11px);"), []);
  assert.equal(lineProblems("  border-radius: 7px;").length, 1);
  assert.deepEqual(lineProblems("  border-radius: var(--kx-radius-sm) 0 0 var(--kx-radius-sm);"), []);
  assert.deepEqual(lineProblems("  border-radius: 50%;"), []);
});

test("odd control heights are flagged; definitions, comments and allowed lines are not", () => {
  assert.equal(lineProblems("  height: 27px;").length, 1);
  assert.deepEqual(lineProblems("  height: 22px;"), []);
  assert.deepEqual(lineProblems("  height: 240px;"), []);
  assert.deepEqual(lineProblems("  --kx-x: 13px;"), []);
  assert.deepEqual(lineProblems("  /* padding: 10px */"), []);
  assert.deepEqual(lineProblems("  font-size: 58px; /* ui-standards: allow display glyph */"), []);
});

test("a rounded hover or selection on a list row is flagged, on its base rule or its state rule", () => {
  const css = [
    ".kx-thing-row {", "  padding: 0 12px;", "  border-radius: var(--kx-radius-sm);", "}",
    ".kx-thing-row:hover {", "  background: var(--kx-fill);", "}",
  ].join("\n");
  assert.equal(roundedRowProblems(css).length, 1);
  assert.equal(roundedRowProblems(css, new Set([3])).length, 1, "changing the base radius");
  assert.equal(roundedRowProblems(css, new Set([6])).length, 1, "changing the highlight");
  assert.equal(roundedRowProblems(css, new Set([99])).length, 0, "untouched rules");
  assert.equal(roundedRowProblems(css.replace("var(--kx-radius-sm)", "0")).length, 0);
});

test("menus, sidebars, allowed rows and non-row controls are exempt", () => {
  const rule = (selector) => `${selector} {\n  border-radius: 6px;\n}\n${selector}:hover {\n  background: var(--kx-fill);\n}`;
  assert.equal(roundedRowProblems(rule(".kx-menu .kx-menu-item")).length, 0);
  assert.equal(roundedRowProblems(rule(".kx-sidebar .kx-tree-row")).length, 0);
  assert.equal(roundedRowProblems(rule(".kx-row-star")).length, 0, "a star button inside a row");
  const allowed = ".kx-status-item {\n  /* ui-standards: allow buttons in a bar */\n  border-radius: 4px;\n}\n.kx-status-item:hover {\n  background: var(--kx-fill);\n}";
  assert.equal(roundedRowProblems(allowed).length, 0);
  const pseudo = ".kx-tree-row {\n  /* ui-standards: allow source list */\n  border-radius: 6px;\n}\n.kx-tree-row::before {\n  border-radius: 2px;\n}\n.kx-tree-row:hover {\n  background: var(--kx-fill);\n}";
  assert.equal(roundedRowProblems(pseudo).length, 0, "pseudo-element radii do not replace the row's own rule");
});

test("document-content stylesheets and specimen hosts are skipped whole", async () => {
  const { exemptFile } = await import("./check-ui-standards.mjs");
  assert.equal(exemptFile("a/canvas-content.css", "/* ui-standards: content (cards are the user's). */\n.x { font-size: 13.5px; }"), true);
  assert.equal(exemptFile("a/x-specimen.css", ".x { margin: 30px; }"), true);
  assert.equal(exemptFile("a/chrome.css", "/* chrome */\n.x { font-size: 13.5px; }"), false);
  assert.equal(exemptFile("a/chrome.css", "/* ui-standards: content */\n.x {}"), false);
});

test("an enabled control is never --kx-text-3; disabled states, placeholders and icons may be", () => {
  assert.equal(faintControlProblems(".kx-page-actions button {\n  color: var(--kx-text-3);\n}").length, 1);
  assert.equal(faintControlProblems(".kx-pick select {\n  color: var(--kx-text-3);\n}").length, 1);
  assert.deepEqual(faintControlProblems(".kx-page-actions button:disabled {\n  color: var(--kx-text-3);\n}"), []);
  assert.deepEqual(faintControlProblems(".kx-field input::placeholder {\n  color: var(--kx-text-3);\n}"), []);
  assert.deepEqual(faintControlProblems(".kx-page-actions button {\n  color: var(--kx-text-2);\n}"), []);
  assert.deepEqual(faintControlProblems(".kx-row-meta {\n  color: var(--kx-text-3);\n}"), []);
});

test("monospace text uses --kx-font-mono; only the token's definition names a stack", () => {
  assert.equal(monoProblems("  font: 12px/1.5 ui-monospace, \"SF Mono\", Menlo, monospace;").length, 1);
  assert.equal(monoProblems("const t = new Terminal({ fontFamily: 'SFMono-Regular, Menlo' });").length, 1);
  assert.equal(monoProblems("  font-family: monospace;").length, 1);
  assert.deepEqual(monoProblems("  --kx-font-mono: ui-monospace, \"SF Mono\", Menlo, monospace;"), []);
  assert.deepEqual(monoProblems(":root{--kx-font-mono:ui-monospace,monospace}"), []);
  assert.deepEqual(monoProblems("  font: var(--kx-font-size-small) var(--kx-font-mono);"), []);
  assert.deepEqual(monoProblems(".kx-kit-text[data-style=\"monospaced\"] {"), []);
  assert.deepEqual(monoProblems("  font-family: monospace; /* ui-standards: allow a fixture */"), []);
});
