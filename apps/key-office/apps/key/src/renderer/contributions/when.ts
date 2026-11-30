// When-conditions, the shell's mirror of key-plugin-api's `when.rs` (same grammar, same
// fixtures: crates/key-plugin-api/tests/when-fixtures.json). Every contribution point filters
// its entries through `accepts` here, so a condition is evaluated in one place.
//
//   expr    := or;   or := and ("||" and)*;   and := unary ("&&" unary)*
//   unary   := "!" unary | cmp;   cmp := primary (("==" | "!=" | ">=" | "<=" | ">" | "<" | "in") primary)?
//   primary := key | 'string' | number | true | false | "(" expr ")"
import type { When } from "@key/plugin-api";

export type { When };
export type ContextValue = null | boolean | number | string | readonly ContextValue[] | { readonly [key: string]: ContextValue };
/** A flat context: `{"item.kind": "source", "selection.count": 2}`. Missing keys are null. */
export type WhenContext = Readonly<Record<string, ContextValue | undefined>>;

type Op = "==" | "!=" | ">=" | "<=" | ">" | "<" | "in";
type Expr =
  | { key: string }
  | { literal: ContextValue }
  | { not: Expr }
  | { and: [Expr, Expr] }
  | { or: [Expr, Expr] }
  | { compare: [Expr, Op, Expr] };
type Token = { key: string } | { str: string } | { num: number } | { sym: string };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    const two = src.slice(i, i + 2);
    if (["&&", "||", "==", "!=", ">=", "<="].includes(two)) { out.push({ sym: two }); i += 2; }
    else if ("!><()".includes(c)) { out.push({ sym: c }); i++; }
    else if (c === "'") {
      let s = "";
      i++;
      for (;;) {
        if (i >= src.length) throw new Error(`unterminated string in when-condition: ${src}`);
        if (src[i] === "\\" && src[i + 1] === "'") { s += "'"; i += 2; }
        else if (src[i] === "'") break;
        else s += src[i++];
      }
      i++;
      out.push({ str: s });
    } else if (/[0-9]/.test(c) || (c === "-" && /[0-9]/.test(src[i + 1] ?? ""))) {
      const start = i++;
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      const num = Number(src.slice(start, i));
      if (!Number.isFinite(num)) throw new Error(`bad number ${src.slice(start, i)}`);
      out.push({ num });
    } else if (/[a-zA-Z]/.test(c)) {
      const start = i;
      while (i < src.length && /[a-zA-Z0-9_.-]/.test(src[i])) i++;
      out.push({ key: src.slice(start, i) });
    } else throw new Error(`unexpected character ${JSON.stringify(c)} in when-condition: ${src}`);
  }
  return out;
}

function parse(src: string): Expr {
  const tokens = tokenize(src);
  let at = 0;
  const eat = (sym: string) => {
    const t = tokens[at];
    const hit = !!t && (("sym" in t && t.sym === sym) || ("key" in t && t.key === sym));
    if (hit) at++;
    return hit;
  };
  const or = (): Expr => {
    let left = and();
    while (eat("||")) left = { or: [left, and()] };
    return left;
  };
  const and = (): Expr => {
    let left = unary();
    while (eat("&&")) left = { and: [left, unary()] };
    return left;
  };
  const unary = (): Expr => {
    if (eat("!")) return { not: unary() };
    const left = primary();
    for (const op of ["==", "!=", ">=", "<=", ">", "<", "in"] as const) if (eat(op)) return { compare: [left, op, primary()] };
    return left;
  };
  const primary = (): Expr => {
    const t = tokens[at++];
    if (!t) throw new Error("when-condition ends early");
    if ("sym" in t) {
      if (t.sym !== "(") throw new Error(`unexpected ${t.sym} in when-condition`);
      const inner = or();
      if (!eat(")")) throw new Error("missing ) in when-condition");
      return inner;
    }
    if ("key" in t) {
      if (t.key === "true") return { literal: true };
      if (t.key === "false") return { literal: false };
      if (t.key === "in") throw new Error("`in` needs a left operand");
      return { key: t.key };
    }
    return "str" in t ? { literal: t.str } : { literal: t.num };
  };
  const expr = or();
  if (at !== tokens.length) throw new Error(`unexpected token in when-condition: ${src}`);
  return expr;
}

const truthy = (v: ContextValue | undefined): boolean =>
  v === null || v === undefined ? false : typeof v === "boolean" ? v : typeof v === "number" ? v !== 0 : typeof v === "string" ? v !== "" : Array.isArray(v) ? v.length > 0 : true;

function equal(a: ContextValue, b: ContextValue): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && equal((a as Record<string, ContextValue>)[k], (b as Record<string, ContextValue>)[k]));
}

function evaluate(expr: Expr, cx: WhenContext): ContextValue {
  if ("key" in expr) return cx[expr.key] ?? null;
  if ("literal" in expr) return expr.literal;
  if ("not" in expr) return !truthy(evaluate(expr.not, cx));
  if ("and" in expr) return truthy(evaluate(expr.and[0], cx)) && truthy(evaluate(expr.and[1], cx));
  if ("or" in expr) return truthy(evaluate(expr.or[0], cx)) || truthy(evaluate(expr.or[1], cx));
  const [l, op, r] = expr.compare;
  const a = evaluate(l, cx), b = evaluate(r, cx);
  switch (op) {
    case "==": return equal(a, b);
    case "!=": return !equal(a, b);
    case "in":
      if (Array.isArray(b)) return b.some((v) => equal(a, v));
      if (b && typeof b === "object") return typeof a === "string" && Object.hasOwn(b, a);
      return false;
    default:
      if (typeof a !== "number" || typeof b !== "number") return false;
      return op === ">=" ? a >= b : op === "<=" ? a <= b : op === ">" ? a > b : a < b;
  }
}

const parsed = new Map<string, Expr | Error>();
function compiled(when: string): Expr {
  let hit = parsed.get(when);
  if (!hit) {
    try { hit = parse(when); } catch (error) { hit = error instanceof Error ? error : new Error(String(error)); }
    parsed.set(when, hit);
  }
  if (hit instanceof Error) throw hit;
  return hit;
}

/** Parses a when-condition; throws on a malformed one (contributions are checked when added). */
export function checkWhen(when: string) {
  compiled(when);
}

/** Evaluates a when-condition. Throws on a malformed one. */
export function evalWhen(when: string, context: WhenContext): boolean {
  return truthy(evaluate(compiled(when), context));
}

/** Whether a contribution with this `when` is shown in this context: no condition means always,
 *  a malformed one means never (it was refused when contributed; this only guards). */
export function accepts(when: When | null | undefined, context: WhenContext): boolean {
  if (when === null || when === undefined) return true;
  try {
    return evalWhen(when, context);
  } catch {
    return false;
  }
}

/** B1's `{key: value}` equality objects as a when-condition (`When::from_equalities`). */
export function fromEqualities(object: Readonly<Record<string, string | number | boolean>> | undefined): When {
  const terms = Object.keys(object ?? {}).sort().map((key) => {
    const value = object![key];
    if (value === true) return key;
    if (value === false) return `!${key}`;
    return typeof value === "string" ? `${key} == '${value.replaceAll("'", "\\'")}'` : `${key} == ${value}`;
  });
  return terms.length ? terms.join(" && ") : "true";
}
