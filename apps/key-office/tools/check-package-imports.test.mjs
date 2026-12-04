// node --test tools/check-package-imports.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { check, matchesPath, packageName } from "./check-package-imports.mjs";

test("a scoped subpath import belongs to its scoped package", () => {
  assert.equal(packageName("@tanstack/react-virtual"), "@tanstack/react-virtual");
  assert.equal(packageName("@tiptap/react/menus"), "@tiptap/react");
  assert.equal(packageName("motion/react"), "motion");
});

test("tsconfig paths match exactly or by a trailing wildcard", () => {
  const keys = ["@tanstack/react-virtual", "@codemirror/*"];
  assert.ok(matchesPath("@tanstack/react-virtual", keys));
  assert.ok(matchesPath("@codemirror/view", keys));
  assert.ok(!matchesPath("@tanstack/react-table", keys));
});

test("every bare import from a plugin package is in DEDUPE and tsconfig paths", () => {
  assert.deepEqual(check(), []);
});
