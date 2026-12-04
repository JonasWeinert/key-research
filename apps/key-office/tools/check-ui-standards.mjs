// Fails when an added or changed line of the shell's renderer CSS breaks the layout rules in
// docs/design/ui-standards.md:
//   spacing   padding, margin and gap in px sit on the 4px grid (2px and 6px half-steps and
//             sub-2px hairline nudges allowed);
//   type      font sizes use a --kx-font-size-* token, never raw px;
//   radius    border radii use a --kx-radius-* token (0, % and inherit allowed);
//   height    control and row heights between 16px and 48px sit on the 4px grid (2px allowed
//             off-grid only for hairline-adjusted heights like 22px);
//   rows      a hovered or selected list/table row is a full-bleed band, never a rounded box
//             (menus, popovers, palettes and sidebar source lists are exempt);
//   controls  an enabled control (button, select, [role=button]) is never --kx-text-3, the
//             disabled and decorative colour: quiet actions use --kx-text-2;
//   panes     pane content is sized by its pane, never the window: no vw units (use cqi or
//             the pane tiers, [data-pane-tier]); window-level shell rules say `ui-standards: allow`;
//   mono      monospace text uses --kx-font-mono (the theme's mono role), never its own stack.
//             Checked in every file of apps/ and plugins/ (CSS, TS, JS, HTML), not only the
//             diff: only the token's own definition names a monospace stack.
// Only the diff is checked, so old lines never fail. A line or rule containing
// `ui-standards: allow` (with a reason) is skipped. A stylesheet of document content (canvas
// cards, the reading mode's reflowed text), whose type the standards exempt, says so once in
// its first lines with `ui-standards: content <reason>` and is skipped whole; so are the
// specimen hosts' own stylesheets (`*specimen.css`), which are fixtures, not Key's UI.
//
//   node tools/check-ui-standards.mjs [--base <ref>]   (default base: main)
//   node tools/check-ui-standards.mjs --all            (report every line, not only the diff)
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SCOPE = /^(apps\/key-office\/apps\/key\/src\/renderer|plugins\/org\.key\.[^/]+\/ui)\/.+\.css$/; // the shell's and the plugin packages' (plugins/<id>/ui)
const ALLOW = /ui-standards:\s*allow/;
const CONTENT = /ui-standards:\s*content\s+[(\w]/;
/** A whole stylesheet the standards do not cover: document content or a specimen host. */
export const exemptFile = (file, source) => /specimen\.css$/.test(file) || CONTENT.test(source.split("\n").slice(0, 6).join("\n"));
const DEFINITION = /^\s*--[\w-]+\s*:/;
const COMMENT = /^\s*(\/\*|\*)/;
const SPACING = /(?<![-\w])(padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|gap|row-gap|column-gap)\s*:\s*([^;{}]+)/g;
const FONT_SIZE = /(?<![-\w])font-size\s*:\s*[^;{}]*?\b\d+(?:\.\d+)?px/;
const FONT_SHORTHAND = /(?<![-\w])font\s*:\s*(?:[a-z0-9-]+\s+)*\d+(?:\.\d+)?px[\s/]/;
const RADIUS = /(?<![-\w])border(?:-[a-z]+)?-radius\s*:\s*([^;{}]+)/;
const HEIGHT = /(?<![-\w])(?:min-|max-)?height\s*:\s*(\d+(?:\.\d+)?)px/;
const PX = /(-?\d+(?:\.\d+)?)px\b/g;
// Pane layout sized by the window: vw in a clamp(), or in padding, margin, gap or flex. Overlays
// kept inside the window (`min(420px, calc(100vw - 16px))`) are window-level and fine.
const VIEWPORT_WIDTH = /(?:clamp\([^;]*\d+(?:\.\d+)?vw|(?<![-\w])(?:padding|margin|gap|flex)(?:-[a-z-]+)?\s*:[^;]*\d+(?:\.\d+)?vw)/;

export const onSpacingScale = (n) => Math.abs(n) < 2 || [2, 4, 6].includes(Math.abs(n)) || Math.abs(n) % 4 === 0;

/** Problems on one CSS line (empty when it follows the rules). */
export function lineProblems(line) {
  if (DEFINITION.test(line) || COMMENT.test(line) || ALLOW.test(line)) return [];
  // A token with a raw fallback (`var(--kx-x, 12px)`) is a token.
  let body = line;
  while (/var\([^()]*\)/.test(body)) body = body.replace(/var\([^()]*\)/g, "TOKEN");
  const problems = [];
  for (const [, property, value] of body.matchAll(SPACING)) {
    for (const [, n] of value.matchAll(PX)) if (!onSpacingScale(Number(n))) problems.push(`off-scale ${property} ${n}px (use the 4px grid or a --kx-space-* token)`);
  }
  if (FONT_SIZE.test(body) || FONT_SHORTHAND.test(body)) problems.push("raw font size (use a --kx-font-size-* token)");
  const radius = RADIUS.exec(body);
  if (radius && /\d+(?:\.\d+)?px/.test(radius[1])) problems.push("raw border radius (use a --kx-radius-* token)");
  const height = HEIGHT.exec(body);
  if (height) {
    const n = Number(height[1]);
    if (n >= 16 && n <= 48 && n % 2 !== 0) problems.push(`off-grid height ${n}px (use --kx-control-h*/--kx-row-h* or the 4px grid)`);
  }
  if (VIEWPORT_WIDTH.test(body)) problems.push("pane layout sized by the window (vw): size it by the pane with cqi or [data-pane-tier]");
  return problems;
}

// Row-like classes: the last class of the selector's last compound names a row or an item.
const ROW_CLASS = /^(?:[\w-]+-)?(?:row|item|entry|hit|result|record)$/;
// Contexts where macOS itself draws an inset, rounded selection.
const EXEMPT = /menu|palette|popover|popup|spot|switcher|suggest|sidebar|nav|source-list|tab|picker|chip|completion|dropdown|listbox|tree-more|toc|contents/;
const STATE = /:hover|:focus-visible|:focus-within|\[aria-selected|\[aria-current|\[data-selected|\[data-active|\.is-selected|\.selected|\.active/;

/** Parse rules with their line ranges; comments are blanked so lines keep their numbers. */
/** A selector list split at its own commas, not those inside :is(), :not() and the like. */
const topLevel = (list) => {
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === "(") depth++;
    else if (list[i] === ")") depth--;
    else if (list[i] === "," && depth === 0) (out.push(list.slice(from, i).trim()), (from = i + 1));
  }
  out.push(list.slice(from).trim());
  return out;
};

export function parseRules(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, (ch) => (ALLOW.test(c) ? ch : " ")));
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(text))) {
    const startOffset = match.index + match[1].length - match[1].trimStart().length;
    const start = text.slice(0, startOffset).split("\n").length;
    const end = start + match[0].trimStart().split("\n").length - 1;
    rules.push({ selectors: topLevel(match[1].trim()), body: match[2], start, end });
  }
  return rules;
}

const lastCompound = (selector) => selector.split(/\s+|>|\+|~/).filter(Boolean).at(-1) ?? "";
const rowClassOf = (compound) => (compound.match(/\.([\w-]+)/g) ?? []).map((c) => c.slice(1)).find((c) => ROW_CLASS.test(c));
const roundedRadius = (body) => {
  const radius = RADIUS.exec(body);
  return radius && !/^\s*(0|0px|inherit|initial|unset)\s*$/.test(radius[1]) && !/50%/.test(radius[1]) ? radius[1].trim() : null;
};

/** Rows whose hover/selection band is rounded: [{ line, message }]. `changed` limits it to rules touching those lines. */
export function roundedRowProblems(source, changed = null) {
  const rules = parseRules(source);
  const base = new Map();
  for (const rule of rules) for (const selector of rule.selectors) {
    const compound = lastCompound(selector);
    const row = rowClassOf(compound);
    if (row && !STATE.test(compound) && !compound.includes("::") && !base.get(row)?.allowed) {
      const radius = roundedRadius(rule.body);
      if (radius !== null || /border(?:-[a-z]+)?-radius/.test(rule.body)) base.set(row, { radius, rule, allowed: ALLOW.test(rule.body) });
    }
  }
  const touches = (rule) => !changed || [...changed].some((line) => line >= rule.start && line <= rule.end);
  const problems = [];
  for (const rule of rules) {
    if (!/background(?:-color)?\s*:/.test(rule.body) || ALLOW.test(rule.body)) continue;
    for (const selector of rule.selectors) {
      const compound = lastCompound(selector);
      const row = rowClassOf(compound);
      if (!row || !STATE.test(compound) || EXEMPT.test(selector)) continue;
      const own = roundedRadius(rule.body);
      const inherited = base.get(row);
      const radius = own ?? inherited?.radius;
      if (!radius || inherited?.allowed) continue;
      if (!touches(rule) && !(inherited && touches(inherited.rule))) continue;
      problems.push({ line: rule.start, message: `rounded row highlight on .${row} (radius ${radius}); rows highlight as a full-bleed band` });
      break;
    }
  }
  return problems;
}

/** Rules for an enabled control that colour its label --kx-text-3 (it reads as disabled). */
export function faintControlProblems(source, changed = null) {
  const problems = [];
  for (const rule of parseRules(source)) {
    if (ALLOW.test(rule.body) || !/(^|[;{\s])color\s*:\s*var\(--kx-text-3\)/.test(rule.body)) continue;
    if (changed && ![...changed].some((line) => line >= rule.start && line <= rule.end)) continue;
    const control = rule.selectors.find((sel) => /(^|[\s>+~(,])(button|select)\b|\[role="?button"?\]/.test(sel) && !/:disabled|\[disabled\]|\[aria-disabled|::?placeholder|>\s*svg\b|\bsvg\s*$/.test(sel));
    if (control) problems.push({ line: rule.start, message: `${control} is an enabled control coloured --kx-text-3 (it reads as disabled); quiet actions use --kx-text-2` });
  }
  return problems;
}

// A monospace stack: the generic family or Apple's mono faces. `monospaced` (a text style name)
// is not one.
const MONO_STACK = /\bui-monospace\b|(?<![-\w])monospace\b(?!d)|\bSF ?Mono\b|\bSFMono\b/;
const MONO_DEFINITION = /--kx-font-mono\s*:/;
export const MONO_SCOPE = /^(apps|plugins)\/.+\.(css|ts|tsx|js|mjs|cjs|jsx|html)$/;
const MONO_EXEMPT = /(^|\/)(node_modules|dist|out|vendor|tools)\/|\.test\.[a-z]+$|\.min\./;

/** Lines that name a monospace stack instead of var(--kx-font-mono): [{ line, text }]. */
export function monoProblems(source) {
  const problems = [];
  source.split("\n").forEach((text, index) => {
    if (!MONO_STACK.test(text) || MONO_DEFINITION.test(text) || ALLOW.test(text)) return;
    problems.push({ line: index + 1, text: text.trim().slice(0, 120) });
  });
  return problems;
}

function git(...args) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(result.stderr);
    process.exit(result.status ?? 1);
  }
  return result.stdout;
}

function main() {
  const all = process.argv.includes("--all");
  const at = process.argv.indexOf("--base");
  const base = at > 0 ? process.argv[at + 1] : process.env.UI_STANDARDS_BASE_REF || "main";
  const root = git("rev-parse", "--show-toplevel").trim();
  const changed = new Map();
  if (all) {
    for (const file of git("-C", root, "ls-files", "*.css").split("\n").filter((f) => SCOPE.test(f))) changed.set(file, null);
  } else {
    const diff = git("-C", root, "diff", "--unified=0", "--no-color", git("-C", root, "merge-base", base, "HEAD").trim(), "--", "*.css");
    let file = null;
    let line = 0;
    for (const text of diff.split("\n")) {
      if (text.startsWith("+++ ")) file = text.startsWith("+++ b/") && SCOPE.test(text.slice(6)) ? text.slice(6) : null;
      else if (text.startsWith("@@")) line = Number(/\+(\d+)/.exec(text)?.[1] ?? 0);
      else if (text.startsWith("+") && file) {
        if (!changed.has(file)) changed.set(file, new Set());
        changed.get(file).add(line);
        line++;
      }
    }
  }
  const problems = [];
  for (const [file, lines] of changed) {
    let source;
    try { source = readFileSync(resolve(root, file), "utf8"); } catch { continue; }
    if (exemptFile(file, source)) continue;
    const text = source.split("\n");
    text.forEach((body, index) => {
      if (lines && !lines.has(index + 1)) return;
      for (const problem of lineProblems(body)) problems.push(`${file}:${index + 1}: ${problem}: ${body.trim()}`);
    });
    for (const { line, message } of roundedRowProblems(source, lines)) problems.push(`${file}:${line}: ${message}`);
    for (const { line, message } of faintControlProblems(source, lines)) problems.push(`${file}:${line}: ${message}`);
  }
  for (const file of git("-C", root, "ls-files", "apps", "plugins").split("\n").filter((f) => MONO_SCOPE.test(f) && !MONO_EXEMPT.test(f))) {
    let source;
    try { source = readFileSync(resolve(root, file), "utf8"); } catch { continue; }
    for (const { line, text } of monoProblems(source)) problems.push(`${file}:${line}: monospace stack (use var(--kx-font-mono), the theme's mono role): ${text}`);
  }
  if (problems.length) {
    console.error(`UI standards (docs/design/ui-standards.md) broken in renderer CSS:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    process.exitCode = 1;
    return;
  }
  console.log(`UI standards: ${all ? "all" : "changed"} renderer CSS follows the spacing, type, radius, height and row rules.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
