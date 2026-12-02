// Helpers for the style dialogs (Manage Styles, Create New Style, Modify Style).
import type { CSSProperties } from "react";
import type { EditorController } from "../../state/editor";
import { arr, bool, normalizeHex, num, obj, query, str } from "../shared";
import "./styles.css";

/** One row of `styles.manage` (engine `cmd/para/lists.rs::manage_list`). */
export interface ManagedStyle {
  id: string;
  name: string;
  type: "paragraph" | "character" | "linked" | "table";
  builtIn: boolean;
  inGallery: boolean;
  hidden: boolean;
  /** The base style's display name. */
  basedOn: string | null;
  priority: number | null;
  /** The formatting the style sets itself: font, size, bold, italic, color (RRGGBB), spaceBefore, spaceAfter. */
  format: Record<string, unknown>;
}

export async function manageList(editor: EditorController, alphabetical: boolean): Promise<ManagedStyle[]> {
  const list = await query<unknown[]>(editor, "styles.manage", { sort: alphabetical ? "alphabetical" : "recommended" });
  return arr(list).map((v) => {
    const o = obj(v);
    const t = str(o.type, "paragraph");
    return {
      id: str(o.id),
      name: str(o.name),
      type: (["paragraph", "character", "linked", "table"].includes(t) ? t : "paragraph") as ManagedStyle["type"],
      builtIn: bool(o.builtIn, true),
      inGallery: bool(o.inGallery),
      hidden: bool(o.hidden),
      basedOn: typeof o.basedOn === "string" ? o.basedOn : null,
      priority: num(o.priority),
      format: obj(o.format),
    };
  });
}

/** A style as the host's `styles.get {name}` gives it: the engine's `Style` (camelCase), its own properties only. */
export interface RawStyle {
  id: string;
  name: string;
  kind: string; // "paragraph" | "character" | "table" | "numbering"
  basedOn: string | null;
  next: string | null;
  linked: string | null;
  chr: Record<string, unknown>;
  para: Record<string, unknown>;
  builtin: boolean;
  /** The host's resolved properties (document defaults and the based-on chain applied), when it sends them. */
  resolvedChr?: Record<string, unknown>;
  resolvedPara?: Record<string, unknown>;
}

export async function getStyle(editor: EditorController, name: string): Promise<RawStyle | null> {
  try {
    const o = obj(await query(editor, "styles.get", { name }));
    if (!o.id && !o.name) return null;
    return {
      id: str(o.id),
      name: str(o.name),
      kind: str(o.kind, "paragraph").toLowerCase(),
      basedOn: typeof o.basedOn === "string" ? o.basedOn : null,
      next: typeof o.next === "string" ? o.next : null,
      linked: typeof o.linked === "string" ? o.linked : null,
      chr: obj(o.chr),
      para: obj(o.para),
      builtin: bool(o.builtin),
      resolvedChr: o.resolvedChr ? obj(o.resolvedChr) : undefined,
      resolvedPara: o.resolvedPara ? obj(o.resolvedPara) : undefined,
    };
  } catch {
    return null;
  }
}

/** A style with its based-on chain applied (root first, the style last), as egui's `resolve_char`/`resolve_para`.
 * Document defaults (docDefaults) aren't exposed, so properties no style in the chain sets stay unset. */
export interface ResolvedStyle {
  style: RawStyle;
  chr: Record<string, unknown>;
  para: Record<string, unknown>;
}

export async function resolveStyle(editor: EditorController, name: string): Promise<ResolvedStyle | null> {
  const style = await getStyle(editor, name);
  if (!style) return null;
  // The host resolves with the document defaults (query `styles.get` → resolvedChr / resolvedPara).
  if (style.resolvedChr && style.resolvedPara) return { style, chr: style.resolvedChr, para: style.resolvedPara };
  const chain: RawStyle[] = [style];
  const seen = new Set([style.id]);
  let base = style.basedOn;
  while (base && !seen.has(base) && chain.length < 20) {
    seen.add(base);
    const b = await getStyle(editor, base);
    if (!b) break;
    chain.unshift(b);
    base = b.basedOn;
  }
  // A character style's text sits in a Normal paragraph: start from Normal's character formatting.
  const chr: Record<string, unknown> = {};
  if (style.kind === "character" && !seen.has("Normal")) {
    const normal = await resolveStyle(editor, "Normal");
    if (normal) Object.assign(chr, normal.chr);
  }
  const para: Record<string, unknown> = {};
  for (const st of chain) {
    for (const [k, v] of Object.entries(st.chr)) if (v !== null && v !== undefined) chr[k] = v;
    for (const [k, v] of Object.entries(st.para)) if (v !== null && v !== undefined) para[k] = v;
  }
  return { style, chr, para };
}

/** Engine colour JSON (`"Auto"`, `{"Rgb":[r,g,b]}`, `[r,g,b]`, `"RRGGBB"`, `"#RRGGBB"`) → `#RRGGBB` | `auto` | `""`. */
export function colorOf(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return /^auto/i.test(v) ? "auto" : normalizeHex(v) ?? "";
  if (Array.isArray(v) && v.length === 3) return "#" + v.map((x) => Number(x).toString(16).padStart(2, "0")).join("").toUpperCase();
  const o = obj(v);
  if (Array.isArray(o.Rgb)) return colorOf(o.Rgb);
  return "";
}

/** Line spacing as ParaProps writes it: `{rule: "multiple"|"atLeast"|"exactly", value}`. */
export interface LineSpacing {
  rule: "multiple" | "atLeast" | "exactly";
  value: number;
}
export function lineSpacingOf(v: unknown): LineSpacing {
  const o = obj(v);
  const rule = str(o.rule, "multiple");
  return { rule: rule === "atLeast" || rule === "exactly" ? rule : "multiple", value: num(o.value) ?? 1 };
}

/** Manage Styles' description of a style (egui `styles.rs::describe`). */
export function describe(st: ManagedStyle): string {
  const f = st.format;
  const pt = (x: number) => String(Math.round(x * 10) / 10);
  const parts = [
    st.type === "character" ? "Character style" : st.type === "linked" ? "Linked style (paragraph and character)" : st.type === "table" ? "Table style" : "Paragraph style",
  ];
  if (st.builtIn) parts.push("Built-in style");
  if (typeof f.font === "string") parts.push(`Font: ${f.font}`);
  if (typeof f.size === "number") parts.push(`${pt(f.size)} pt`);
  if (f.bold === true) parts.push("Bold");
  if (f.italic === true) parts.push("Italic");
  if (typeof f.color === "string") parts.push(`Color: #${f.color.replace(/^#/, "")}`);
  if (typeof f.spaceBefore === "number") parts.push(`Space before: ${pt(f.spaceBefore)} pt`);
  if (typeof f.spaceAfter === "number") parts.push(`Space after: ${pt(f.spaceAfter)} pt`);
  if (st.basedOn) parts.push(`Based on: ${st.basedOn}`);
  return parts.join(", ");
}

/** The glyph Word shows beside a style's name. */
export const styleGlyph = (type: ManagedStyle["type"]) => (type === "character" ? "a" : type === "linked" ? "¶a" : type === "table" ? "⊞" : "¶");

/** Installed font families (protocol `query.fonts`); [] when the host has none. */
export async function fontFamilies(editor: EditorController): Promise<string[]> {
  try {
    const list = await editor.client.run("query.fonts", {});
    return [...new Set(list.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/** CSS for a sample run in the style dialogs' previews (document content: real colours). */
export function sampleCss(chr: { font?: string; size?: number | null; bold?: boolean; italic?: boolean; underline?: boolean; color?: string }): CSSProperties {
  return {
    fontFamily: chr.font ? `"${chr.font}", var(--kx-font-serif, serif)` : undefined,
    fontSize: `${Math.min(28, Math.max(6, chr.size ?? 11)) * (4 / 3)}px`,
    fontWeight: chr.bold ? 700 : 400,
    fontStyle: chr.italic ? "italic" : "normal",
    textDecoration: chr.underline ? "underline" : "none",
    color: chr.color && chr.color !== "auto" ? chr.color : undefined,
  };
}
