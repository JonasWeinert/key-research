// PowerPoint's galleries on the kit's gallery frame: layouts, themes and variants, transitions,
// animations, shapes and shape quick styles. Lists come from the engine (`transition.list`,
// `animation.list`, `design.themes`, `design.variants`, `shape.presets`) when it answers them as
// queries, else from DeckCraft's own names (crates/engine/src/cmd/{transition,animation}.rs).
import { useEffect, useState } from "react";
import { rgbaImage } from "@key/office-kit/canvas/tiles";
import { Icon, type IconName } from "@key/office-kit/icons";
import { registerGallery, SHAPE_PATHS, shapeFace, type GalleryTile } from "@key/office-kit/ribbon/galleries";
import { ask } from "@key/office-kit/ribbon/util";
import type { EditorController } from "@key/office-kit/state/editor";

/** Slide layouts by kind (slide.new / slide.layout `layout`). */
export const LAYOUTS: { kind: string; label: string }[] = [
  { kind: "title", label: "Title Slide" },
  { kind: "titleAndContent", label: "Title and Content" },
  { kind: "sectionHeader", label: "Section Header" },
  { kind: "twoContent", label: "Two Content" },
  { kind: "comparison", label: "Comparison" },
  { kind: "titleOnly", label: "Title Only" },
  { kind: "blank", label: "Blank" },
  { kind: "contentWithCaption", label: "Content with Caption" },
  { kind: "pictureWithCaption", label: "Picture with Caption" },
];

/** A layout's placeholders as boxes on a 64 × 36 slide. */
const LAYOUT_BOXES: Record<string, [number, number, number, number, string?][]> = {
  title: [[8, 10, 48, 9, "t"], [14, 21, 36, 5]],
  titleAndContent: [[6, 4, 52, 7, "t"], [6, 13, 52, 19, "c"]],
  sectionHeader: [[6, 12, 52, 9, "t"], [6, 23, 52, 4]],
  twoContent: [[6, 4, 52, 7, "t"], [6, 13, 25, 19, "c"], [33, 13, 25, 19, "c"]],
  comparison: [[6, 4, 52, 6, "t"], [6, 11, 25, 3], [33, 11, 25, 3], [6, 15, 25, 17, "c"], [33, 15, 25, 17, "c"]],
  titleOnly: [[6, 4, 52, 7, "t"]],
  blank: [],
  contentWithCaption: [[6, 4, 20, 7, "t"], [29, 4, 29, 28, "c"], [6, 13, 20, 19]],
  pictureWithCaption: [[6, 4, 20, 7, "t"], [29, 4, 29, 28, "p"], [6, 13, 20, 19]],
};
export function layoutFace(kind: string) {
  return (
    <svg className="kpx-layout-tile" viewBox="0 0 64 36" aria-hidden>
      <rect className="kpx-layout-slide" x="0.5" y="0.5" width="63" height="35" rx="1.5" />
      {(LAYOUT_BOXES[kind] ?? []).map(([x, y, w, h, k], i) => (
        <rect key={i} className={`kpx-layout-box${k === "t" ? " is-title" : k ? " is-content" : ""}`} x={x} y={y} width={w} height={h} rx="0.8" />
      ))}
    </svg>
  );
}

/** A layout's own picture from the host (`layout.thumb`), the drawn outline until it comes. */
function LayoutThumb({ editor, master, layout, kind }: { editor: EditorController; master: number; layout: number; kind: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    editor.client
      .call("layout.thumb", { doc: editor.state.doc, master, layout, maxW: 192, maxH: 120 })
      .then(async ({ result, binary }) => {
        if (!binary || !result.w) return;
        const { url } = await rgbaImage(binary, result.w, result.h);
        made = url;
        if (live) setUrl(url);
        else URL.revokeObjectURL(url);
      })
      .catch(() => {});
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [editor, master, layout]);
  return url ? <img className="kpx-layout-img" src={url} alt="" draggable={false} /> : layoutFace(kind);
}

/** The deck's layouts by master (`masters.list`), else the built-in kinds. */
async function layoutTiles(editor: EditorController, cmd: "slide.new" | "slide.layout"): Promise<GalleryTile[]> {
  const masters = await editor.client.run("masters.list", { doc: editor.state.doc }).catch(() => null);
  if (!masters?.length) return LAYOUTS.map((l): GalleryTile => ({ key: l.kind, label: l.label, cmd, params: { layout: l.kind }, preview: false, face: layoutFace(l.kind), section: "Office Theme" }));
  return masters.flatMap((m) =>
    m.layouts.map((l): GalleryTile => ({ key: `${m.id}.${l.id}`, label: l.name, cmd, params: { layout: l.name }, preview: false, face: <LayoutThumb editor={editor} master={m.index} layout={l.index} kind={l.kind} />, section: m.name || m.theme })),
  );
}

/** DeckCraft's transitions (transition.list), in PowerPoint's gallery order. */
const TRANSITIONS: { kind: string; label: string; icon: IconName; section: string }[] = [
  { kind: "none", label: "None", icon: "slide", section: "Subtle" },
  { kind: "morph", label: "Morph", icon: "transMorph", section: "Subtle" },
  { kind: "fade", label: "Fade", icon: "transFade", section: "Subtle" },
  { kind: "push", label: "Push", icon: "transPush", section: "Subtle" },
  { kind: "wipe", label: "Wipe", icon: "transWipe", section: "Subtle" },
  { kind: "split", label: "Split", icon: "transSplit", section: "Subtle" },
  { kind: "reveal", label: "Reveal", icon: "transReveal", section: "Subtle" },
  { kind: "cut", label: "Cut", icon: "transCut", section: "Subtle" },
  { kind: "randomBar", label: "Random Bars", icon: "transCut", section: "Subtle" },
  { kind: "shape", label: "Shape", icon: "transShape", section: "Subtle" },
  { kind: "uncover", label: "Uncover", icon: "transCover", section: "Subtle" },
  { kind: "cover", label: "Cover", icon: "transCover", section: "Subtle" },
  { kind: "flash", label: "Flash", icon: "transFade", section: "Subtle" },
  { kind: "dissolve", label: "Dissolve", icon: "transFade", section: "Exciting" },
  { kind: "checker", label: "Checkerboard", icon: "slideSorter", section: "Exciting" },
  { kind: "blinds", label: "Blinds", icon: "transCut", section: "Exciting" },
  { kind: "clock", label: "Clock", icon: "rehearse", section: "Exciting" },
  { kind: "zoom", label: "Zoom", icon: "zoom", section: "Exciting" },
  { kind: "wheel", label: "Wheel", icon: "transShape", section: "Exciting" },
];

/** DeckCraft's animation effects (animation.list) by class. */
const ANIMATIONS: { effect: string; label: string; cls: "entrance" | "emphasis" | "exit" | "path" }[] = [
  { effect: "appear", label: "Appear", cls: "entrance" }, { effect: "fade", label: "Fade", cls: "entrance" }, { effect: "fly", label: "Fly In", cls: "entrance" },
  { effect: "float", label: "Float In", cls: "entrance" }, { effect: "split", label: "Split", cls: "entrance" }, { effect: "wipe", label: "Wipe", cls: "entrance" },
  { effect: "shape", label: "Shape", cls: "entrance" }, { effect: "wheel", label: "Wheel", cls: "entrance" }, { effect: "randomBars", label: "Random Bars", cls: "entrance" },
  { effect: "zoom", label: "Zoom", cls: "entrance" }, { effect: "bounce", label: "Bounce", cls: "entrance" },
  { effect: "pulse", label: "Pulse", cls: "emphasis" }, { effect: "colorPulse", label: "Color Pulse", cls: "emphasis" }, { effect: "teeter", label: "Teeter", cls: "emphasis" },
  { effect: "spin", label: "Spin", cls: "emphasis" }, { effect: "growShrink", label: "Grow/Shrink", cls: "emphasis" },
  { effect: "fadeOut", label: "Fade", cls: "exit" }, { effect: "flyOut", label: "Fly Out", cls: "exit" }, { effect: "disappear", label: "Disappear", cls: "exit" },
  { effect: "zoomOut", label: "Zoom", cls: "exit" },
  { effect: "lines", label: "Lines", cls: "path" }, { effect: "arcs", label: "Arcs", cls: "path" }, { effect: "turns", label: "Turns", cls: "path" },
  { effect: "loops", label: "Loops", cls: "path" },
];
const CLASS_LABEL = { entrance: "Entrance", emphasis: "Emphasis", exit: "Exit", path: "Motion Paths" } as const;

/** DrawingML presets for the kit's shape tiles. */
const PRESET: Record<string, string> = {
  line: "line", arrow: "straightConnector1", straightConnector: "straightConnector1", elbowConnector: "bentConnector3", curvedConnector: "curvedConnector3",
  rectangle: "rect", roundedRectangle: "roundRect", ellipse: "ellipse", triangle: "triangle", diamond: "diamond", star: "star5", heart: "heart",
};
/** Where a shape from the gallery goes: the slide's middle (PowerPoint draws it; a click places this size). */
export function shapeRect(editor: EditorController): [number, number, number, number] {
  const p = editor.state.pages[0] ?? { w: 960, h: 540 };
  const w = Math.round(p.w * 0.25);
  const h = Math.round(p.h * 0.25);
  return [Math.round((p.w - w) / 2), Math.round((p.h - h) / 2), w, h];
}

const iconFace = (icon: IconName, label?: string) => (
  <span className="kpx-gallery-face">
    <Icon name={icon} size={20} />
    {label ? <span className="kpx-gallery-caption">{label}</span> : null}
  </span>
);

const names = (v: unknown, key: string): string[] | null => {
  const list = Array.isArray(v) ? v : v && typeof v === "object" ? (v as Record<string, unknown>)[key] : null;
  if (!Array.isArray(list)) return null;
  const out = list.map((x) => (typeof x === "string" ? x : x && typeof x === "object" ? String((x as { name?: unknown }).name ?? "") : "")).filter(Boolean);
  return out.length ? out : null;
};

registerGallery("pptx.layouts", {
  columns: 3,
  tile: [96, 70],
  caption: true,
  current: (s) => (s.format.extra?.layout as string | undefined) ?? null,
  key: (s) => s.pages.length,
  load: (editor) => layoutTiles(editor, "slide.layout"),
});
registerGallery("pptx.newSlide", {
  columns: 3,
  tile: [96, 70],
  caption: true,
  load: (editor) => layoutTiles(editor, "slide.new"),
});
registerGallery("pptx.themes", {
  columns: 4,
  tile: [84, 54],
  caption: true,
  current: (s) => s.commands["design.theme"]?.value as string | undefined,
  load: async (editor) => {
    const list = names(await ask<unknown>(editor, "design.themes", {}, null), "themes") ?? ["Office Theme", "Facet", "Integral", "Ion", "Retrospect", "Slice", "Wisp", "Organic"];
    return list.map((name, i): GalleryTile => ({
      key: name,
      label: name,
      cmd: "design.theme",
      params: { name },
      preview: false,
      face: (
        <span className={`kpx-theme-tile is-v${i % 6}`}>
          <span className="kpx-theme-aa">Aa</span>
          <span className="kpx-theme-bars">
            <span /><span /><span /><span />
          </span>
        </span>
      ),
    }));
  },
});
registerGallery("pptx.variants", {
  columns: 4,
  tile: [62, 40],
  current: (s) => {
    const v = s.commands["design.variant"]?.value;
    return v == null ? null : String(v);
  },
  load: () => [0, 1, 2, 3].map((index): GalleryTile => ({ key: String(index), label: `Variant ${index + 1}`, cmd: "design.variant", params: { index }, preview: false, face: <span className={`kpx-variant-tile is-v${index}`}><span /><span /><span /></span> })),
});
registerGallery("pptx.transitions", {
  columns: 7,
  tile: [58, 56],
  caption: true,
  current: (s) => (s.commands["transition.set"]?.value as string | undefined) ?? null,
  load: () => TRANSITIONS.map((t): GalleryTile => ({ key: t.kind, label: t.label, cmd: "transition.set", params: { kind: t.kind }, preview: false, face: iconFace(t.icon), section: t.section })),
});
registerGallery("pptx.animations", {
  columns: 7,
  tile: [58, 56],
  caption: true,
  current: (s) => (s.commands["animation.set"]?.value as string | undefined) ?? null,
  load: () =>
    ANIMATIONS.map((a): GalleryTile => ({
      key: `${a.cls}.${a.effect}`,
      label: a.label,
      cmd: "animation.set",
      params: { effect: a.effect, class: a.cls },
      preview: false,
      face: <span className={`kpx-anim-tile is-${a.cls}`}><Icon name={a.cls === "path" ? "transPush" : "animation"} size={20} /></span>,
      section: CLASS_LABEL[a.cls],
    })),
});
registerGallery("pptx.addAnimation", {
  columns: 7,
  tile: [58, 56],
  caption: true,
  load: () =>
    ANIMATIONS.map((a): GalleryTile => ({
      key: `${a.cls}.${a.effect}`,
      label: a.label,
      cmd: "animation.add",
      params: { effect: a.effect, class: a.cls },
      preview: false,
      face: <span className={`kpx-anim-tile is-${a.cls}`}><Icon name={a.cls === "path" ? "transPush" : "addAnimation"} size={20} /></span>,
      section: CLASS_LABEL[a.cls],
    })),
});
registerGallery("pptx.shapes", {
  columns: 6,
  tile: [30, 30],
  load: (editor) => SHAPE_PATHS.map((s): GalleryTile => ({ key: s.kind, label: s.label, cmd: "shape.insert", params: { preset: PRESET[s.kind] ?? s.kind, rect: shapeRect(editor) }, preview: false, face: shapeFace(s.d), section: s.section })),
});
registerGallery("pptx.quickStyles", {
  columns: 7,
  tile: [34, 34],
  load: () =>
    Array.from({ length: 42 }, (_, index): GalleryTile => ({
      key: String(index),
      label: `Style ${index + 1}`,
      cmd: "shape.quickStyle",
      params: { index },
      preview: false,
      face: <span className={`kpx-qs-tile is-row${Math.floor(index / 7)} is-accent${index % 7}`}>Abc</span>,
      section: index < 7 ? "Theme Styles" : undefined,
    })),
});

// Picture Format › Picture Styles and Color › Recolor: PowerPoint's own lists (`picture.styles`,
// `picture.recolors`), drawn as small framed pictures (dialogs/format/format.css).
const PICTURE_STYLES: { id: string; label: string }[] = [
  { id: "simpleFrameWhite", label: "Simple Frame, White" }, { id: "beveledMatteWhite", label: "Beveled Matte, White" }, { id: "metalFrame", label: "Metal Frame" },
  { id: "dropShadowRectangle", label: "Drop Shadow Rectangle" }, { id: "roundedDiagonalCornerWhite", label: "Rounded Diagonal Corner, White" }, { id: "softEdgeRectangle", label: "Soft Edge Rectangle" },
];
const pictureStyleLook = (id: string): string => {
  const s = id.toLowerCase();
  return [/frame|matte|white/.test(s) ? "is-frame" : "", /shadow|perspective/.test(s) ? "is-shadow" : "", /round|corner/.test(s) ? "is-round" : "", /oval|circle/.test(s) ? "is-oval" : "", /soft/.test(s) ? "is-soft" : "", /rotated|tilt/.test(s) ? "is-tilt" : ""].filter(Boolean).join(" ");
};
const idLabels = (v: unknown): { id: string; label: string }[] | null => {
  if (!Array.isArray(v)) return null;
  const out = v.map((x) => (x && typeof x === "object" ? { id: String((x as { id?: unknown }).id ?? ""), label: String((x as { label?: unknown }).label ?? (x as { id?: unknown }).id ?? "") } : null)).filter((x): x is { id: string; label: string } => !!x?.id);
  return out.length ? out : null;
};
registerGallery("pptx.pictureStyles", {
  columns: 7,
  tile: [52, 44],
  load: async (editor) => {
    const list = idLabels(await ask<unknown>(editor, "picture.styles", {}, null)) ?? PICTURE_STYLES;
    return [
      ...list.map((p): GalleryTile => ({ key: p.id, label: p.label, cmd: "picture.style", params: { style: p.id }, face: <span className={`kpx-picstyle-tile ${pictureStyleLook(p.id)}`}><span /></span> })),
      { key: "none", label: "No Style", cmd: "picture.style", params: { style: "none" }, face: <span className="kpx-picstyle-tile"><span /></span> },
    ];
  },
});
/** A recolour's look on the sample picture: a CSS filter, or the theme colour it tints to. */
const recolorLook = (id: string): Record<string, string> => {
  if (id === "grayscale") return { "--kpx-recolor-filter": "grayscale(1)" };
  if (id === "sepia") return { "--kpx-recolor-filter": "sepia(1)" };
  if (id === "washout") return { "--kpx-recolor-filter": "contrast(0.35) brightness(1.5)" };
  const bw = /^bw(\d+)$/.exec(id);
  if (bw) return { "--kpx-recolor-filter": `grayscale(1) contrast(12) brightness(${(1.6 - Number(bw[1]) / 100).toFixed(2)})` };
  const accent = /^(accent(\d)|tx2)(Dark|Light)$/.exec(id);
  if (accent) {
    // The Office theme's colours: a sample of document colour, not UI chrome.
    const theme = ["#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47"];
    const tint = accent[1] === "tx2" ? "#44546A" : (theme[Number(accent[2]) - 1] ?? "#4472C4");
    return { "--kpx-recolor-tint": tint, "--kpx-recolor-filter": accent[3] === "Dark" ? "grayscale(1) brightness(0.7)" : "grayscale(1) brightness(1.35)" };
  }
  return {};
};
registerGallery("pptx.recolors", {
  columns: 7,
  tile: [44, 36],
  load: async (editor) => {
    const list = idLabels(await ask<unknown>(editor, "picture.recolors", {}, null)) ?? [
      { id: "none", label: "No Recolor" }, { id: "grayscale", label: "Grayscale" }, { id: "sepia", label: "Sepia" }, { id: "washout", label: "Washout" },
    ];
    return list.map((r): GalleryTile => ({
      key: r.id,
      label: r.label,
      cmd: "picture.recolor",
      params: { preset: r.id },
      face: (
        <span className="kpx-recolor-tile" {...({ style: recolorLook(r.id) } as object)}>
          <span />
          <b />
        </span>
      ),
      section: r.id === "none" || r.id === "grayscale" || r.id === "sepia" || r.id === "washout" || r.id.startsWith("bw") ? "Color Mode" : r.id.endsWith("Dark") ? "Dark Variations" : "Light Variations",
    }));
  },
});
