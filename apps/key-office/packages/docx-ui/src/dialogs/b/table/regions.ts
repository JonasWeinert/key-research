// A table style's 13 parts as the New/Modify Table Style dialog edits them, resolved through the
// based-on chain from the raw styles (`query {name: "styles.get"}` answers a wordcraft_doc Style
// as serde writes it). A port of egui's `table_regions` / `region_of` and wordcraft_doc's
// `StyleSheet::table_style`, `TableStyleParts::overlay` and `TableStyleParts::part`.
import type { EditorController } from "../../../state/editor";
import { query } from "../kit";
import type { Borders as RegionBorders, Line, Region } from "./style";

type J = Record<string, unknown>;
const o = (v: unknown): J => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : {});
const some = (v: unknown) => v !== undefined && v !== null;

/** Fields of `patch` that are set win (`overlay_fields!`). */
function overlay(base: J, patch: J): J {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) if (some(v)) out[k] = v;
  return out;
}
const EDGES = ["top", "left", "bottom", "right", "between", "inside_v"] as const;
function mergeBorders(b: unknown, p: unknown): J | null {
  if (some(b) && some(p)) return overlay(o(b), o(p));
  return some(p) ? o(p) : some(b) ? o(b) : null;
}

const BORDER_FIELDS = ["borders", "headerBorders", "bandBorders", "firstColBorders", "lastColBorders", "totalBorders", "colBandBorders"];
const CHR_FIELDS = ["headerChr", "bandChr", "firstColChr", "totalChr", "lastColChr", "colBandChr"];

/** `TableStyleParts::overlay`: what `patch` sets wins; borders merge edge by edge. */
function overlayParts(base: J, patch: J): J {
  const out: J = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (k === "regions") continue;
    if (BORDER_FIELDS.includes(k)) out[k] = mergeBorders(base[k], v);
    else if (CHR_FIELDS.includes(k)) out[k] = overlay(o(base[k]), o(v));
    else if (some(v)) out[k] = v;
  }
  const regions: J = { ...o(base.regions) };
  for (const [k, f] of Object.entries(o(patch.regions))) regions[k] = overlayPart(o(regions[k]), o(f));
  out.regions = regions;
  return out;
}

/** `PartFormat::overlay`. */
function overlayPart(base: J, patch: J): J {
  return {
    chr: overlay(o(base.chr), o(patch.chr)),
    fill: some(patch.fill) ? patch.fill : base.fill,
    borders: mergeBorders(base.borders, patch.borders),
    align: some(patch.align) ? patch.align : base.align,
    vAlign: some(patch.vAlign) ? patch.vAlign : base.vAlign,
  };
}

/** `TableStyleParts::part`. */
function partOf(t: J, p: string): J {
  const extra = o(o(t.regions)[p]);
  const named = (chr: unknown, fill: unknown, borders: unknown): J => ({ chr: o(chr), fill, borders, align: extra.align, vAlign: extra.vAlign });
  switch (p) {
    case "wholeTable":
      return { chr: {}, fill: t.fill, borders: t.borders, align: null, vAlign: extra.vAlign };
    case "firstRow":
      return named(t.headerChr, t.headerFill, t.headerBorders);
    case "lastRow": {
      const top = t.totalBorderTop;
      const borders = some(t.totalBorders) ? { ...o(t.totalBorders), top: some(o(t.totalBorders).top) ? o(t.totalBorders).top : top } : some(top) ? { top } : null;
      return named(t.totalChr, t.totalFill, borders);
    }
    case "firstCol":
      return named(t.firstColChr, t.firstColFill, t.firstColBorders);
    case "lastCol":
      return named(t.lastColChr, t.lastColFill, t.lastColBorders);
    case "band1Vert":
      return named(t.colBandChr, t.colBandFill, t.colBandBorders);
    case "band1Horz":
      return named(t.bandChr, t.bandFill, t.bandBorders);
    default:
      return { chr: o(extra.chr), fill: extra.fill, borders: extra.borders, align: extra.align, vAlign: extra.vAlign };
  }
}

/** `[r, g, b]` (or a string) as `RRGGBB`; "" for none. */
export function hex(v: unknown): string {
  if (Array.isArray(v) && v.length === 3) return v.map((n) => Math.max(0, Math.min(255, Number(n) | 0)).toString(16).padStart(2, "0")).join("").toUpperCase();
  if (typeof v === "string" && /^#?[0-9a-f]{6}$/i.test(v)) return v.replace(/^#/, "").toUpperCase();
  return "";
}
/** `TextColor` as serde writes it: `"Auto"` or `{ "Rgb": [r, g, b] }`. */
function textColor(v: unknown): string {
  if (v && typeof v === "object" && "Rgb" in (v as J)) return hex((v as J).Rgb);
  return typeof v === "string" && v !== "Auto" ? hex(v) : "";
}
const sizeText = (pt: number) => (Math.abs(pt - Math.round(pt)) < 0.01 ? String(Math.round(pt)) : pt.toFixed(1));

const CELL_ALIGNS: [string, string, string][] = [
  ["topLeft", "top", "left"],
  ["topCenter", "top", "center"],
  ["topRight", "top", "right"],
  ["centerLeft", "center", "left"],
  ["center", "center", "center"],
  ["centerRight", "center", "right"],
  ["bottomLeft", "bottom", "left"],
  ["bottomCenter", "bottom", "center"],
  ["bottomRight", "bottom", "right"],
];
function alignName(h: unknown, v: unknown): string {
  if (!some(h) && !some(v)) return "";
  let ha = typeof h === "string" ? h : "left";
  if (ha === "justify" || ha === "distribute") ha = "left";
  const va = typeof v === "string" ? v : "top";
  return CELL_ALIGNS.find(([, vv, hh]) => vv === va && hh === ha)?.[0] ?? "";
}

function line(v: unknown): Line | null {
  if (!some(v)) return null;
  const b = o(v);
  const color = hex(b.color);
  return { style: typeof b.style === "string" ? b.style : "none", width: typeof b.width === "number" ? b.width : 0, color: color || null };
}
function borders(v: unknown): RegionBorders {
  const b = o(v);
  const out: RegionBorders = {};
  const map: [keyof RegionBorders, (typeof EDGES)[number]][] = [
    ["top", "top"],
    ["bottom", "bottom"],
    ["left", "left"],
    ["right", "right"],
    ["insideH", "between"],
    ["insideV", "inside_v"],
  ];
  for (const [k, e] of map) {
    const l = line(b[e]);
    if (l) out[k] = l;
  }
  return out;
}

/** The parts' param names in the dialog's order. */
const PART_KEYS = ["wholeTable", "firstRow", "lastRow", "firstCol", "lastCol", "band1Horz", "band2Horz", "band1Vert", "band2Vert", "nwCell", "neCell", "swCell", "seCell"];

/** A table style merged with its based-on chain, base first: `{para, chr, parts}`. */
function merge(chain: J[]): { para: J; chr: J; parts: J } {
  let para: J = {};
  let chr: J = {};
  let parts: J = {};
  for (const s of chain) {
    para = overlay(para, o(s.para));
    chr = overlay(chr, o(s.chr));
    if (some(s.table)) parts = overlayParts(parts, o(s.table));
  }
  return { para, chr, parts };
}

/** The 13 regions of a merged table style (egui `region_of`). */
export function regionsOf(chain: J[]): Region[] {
  const st = merge(chain);
  return PART_KEYS.map((p) => {
    const f = partOf(st.parts, p);
    if (p === "wholeTable") {
      f.chr = st.chr;
      f.align = st.para.align;
    }
    const c = overlay(st.chr, o(f.chr));
    return {
      font: typeof c.font === "string" ? c.font : "",
      size: typeof c.size === "number" ? sizeText(c.size) : "",
      bold: c.bold === true,
      italic: c.italic === true,
      underline: typeof c.underline === "string" && c.underline !== "none",
      color: textColor(c.color),
      fill: hex(f.fill),
      borders: borders(f.borders),
      align: alignName(f.align, f.vAlign),
    };
  });
}

/** The based-on chain of table style `id`, base first (other kinds skipped), from `styles.get`. */
export async function tableChain(editor: EditorController, id: string, cache: Map<string, J>): Promise<J[]> {
  const chain: J[] = [];
  const seen = new Set<string>();
  let at: string | null = id;
  while (at && !seen.has(at) && chain.length < 32) {
    seen.add(at);
    let st = cache.get(at);
    if (!st) {
      try {
        st = o(await query(editor, "styles.get", { name: at }));
      } catch {
        break;
      }
      cache.set(at, st);
    }
    chain.unshift(st);
    at = typeof st.basedOn === "string" ? st.basedOn : null;
  }
  return chain.filter((s) => s.kind === "table");
}

/** Regions for table style `id`: computed from the raw styles. */
export async function tableRegions(editor: EditorController, id: string, cache: Map<string, J>): Promise<Region[]> {
  return regionsOf(await tableChain(editor, id, cache));
}
