// A build step for the renderer's CSS: selectors whose last part is an `:is(…)` list are written
// out as one selector per entry. Chromium files each style rule under the class, id or tag of its
// last part, and tests an element only against the rules filed under what it has. A last part
// that is `:is(…)` files nowhere, so every element on every style pass tested those rules (in a
// database scroll, about a third of the frame). Written out, each entry files under its own class.
//
// Nothing changes in what a rule matches or how it wins: an entry less specific than the whole
// list gets `:not(…)` of names nothing has, so each written-out selector weighs exactly what the
// original did. A selector is left as it is whenever that can't be shown: an `:is()` inside a part
// that already has a class, id or tag, entries with combinators after anything but `:root`, or an
// entry whose weight can't be padded up to the original's.
import type { Plugin, Rule } from "postcss";

type Spec = [number, number, number];
type Part = { combinator: string; compound: string };

/** The renderer's PostCSS plugin. */
export function cssBuckets(): Plugin {
  return {
    postcssPlugin: "key-css-buckets",
    Rule(rule: Rule) {
      const parent = rule.parent as { type?: string; name?: string } | undefined;
      if (parent?.type === "atrule" && /keyframes$/i.test(parent.name ?? "")) return;
      const before = rule.selectors;
      const after = before.flatMap((selector) => expandSelector(selector));
      if (after.length !== before.length || after.some((s, i) => s !== before[i])) rule.selectors = after;
    },
  };
}
cssBuckets.postcss = true;

/** One selector written out as the selectors its last `:is()` stands for (or itself). */
export function expandSelector(selector: string): string[] {
  const keep = [selector];
  if (!selector.includes(":is(") || selector.includes("&")) return keep;
  const parts = complex(selector);
  if (!parts) return keep;
  const last = parts[parts.length - 1];
  const simples = compound(last.compound);
  if (!simples?.length) return keep;
  const at = simples.findIndex((s) => s.startsWith(":is("));
  // Only a leading `:is()` in a last part that files nowhere else, and only one of them.
  if (at !== 0 || simples.some((s, i) => i !== at && (s.startsWith(":is(") || /^[.#a-zA-Z*\\]/.test(s)))) return keep;
  const rest = simples.slice(1).join("");
  const entries = splitTop(simples[0].slice(4, -1), ",");
  if (entries.length < 2) return keep;
  const prefix = parts.slice(0, -1);
  const rootOnly = prefix.length === 0 || (prefix.length === 1 && prefix[0].compound === ":root" && last.combinator === " ");
  const target = specificity(selector);
  if (!target) return keep;
  const out: string[] = [];
  for (const entry of entries) {
    const inner = complex(entry);
    if (!inner) return keep;
    if (inner.length > 1) {
      // `:root :is(.a .b)` is `:root .a .b` unless `.a` could be the root itself.
      if (!rootOnly) return keep;
      const first = compound(inner[0].compound);
      if (!first || first.some((s) => /^(html|:root|\[|\.kx-(vibrancy|look-open|modal-open))/i.test(s))) return keep;
    }
    const head = prefix.map((p, i) => (i === 0 ? p.compound : `${sep(p.combinator)}${p.compound}`)).join("");
    const body = inner.map((p, i) => (i === 0 ? p.compound : `${sep(p.combinator)}${p.compound}`)).join("");
    const written = `${head}${head ? sep(last.combinator) : ""}${body}${rest}`;
    const weight = specificity(written);
    if (!weight) return keep;
    const missing = [target[0] - weight[0], target[1] - weight[1], target[2] - weight[2]];
    // Only ever padded up: an entry heavier anywhere (say in tags) would win where it used to lose.
    if (missing.some((n) => n < 0)) return keep;
    const pad = ":not(#kx-sp)".repeat(missing[0]) + ":not(.kx-sp)".repeat(missing[1]) + ":not(kx-sp)".repeat(missing[2]);
    const padded = pad ? padLast(written, pad) : written;
    if (!padded) return keep;
    out.push(padded);
  }
  return out;
}

function sep(combinator: string): string {
  return combinator === " " ? " " : ` ${combinator} `;
}

/** Adds `pad` to the last part, before any pseudo-element. */
function padLast(selector: string, pad: string): string | undefined {
  const parts = complex(selector);
  if (!parts) return undefined;
  const last = parts[parts.length - 1];
  const simples = compound(last.compound);
  if (!simples) return undefined;
  const element = simples.findIndex(isPseudoElement);
  const at = element < 0 ? simples.length : element;
  const padded = [...simples.slice(0, at), pad, ...simples.slice(at)].join("");
  return parts.map((p, i) => (i === 0 ? (parts.length === 1 ? padded : p.compound) : `${sep(p.combinator)}${i === parts.length - 1 ? padded : p.compound}`)).join("");
}

function isPseudoElement(simple: string): boolean {
  return simple.startsWith("::") || /^:(before|after|first-line|first-letter)$/i.test(simple);
}

/** Splits at `char` outside brackets, parentheses and strings. */
export function splitTop(text: string, char: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      current += c + (text[i + 1] ?? "");
      i++;
      continue;
    }
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === char && depth === 0) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += c;
  }
  out.push(current.trim());
  return out.filter(Boolean);
}

/** A complex selector as its parts and the combinator before each. */
function complex(text: string): Part[] | undefined {
  const selector = text.trim();
  const parts: Part[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  let combinator = "";
  const flush = () => {
    if (current.trim()) {
      parts.push({ combinator: parts.length ? combinator || " " : "", compound: current.trim() });
      current = "";
      combinator = "";
    }
  };
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === "\\") {
      current += c + (selector[i + 1] ?? "");
      i++;
      continue;
    }
    if (quote) {
      if (c === quote) quote = "";
      current += c;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    if (depth === 0 && /[\s>+~]/.test(c)) {
      flush();
      if (c !== " " && c !== "\n" && c !== "\t" && c !== "\r") {
        if (combinator && combinator !== " ") return undefined;
        combinator = c;
      } else if (!combinator && parts.length) combinator = " ";
      continue;
    }
    current += c;
  }
  if (depth !== 0 || quote) return undefined;
  flush();
  if (!parts.length || combinator) return undefined;
  return parts;
}

/** A compound selector's simple selectors (`.a`, `#b`, `[c]`, `:d(…)`, `::e`, `tag`). */
function compound(text: string): string[] | undefined {
  const out: string[] = [];
  let i = 0;
  const ident = () => {
    const start = i;
    while (i < text.length && (/[\w-]/.test(text[i]) || text[i] === "\\" || text.charCodeAt(i) > 127)) i += text[i] === "\\" ? 2 : 1;
    return text.slice(start, i);
  };
  while (i < text.length) {
    const c = text[i];
    const start = i;
    if (c === "*") i++;
    else if (c === "." || c === "#") {
      i++;
      if (!ident()) return undefined;
    } else if (c === "[") {
      let depth = 0;
      for (; i < text.length; i++) {
        if (text[i] === "[") depth++;
        else if (text[i] === "]" && --depth === 0) break;
      }
      if (i >= text.length) return undefined;
      i++;
    } else if (c === ":") {
      i += text[i + 1] === ":" ? 2 : 1;
      if (!ident()) return undefined;
      if (text[i] === "(") {
        let depth = 0;
        for (; i < text.length; i++) {
          if (text[i] === "(") depth++;
          else if (text[i] === ")" && --depth === 0) break;
        }
        if (i >= text.length) return undefined;
        i++;
      }
    } else if (/[a-zA-Z\\]/.test(c)) {
      ident();
      if (text[i] === "|") return undefined;
    } else return undefined;
    out.push(text.slice(start, i));
  }
  return out;
}

/** A selector's specificity (ids, classes, types), per Selectors 4. */
export function specificity(selector: string): Spec | undefined {
  const parts = complex(selector);
  if (!parts) return undefined;
  const total: Spec = [0, 0, 0];
  for (const part of parts) {
    const simples = compound(part.compound);
    if (!simples) return undefined;
    for (const s of simples) {
      const one = simpleSpecificity(s);
      if (!one) return undefined;
      total[0] += one[0];
      total[1] += one[1];
      total[2] += one[2];
    }
  }
  return total;
}

function simpleSpecificity(s: string): Spec | undefined {
  if (s === "*") return [0, 0, 0];
  if (s.startsWith("#")) return [1, 0, 0];
  if (s.startsWith(".") || s.startsWith("[")) return [0, 1, 0];
  if (isPseudoElement(s)) return [0, 0, 1];
  if (s.startsWith(":")) {
    const name = /^:([\w-]+)/.exec(s)?.[1]?.toLowerCase() ?? "";
    const args = s.includes("(") ? s.slice(s.indexOf("(") + 1, -1) : "";
    if (name === "where") return [0, 0, 0];
    if (name === "is" || name === "not" || name === "has" || name === "matches") return maxOf(splitTop(args, ","));
    if ((name === "nth-child" || name === "nth-last-child") && /\sof\s/i.test(args)) {
      const list = maxOf(splitTop(args.slice(args.search(/\sof\s/i) + 4), ","));
      return list && [list[0], list[1] + 1, list[2]];
    }
    return [0, 1, 0];
  }
  return [0, 0, 1];
}

function maxOf(list: string[]): Spec | undefined {
  let best: Spec = [0, 0, 0];
  for (const item of list) {
    const spec = specificity(item);
    if (!spec) return undefined;
    if (spec[0] > best[0] || (spec[0] === best[0] && (spec[1] > best[1] || (spec[1] === best[1] && spec[2] > best[2])))) best = spec;
  }
  return best;
}
