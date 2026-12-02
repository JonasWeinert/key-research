// Galleries: the tiles of Styles, Style Sets, Table Styles, Bullet and Numbering Libraries,
// Multilevel Lists, Themes, Theme Colors and Fonts, Picture Styles, Shapes, Decorative Text,
// Equations, SmartArt layouts and chart types. Hovering a tile previews it in the document
// (`cmd.preview`); a click applies it. Galleries show inline in the ribbon (Styles, Table
// Styles) or in menus.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { useEditor, useEditorState, type EditorController, type EditorSnapshot } from "../state/editor";
import { THEMES } from "./colors";
import { MenuPopover } from "./Menu";
import type { BuiltInGallery, GalleryKind, MenuItem, MenuSpec } from "./model";
import { ask, runCommand } from "./util";

export interface GalleryTile {
  key: string;
  label: string;
  cmd: string;
  params?: unknown;
  /** Live preview on hover (default true). */
  preview?: boolean;
  face: ReactNode;
  /** Right-click menu (styles). */
  menu?: MenuItem[];
  section?: string;
}

export interface GalleryConfig {
  columns: number;
  /** Tile size in px (inline and dropped down). */
  tile: [number, number];
  caption?: boolean;
  load: (editor: EditorController) => GalleryTile[] | Promise<GalleryTile[]>;
  current?: (s: EditorSnapshot) => string | null | undefined;
  /** Reload when this part of the state changes. */
  key?: (s: EditorSnapshot) => unknown;
}

const sw = (hex: string): CSSProperties => ({ "--kr-swatch": hex.startsWith("#") ? hex : `#${hex}` }) as CSSProperties;

// ── styles ────────────────────────────────────────────────────────────
type StyleInfo = { name: string; id?: string; kind: "paragraph" | "character" | "table" | "list" | "linked"; quick: boolean; builtIn: boolean; inUse: boolean };

/** A sample of a style's look from its name (the host sends no formatting for styles yet). */
function styleLook(name: string): CSSProperties {
  const n = name.toLowerCase();
  const m = /^heading\s*(\d)/.exec(n);
  if (m) {
    const lvl = +m[1];
    return { fontSize: [0, 17, 15, 13.5, 13, 12.5, 12, 12, 12, 12][lvl], fontWeight: lvl <= 2 ? 500 : 600, fontStyle: lvl >= 4 ? "italic" : undefined, color: "var(--kr-doc-accent)" };
  }
  if (n === "title") return { fontSize: 20, letterSpacing: "-0.02em" };
  if (n === "subtitle") return { fontSize: 13, color: "var(--kr-doc-muted)", letterSpacing: "0.04em" };
  if (n.includes("emphasis")) return { fontStyle: "italic", fontWeight: n.includes("strong") || n.includes("intense") ? 600 : undefined, color: n.includes("intense") ? "var(--kr-doc-accent)" : undefined };
  if (n === "strong") return { fontWeight: 700 };
  if (n.includes("quote")) return { fontStyle: "italic", color: n.includes("intense") ? "var(--kr-doc-accent)" : "var(--kr-doc-muted)" };
  if (n.includes("reference")) return { fontVariant: "small-caps", color: n.includes("intense") ? "var(--kr-doc-accent)" : undefined, fontWeight: n.includes("intense") ? 700 : undefined };
  if (n.includes("book title")) return { fontStyle: "italic", fontWeight: 700 };
  if (n.includes("list paragraph")) return { paddingLeft: 10 };
  if (n.includes("no spacing")) return {};
  if (n.includes("caption")) return { fontSize: 10, fontStyle: "italic", color: "var(--kr-doc-accent)" };
  return {};
}

/** The style tile's sample, in letter pairs: as many pairs as fit the tile show, as in Word's
 *  gallery (a large style shows "AaBb"), and none is cut through. */
const SAMPLE = ["Aa", "Bb", "Cc", "Dd"];

async function loadStyles(editor: EditorController): Promise<GalleryTile[]> {
  let styles: StyleInfo[] = [];
  try {
    styles = await editor.client.run("query.styles", { doc: editor.state.doc });
  } catch {
    styles = ["Normal", "No Spacing", "Heading 1", "Heading 2", "Heading 3", "Title", "Subtitle", "Subtle Emphasis", "Emphasis", "Intense Emphasis", "Strong", "Quote", "Intense Quote", "List Paragraph"].map((name) => ({ name, kind: "paragraph", quick: true, builtIn: true, inUse: false }));
  }
  return styles
    .filter((s) => s.quick && s.kind !== "table" && s.kind !== "list")
    .map((s) => ({
      key: s.name,
      label: s.name,
      cmd: s.kind === "character" ? "format.charStyle" : "para.style",
      params: { style: s.name },
      face: (
        <span className="kr-style-tile">
          <span className="kr-style-sample" style={styleLook(s.name)} aria-hidden="true">
            {SAMPLE.map((pair) => <span key={pair}>{pair}</span>)}
          </span>
          <span className="kr-style-name">{s.name}</span>
        </span>
      ),
      menu: [
        { cmd: "styles.updateToMatch", params: { style: s.name }, label: `Update ${s.name} to Match Selection` },
        { cmd: "ui.dialog", params: { name: "modifyStyle", style: s.name }, label: "Modify…" },
        { kind: "separator" },
        { cmd: "select.similar", label: "Select All Instances" },
        { cmd: "styles.addToGallery", params: { style: s.name, value: false }, label: "Remove from Style Gallery" },
      ],
    }));
}

async function loadTableStyles(editor: EditorController): Promise<GalleryTile[]> {
  let styles: StyleInfo[] = [];
  try {
    styles = (await editor.client.run("query.styles", { doc: editor.state.doc })).filter((s) => s.kind === "table");
  } catch {
    styles = [];
  }
  const accents = (THEMES[0].accents as string[]).map((a) => `#${a}`);
  return styles.map((s, i) => {
    const plain = /plain|normal|table grid/i.test(s.name);
    const accent = /accent\s*(\d)/i.exec(s.name);
    const color = accent ? accents[(+accent[1] - 1) % 6] : plain ? "#808080" : accents[i % 6];
    const banded = /grid|list/i.test(s.name) && !/table grid/i.test(s.name);
    const header = !plain;
    return {
      key: s.id ?? s.name,
      label: s.name,
      cmd: "table.style",
      params: { style: s.name },
      face: (
        <span className={`kr-table-tile${banded ? " is-banded" : ""}${header ? " has-header" : ""}${/light/i.test(s.name) ? " is-light" : ""}`} style={sw(color)}>
          {Array.from({ length: 5 }, (_, r) => (
            <span key={r} className="kr-table-tile-row">
              {Array.from({ length: 5 }, (_, c) => <span key={c} />)}
            </span>
          ))}
        </span>
      ),
      section: s.builtIn ? "Built-In" : "Custom",
    };
  });
}

// ── lists ─────────────────────────────────────────────────────────────
const BULLETS: { char: string; label: string }[] = [
  { char: "•", label: "Filled round bullet" }, { char: "○", label: "Hollow round bullet" }, { char: "■", label: "Filled square bullet" },
  { char: "◆", label: "Diamond bullet" }, { char: "➢", label: "Arrow bullet" }, { char: "✓", label: "Check mark bullet" },
  { char: "★", label: "Star bullet" }, { char: "–", label: "Dash bullet" }, { char: "❖", label: "Four diamonds bullet" },
];
const NUMBERINGS: { kind: string; label: string; marks: string[] }[] = [
  { kind: "numbered", label: "1. 2. 3.", marks: ["1.", "2.", "3."] },
  { kind: "numberedParen", label: "1) 2) 3)", marks: ["1)", "2)", "3)"] },
  { kind: "upperLetter", label: "A. B. C.", marks: ["A.", "B.", "C."] },
  { kind: "lowerLetter", label: "a) b) c)", marks: ["a)", "b)", "c)"] },
  { kind: "lowerRoman", label: "i. ii. iii.", marks: ["i.", "ii.", "iii."] },
  { kind: "outline", label: "I. II. III.", marks: ["I.", "II.", "III."] },
];
const MULTILEVEL: { preset?: string; kind?: string; label: string; marks: string[] }[] = [
  { kind: "outline", label: "1) a) i)", marks: ["1)", "a)", "i)"] },
  { kind: "legal", label: "1. 1.1. 1.1.1.", marks: ["1.", "1.1.", "1.1.1."] },
  { preset: "headings", label: "1 Heading 1 / 1.1 Heading 2", marks: ["1 Heading 1", "1.1 Heading 2", "1.1.1 Heading 3"] },
  { preset: "article", label: "Article I. Section 1.01", marks: ["Article I.", "Section 1.01", "(a)"] },
  { preset: "outlineHeadings", label: "I. A. 1. Headings", marks: ["I. Heading 1", "A. Heading 2", "1. Heading 3"] },
  { preset: "chapter", label: "Chapter 1 Heading", marks: ["Chapter 1 Heading", "Heading 2", "Heading 3"] },
];

const listFace = (marks: string[], indent: boolean) => (
  <span className="kr-list-tile">
    {marks.map((m, i) => (
      <span key={i} className="kr-list-tile-row" style={indent ? { paddingLeft: i * 7 } : undefined}>
        <span className="kr-list-mark">{m}</span>
        <span className="kr-list-line" />
      </span>
    ))}
  </span>
);

// ── shapes, objects ───────────────────────────────────────────────────
/** Shapes the Shapes galleries offer: a kind, its label, its outline in the 16-unit icon grid. */
export const SHAPE_PATHS: { kind: string; label: string; d: string; section: string }[] = [
  { kind: "line", label: "Line", d: "M3 13 13 3", section: "Lines" },
  { kind: "arrow", label: "Arrow", d: "M3 13 13 3M8.5 3H13V7.5", section: "Lines" },
  { kind: "straightConnector", label: "Straight Connector", d: "M3 13 13 3", section: "Lines" },
  { kind: "elbowConnector", label: "Elbow Connector", d: "M2.5 12.5H8V3.5H13.5", section: "Lines" },
  { kind: "curvedConnector", label: "Curved Connector", d: "M2.5 12.5C8 12.5 8 3.5 13.5 3.5", section: "Lines" },
  { kind: "rectangle", label: "Rectangle", d: "M2.5 3.5H13.5V12.5H2.5Z", section: "Basic Shapes" },
  { kind: "roundedRectangle", label: "Rounded Rectangle", d: "M5 3.5H11A2.5 2.5 0 0 1 13.5 6V10A2.5 2.5 0 0 1 11 12.5H5A2.5 2.5 0 0 1 2.5 10V6A2.5 2.5 0 0 1 5 3.5Z", section: "Basic Shapes" },
  { kind: "ellipse", label: "Oval", d: "M2.5 8A5.5 4.5 0 1 0 13.5 8 5.5 4.5 0 1 0 2.5 8Z", section: "Basic Shapes" },
  { kind: "triangle", label: "Triangle", d: "M8 2.5 13.5 13H2.5Z", section: "Basic Shapes" },
  { kind: "diamond", label: "Diamond", d: "M8 2 14 8 8 14 2 8Z", section: "Basic Shapes" },
  { kind: "star", label: "Star", d: "M8 2 9.6 6.2 14 6.4 10.5 9.1 11.8 13.5 8 11 4.2 13.5 5.5 9.1 2 6.4 6.4 6.2Z", section: "Basic Shapes" },
  { kind: "heart", label: "Heart", d: "M8 13.4C5.4 11.6 2.25 9.3 2.25 6.2 2.25 4.3 3.7 2.85 5.45 2.85 6.6 2.85 7.5 3.45 8 4.3 8.5 3.45 9.4 2.85 10.55 2.85 12.3 2.85 13.75 4.3 13.75 6.2 13.75 9.3 10.6 11.6 8 13.4Z", section: "Basic Shapes" },
];
export const shapeFace = (d: string) => (
  <svg className="kr-shape-tile" viewBox="0 0 16 16" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const WORDART: { style: string; label: string }[] = [
  { style: "solid", label: "Fill: Solid" }, { style: "outlined", label: "Outline" }, { style: "hollow", label: "Hollow" },
  { style: "gradient", label: "Gradient" }, { style: "shadowed", label: "Shadow" }, { style: "glowing", label: "Glow" },
  { style: "reflected", label: "Reflection" }, { style: "sunset", label: "Sunset" },
];
const PICTURE_STYLES: { style: string; label: string }[] = [
  { style: "simpleFrame", label: "Simple Frame" }, { style: "thickFrame", label: "Thick Frame" }, { style: "rounded", label: "Rounded Rectangle" },
  { style: "softEdge", label: "Soft Edge Rectangle" }, { style: "shadow", label: "Drop Shadow Rectangle" },
];
const SMARTART: { layout: string; label: string; icon: IconName }[] = [
  { layout: "basicList", label: "Basic List", icon: "buildingBlockControl" }, { layout: "process", label: "Process", icon: "nextRecord" },
  { layout: "cycle", label: "Cycle", icon: "repeat" }, { layout: "hierarchy", label: "Hierarchy", icon: "smartArt" },
  { layout: "pyramid", label: "Pyramid", icon: "warning" }, { layout: "radial", label: "Radial", icon: "corrections" },
  { layout: "matrix", label: "Matrix", icon: "quickParts" }, { layout: "venn", label: "Venn", icon: "changeColors" },
];
const CHARTS: { type: string; label: string; icon: IconName }[] = [
  { type: "column", label: "Clustered Column", icon: "chart" }, { type: "columnStacked", label: "Stacked Column", icon: "stackedChart" },
  { type: "bar", label: "Clustered Bar", icon: "barChart" }, { type: "barStacked", label: "Stacked Bar", icon: "barChart" },
  { type: "line", label: "Line", icon: "lineChart" }, { type: "area", label: "Area", icon: "areaChart" },
  { type: "pie", label: "Pie", icon: "chartType" }, { type: "doughnut", label: "Doughnut", icon: "doughnutChart" }, { type: "scatter", label: "Scatter", icon: "scatterChart" },
];
const STYLE_SETS = ["default", "basic", "lines", "shaded", "casual", "centered", "minimalist", "title"];

const caps = (s: string) => s.replace(/^./, (c) => c.toUpperCase()).replace(/([a-z])([A-Z])/g, "$1 $2");

export const GALLERIES: Record<BuiltInGallery, GalleryConfig> = {
  styles: { columns: 6, tile: [76, 54], load: loadStyles, current: (s) => s.format.style, key: (s) => s.rev },
  tableStyles: { columns: 7, tile: [64, 46], load: loadTableStyles, current: (s) => s.commands["table.style"]?.value as string | undefined },
  styleSets: {
    columns: 4,
    tile: [58, 62],
    load: () =>
      STYLE_SETS.map((name) => ({
        key: name,
        label: `Style Set: ${caps(name)}`,
        cmd: "design.styleSet",
        params: { name },
        face: (
          <span className={`kr-styleset-tile is-${name}`}>
            <span className="kr-styleset-title">Title</span>
            <span className="kr-styleset-heading">Heading 1</span>
            <span className="kr-styleset-line" />
            <span className="kr-styleset-line" />
            <span className="kr-styleset-line is-short" />
          </span>
        ),
      })),
  },
  bullets: {
    columns: 3,
    tile: [44, 44],
    load: () => [
      { key: "none", label: "None", cmd: "para.bullets", params: { off: true }, face: <span className="kr-list-none">None</span> },
      ...BULLETS.map((b) => ({ key: b.char, label: b.label, cmd: "para.bullets", params: { kind: b.char === "•" ? "bullet" : b.char }, face: <span className="kr-bullet-tile">{b.char}</span> })),
    ],
  },
  numbering: {
    columns: 3,
    tile: [62, 62],
    load: () => [
      { key: "none", label: "None", cmd: "para.numbering", params: { off: true }, face: <span className="kr-list-none">None</span> },
      ...NUMBERINGS.map((x) => ({ key: x.kind, label: x.label, cmd: "para.numbering", params: { kind: x.kind }, face: listFace(x.marks, false) })),
    ],
  },
  multilevel: {
    columns: 3,
    tile: [76, 62],
    load: () =>
      MULTILEVEL.map((x) => ({
        key: x.preset ?? x.kind!,
        label: x.label,
        cmd: x.preset ? "list.multilevelPreset" : "para.multilevel",
        params: x.preset ? { preset: x.preset } : { kind: x.kind },
        face: listFace(x.marks, true),
      })),
  },
  themes: {
    columns: 4,
    tile: [70, 58],
    caption: true,
    current: (s) => s.commands["design.theme"]?.value as string | undefined,
    load: async (editor) => {
      const names = await ask<string[]>(editor, "design.themes", {}, THEMES.map((t) => t.name));
      return names.map((name) => {
        const t = THEMES.find((x) => x.name === name);
        return {
          key: name,
          label: name,
          cmd: "design.theme",
          params: { name },
          face: (
            <span className="kr-theme-tile">
              <span className="kr-theme-aa" style={{ fontFamily: t ? `"${t.heading}", var(--kx-font)` : undefined }}>Aa</span>
              <span className="kr-theme-bars">{(t?.accents ?? []).slice(0, 4).map((a) => <span key={a} style={sw(a)} />)}</span>
            </span>
          ),
        };
      });
    },
  },
  themeColors: {
    columns: 1,
    tile: [220, 22],
    caption: true,
    load: () =>
      THEMES.map((t) => ({
        key: t.name,
        label: t.name,
        cmd: "design.themeColors",
        params: { name: t.name },
        face: (
          <span className="kr-themecolor-row">
            <span className="kr-themecolor-chips">{t.accents.map((a) => <span key={a} style={sw(a)} />)}</span>
            <span>{t.name}</span>
          </span>
        ),
      })),
  },
  themeFonts: {
    columns: 1,
    tile: [220, 44],
    caption: true,
    load: () =>
      THEMES.map((t) => ({
        key: t.name,
        label: `${t.name}: ${t.heading} / ${t.body}`,
        cmd: "design.themeFonts",
        params: { heading: t.heading, body: t.body },
        face: (
          <span className="kr-themefont-row">
            <span className="kr-themefont-aa" style={{ fontFamily: `"${t.heading}"` }}>Aa</span>
            <span className="kr-themefont-names">
              <span className="kr-themefont-name">{t.name}</span>
              <span style={{ fontFamily: `"${t.heading}"` }}>{t.heading}</span>
              <span style={{ fontFamily: `"${t.body}"` }}>{t.body}</span>
            </span>
          </span>
        ),
      })),
  },
  pictureStyles: {
    columns: 5,
    tile: [52, 44],
    load: () =>
      PICTURE_STYLES.map((p) => ({ key: p.style, label: p.label, cmd: "picture.style", params: { style: p.style }, face: <span className={`kr-picstyle-tile is-${p.style}`}><Icon name="picture" size={18} /></span> })),
  },
  shapes: {
    columns: 6,
    tile: [30, 30],
    load: () => SHAPE_PATHS.map((s) => ({ key: s.kind, label: s.label, cmd: "insert.shape", params: { kind: s.kind }, preview: false, face: shapeFace(s.d), section: s.section })),
  },
  wordArt: {
    columns: 4,
    tile: [44, 40],
    load: () =>
      WORDART.map((w) => ({ key: w.style, label: w.label, cmd: "insert.wordArt", params: { style: w.style }, preview: false, face: <span className={`kr-wordart-tile is-${w.style}`}>A</span> })),
  },
  equations: {
    columns: 1,
    tile: [260, 36],
    caption: true,
    load: async (editor) => {
      const g = await ask<{ builtins?: { id: string; label: string; linear: string }[] }>(editor, "equation.gallery", {}, {});
      const list = g.builtins ?? [
        { id: "area", label: "Area of Circle", linear: "A=πr^2" }, { id: "binomial", label: "Binomial Theorem", linear: "(x+a)^n=∑_(k=0)^n (n¦k) x^k a^(n-k)" },
        { id: "pythagoras", label: "Pythagorean Theorem", linear: "a^2+b^2=c^2" }, { id: "quadratic", label: "Quadratic Formula", linear: "x=(-b±√(b^2-4ac))/2a" },
      ];
      return list.map((b) => ({
        key: b.id,
        label: b.label,
        cmd: "insert.equation",
        params: { builtin: b.id },
        preview: false,
        face: (
          <span className="kr-equation-row">
            <span className="kr-equation-label">{b.label}</span>
            <span className="kr-equation-linear">{b.linear}</span>
          </span>
        ),
      }));
    },
  },
  pens: {
    columns: 6,
    tile: [30, 30],
    load: () =>
      [
        ["pen", "000000", "Black Pen"], ["pen", "C00000", "Red Pen"], ["pen", "0070C0", "Blue Pen"], ["pencil", "404040", "Pencil"],
        ["highlighter", "FFFF00", "Yellow Highlighter"], ["highlighter", "00FF00", "Green Highlighter"],
      ].map(([tool, color, label]) => ({
        key: `${tool}-${color}`,
        label,
        cmd: `draw.${tool}`,
        params: { color },
        preview: false,
        face: <span className="kr-pen-tile" style={sw(color)}><Icon name={tool === "pen" ? "pen" : tool === "pencil" ? "pencil" : "highlighter"} size={18} /></span>,
      })),
  },
  smartArtLayouts: {
    columns: 4,
    tile: [52, 48],
    load: () => SMARTART.map((x) => ({ key: x.layout, label: x.label, cmd: "smartArt.layout", params: { layout: x.layout }, face: <Icon name={x.icon} size={22} /> })),
  },
  chartTypes: {
    columns: 3,
    tile: [64, 52],
    caption: true,
    load: () => CHARTS.map((x) => ({ key: x.type, label: x.label, cmd: "chart.type", params: { type: x.type }, preview: false, face: <Icon name={x.icon} size={22} /> })),
  },
};

const registered = new Map<string, GalleryConfig>();
/** Adds a gallery an editor's tabs name by `kind` (PowerPoint's transitions, animations, layouts). */
export function registerGallery(kind: string, config: GalleryConfig): void {
  registered.set(kind, config);
}
const EMPTY: GalleryConfig = { columns: 4, tile: [64, 48], load: () => [] };
function galleryConfig(kind: GalleryKind): GalleryConfig {
  return (GALLERIES as Record<string, GalleryConfig>)[kind] ?? registered.get(kind) ?? EMPTY;
}

/** Loads a gallery's tiles (reloading when its key changes). */
export function useGallery(kind: GalleryKind): GalleryTile[] {
  const editor = useEditor();
  const cfg = galleryConfig(kind);
  const key = useEditorState((s) => (cfg.key ? cfg.key(s) : 0));
  const [tiles, setTiles] = useState<GalleryTile[]>(() => {
    const r = cfg.load(editor);
    return Array.isArray(r) ? r : [];
  });
  useEffect(() => {
    let live = true;
    Promise.resolve(cfg.load(editor)).then((t) => live && setTiles(t), () => {});
    return () => {
      live = false;
    };
  }, [cfg, editor, key]);
  return tiles;
}

/** Hover preview that ends when the pointer leaves or the gallery closes. */
function usePreview() {
  const editor = useEditor();
  const on = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const end = () => {
    window.clearTimeout(timer.current);
    if (on.current) {
      on.current = false;
      void editor.preview(null).catch(() => {});
    }
  };
  useEffect(() => end, []); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    start(t: GalleryTile) {
      if (t.preview === false) return;
      window.clearTimeout(timer.current);
      // A short delay keeps a pointer sweeping across the gallery from rendering every tile.
      timer.current = window.setTimeout(() => {
        on.current = true;
        void editor.preview(t.cmd, t.params).catch(() => {});
      }, 120);
    },
    end,
    picked() {
      window.clearTimeout(timer.current);
      on.current = false;
    },
  };
}

export function Tile({ tile, size, current, caption, onPick, preview }: { tile: GalleryTile; size: [number, number]; current: boolean; caption?: boolean; onPick: () => void; preview: ReturnType<typeof usePreview> }) {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        data-row
        className={`kr-tile${current ? " is-current" : ""}${caption ? " has-caption" : ""}`}
        style={{ width: size[0], height: size[1] }}
        title={tile.label}
        aria-label={tile.label}
        aria-pressed={current}
        onMouseEnter={() => preview.start(tile)}
        onMouseLeave={preview.end}
        onFocus={() => preview.start(tile)}
        onBlur={preview.end}
        onClick={() => {
          preview.picked();
          onPick();
        }}
        onContextMenu={(e) => {
          if (!tile.menu) return;
          e.preventDefault();
          setMenuAt({ x: e.clientX, y: e.clientY });
        }}
      >
        {tile.face}
      </button>
      {menuAt && tile.menu && <MenuPopover anchor={menuAt} spec={tile.menu} onClose={() => setMenuAt(null)} />}
    </>
  );
}

/** A gallery in a menu: sections of tiles in a grid. */
export function GalleryGrid({ kind, close }: { kind: GalleryKind | "custom"; close: () => void }) {
  const editor = useEditor();
  const tiles = useGallery(kind === "custom" ? "shapes" : kind);
  const cfg = galleryConfig(kind === "custom" ? "shapes" : kind);
  const current = useEditorState((s) => cfg.current?.(s));
  const preview = usePreview();
  const sections = [...new Set(tiles.map((t) => t.section ?? ""))];
  return (
    <div className="kr-gallery-grid">
      {sections.map((sec) => (
        <div key={sec || "all"}>
          {sec && <div className="kr-menu-heading">{sec}</div>}
          <div className="kr-tiles" style={{ gridTemplateColumns: `repeat(${cfg.columns}, ${cfg.tile[0]}px)` }}>
            {tiles
              .filter((t) => (t.section ?? "") === sec)
              .map((t) => (
                <Tile
                  key={t.key}
                  tile={t}
                  size={cfg.tile}
                  caption={cfg.caption}
                  current={current === t.key}
                  preview={preview}
                  onPick={() => {
                    close();
                    void runCommand(editor, t.cmd, t.params);
                  }}
                />
              ))}
          </div>
        </div>
      ))}
      {!tiles.length && <div className="kr-menu-loading">Nothing to show</div>}
    </div>
  );
}

/** A gallery inline in the ribbon: one or more rows of tiles, scroll arrows and a drop-down. */
export function RibbonGallery({ kind, rows = 1, tileWidth, footer, label, compact, columns: wide = 5 }: { kind: GalleryKind; rows?: number; tileWidth?: number; footer?: MenuSpec; label: string; compact: boolean; columns?: number }) {
  const editor = useEditor();
  const tiles = useGallery(kind);
  const cfg = galleryConfig(kind);
  // Compact: the styles galleries keep two columns rather than folding to a button.
  const columns = compact ? 2 : wide;
  const size: [number, number] = [tileWidth ?? cfg.tile[0], rows > 1 ? Math.floor(58 / rows) : cfg.tile[1]];
  const current = useEditorState((s) => cfg.current?.(s));
  const preview = usePreview();
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const perRow = columns;
  const page = perRow * rows;
  const shown = tiles.slice(offset, offset + page);
  const spec: MenuSpec = [{ kind: "gallery", gallery: kind }, ...(footer && Array.isArray(footer) && footer.length ? [{ kind: "separator" } as MenuItem, ...footer] : [])];
  if (compact && kind !== "styles" && kind !== "tableStyles") {
    return (
      <span className="kr-gallery-compact">
        <button type="button" className="kr-btn is-large" onClick={() => setOpen(true)} ref={box as unknown as React.RefObject<HTMLButtonElement>} onMouseDown={(e) => e.preventDefault()}>
          <Icon name={kind === "styleSets" ? "styleSet" : kind === "pictureStyles" ? "pictureStyles" : kind === "pens" ? "pen" : kind === "smartArtLayouts" ? "smartArtLayouts" : "styles"} size={24} />
          <span className="kr-btn-label">{label}<Icon name="chevronDown" size={10} className="kr-caret" /></span>
        </button>
        {open && <MenuPopover anchor={box.current} spec={spec} onClose={() => setOpen(false)} className="is-wide" label={label} />}
      </span>
    );
  }
  return (
    <div className="kr-gallery" role="listbox" aria-label={label}>
      <div className="kr-gallery-tiles" ref={box} style={{ gridTemplateRows: `repeat(${rows}, ${size[1]}px)`, gridAutoColumns: `${size[0]}px`, ["--kr-gallery-width" as string]: `${Math.min(tiles.length || 5, columns) * (size[0] + 2) + 4}px` }}>
        {shown.map((t) => (
          <Tile key={t.key} tile={t} size={size} current={current === t.key} preview={preview} onPick={() => void runCommand(editor, t.cmd, t.params)} />
        ))}
      </div>
      <div className="kr-gallery-arrows">
        <button type="button" aria-label="Previous row" disabled={offset === 0} onMouseDown={(e) => e.preventDefault()} onClick={() => setOffset(Math.max(0, offset - page))}>
          <Icon name="chevronUp" size={10} />
        </button>
        <button type="button" aria-label="Next row" disabled={offset + page >= tiles.length} onMouseDown={(e) => e.preventDefault()} onClick={() => setOffset(offset + page)}>
          <Icon name="chevronDown" size={10} />
        </button>
        <button type="button" aria-label={`More ${label}`} className="kr-gallery-more" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)}>
          <Icon name="chevronDown" size={10} />
          <span className="kr-gallery-more-line" />
        </button>
      </div>
      {open && <MenuPopover anchor={box.current} spec={spec} onClose={() => setOpen(false)} className="is-wide" label={label} />}
    </div>
  );
}
