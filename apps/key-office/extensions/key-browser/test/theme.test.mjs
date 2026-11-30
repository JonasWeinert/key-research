import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const K = createRequire(import.meta.url)("../src/model.js");

test("the panel takes a plugin theme's colour tokens only, checked again", () => {
  const css = K.themeCss({ id: "org.key.theme-paper/paper", colors: {
    light: { "kx-bg": "#f7f2e8", "kx-line": "rgb(60 45 20 / 0.12)", "kx-text": "red; } body { display:none", "kx-accent": "url(https://evil.example/x)", "kx-font": "#fff", "--kx-x": "#fff", "kx-fill": "var(--kx-bg)" },
    dark: { "kx-bg": "#1f1b16" },
  } });
  assert.match(css, /:root:root\[data-theme="light"\] \{ --kx-bg: #f7f2e8; --kx-line: rgb\(60 45 20 \/ 0.12\); \}/);
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{ :root:root:not\(\[data-theme="light"\]\) \{ --kx-bg: #1f1b16; \} \}/);
  for (const bad of ["display", "evil", "kx-font", "--kx-x", "var("]) assert.ok(!css.includes(bad), bad);
  assert.equal(K.themeCss(undefined), "");
  assert.equal(K.themeCss({ colors: "nope" }), "");
});
