import { describe, expect, it } from "vitest";
import { effectsView, fillParams, fillView, firstRun, frameField, gradientParam, hexParam, lineView, parseThreeD, pictureAdjust, refParam, resolveColor, selectionEffects, selectionFill, selectionLine, selectionTextBox, textBoxView } from "./model";

const THEME = ["#000000", "#FFFFFF", "#1E2B3C", "#EDEBE7", "#2E6FD8", "#F26B1D", "#2EA36F", "#8A5CD8", "#D83F6B", "#E3B21C", "#2E6FD8", "#7A5BA6"];
const rgb = (r: number, g: number, b: number, mods?: { op: string; val: number }[]) => ({ base: { kind: "rgb", rgb: { r, g, b, a: 255 } }, ...(mods ? { mods } : {}) });
const scheme = (slot: string, mods?: { op: string; val: number }[]) => ({ base: { kind: "scheme", slot }, ...(mods ? { mods } : {}) });

describe("colours", () => {
  it("resolves rgb, theme slots and transforms", () => {
    expect(resolveColor(rgb(51, 102, 153, [{ op: "alpha", val: 60000 }]), THEME)).toEqual({ hex: "#336699", alpha: 0.6 });
    expect(resolveColor(scheme("accent1"), THEME).hex).toBe("#2E6FD8");
    expect(resolveColor(scheme("bg1"), THEME).hex).toBe("#FFFFFF");
    expect(resolveColor(scheme("accent1", [{ op: "lumMod", val: 50000 }]), THEME).hex).toBe("#15376E");
    expect(resolveColor(rgb(0, 0, 0, [{ op: "tint", val: 0 }]), THEME).hex).toBe("#FFFFFF");
  });
  it("keeps theme links in parameters and sets alpha", () => {
    expect(refParam(scheme("accent1"))).toBe("accent1");
    expect(refParam(scheme("accent1", [{ op: "lumMod", val: 50000 }]))).toEqual({ scheme: "accent1", lumMod: 50000 });
    expect(refParam(rgb(0, 255, 0, [{ op: "alpha", val: 50000 }]), 25)).toEqual({ rgb: "00FF00", alpha: 75000 });
    expect(refParam(rgb(0, 255, 0, [{ op: "alpha", val: 50000 }]), 0)).toBe("#00FF00");
    expect(hexParam("#336699", 40)).toEqual({ rgb: "336699", alpha: 60000 });
    expect(hexParam("336699")).toBe("#336699");
  });
});

describe("fills", () => {
  const gradient = { kind: "gradient", rotateWithShape: true, shape: { angle: 90, kind: "linear", scaled: false }, stops: [{ color: scheme("accent1"), pos: 0 }, { color: scheme("accent1", [{ op: "lumMod", val: 50000 }]), pos: 1 }] };
  it("reads solid, gradient, pattern, picture and inherited fills", () => {
    expect(fillView({ kind: "solid", color: rgb(51, 102, 153, [{ op: "alpha", val: 60000 }]) }, THEME).model).toEqual({ type: "solid", color: "336699", transparency: 40 });
    const g = fillView(gradient, THEME).model;
    expect(g).toMatchObject({ type: "gradient", kind: "linear", angle: 90, stops: [{ pos: 0, color: "2E6FD8" }, { pos: 100, color: "15376E" }] });
    expect(fillView({ kind: "pattern", preset: "pct25", fg: scheme("accent1"), bg: scheme("bg1") }, THEME).pattern).toMatchObject({ preset: "pct25", fg: "#2E6FD8", bg: "#FFFFFF" });
    expect(fillView({ kind: "picture", alpha: 0.7, mode: { kind: "stretch", fill_rect: [0.1, 0, 0, 0] } }, THEME).picture).toMatchObject({ transparency: 30, tile: false, stretch: [10, 0, 0, 0] });
    expect(fillView(null, THEME).kind).toBe("auto");
    expect(fillView({ kind: "none" }, THEME).kind).toBe("none");
    expect(fillView({ kind: "gradient", shape: { kind: "path", path: "circle", focus: [0.5, 0.5, 0.5, 0.5] }, stops: gradient.stops }, THEME).model).toMatchObject({ kind: "radial", focus: [50, 50, 50, 50] });
  });
  it("writes untouched stops back as theme references", () => {
    const view = fillView(gradient, THEME);
    const g = view.model as Extract<typeof view.model, { type: "gradient" }>;
    expect(gradientParam(g)).toEqual({ stops: [[0, "accent1"], [1, { scheme: "accent1", lumMod: 50000 }]], kind: "linear", rotateWithShape: true, angle: 90 });
    const edited = { ...g, stops: [{ ...g.stops[0]!, color: "FF0000", transparency: 20 }, g.stops[1]!] };
    expect(gradientParam(edited).stops).toEqual([[0, { rgb: "FF0000", alpha: 80000 }], [1, { scheme: "accent1", lumMod: 50000 }]]);
  });
  it("changes only the transparency of a solid fill when its colour stays", () => {
    const view = fillView({ kind: "solid", color: scheme("accent2") }, THEME);
    expect(fillParams({ type: "solid", color: "F26B1D", transparency: 30 }, view)).toEqual({ transparency: 0.3 });
    expect(fillParams({ type: "solid", color: "00ff00", transparency: 0 }, view)).toEqual({ color: "#00FF00" });
    expect(fillParams(null, view)).toEqual({ none: true });
  });
});

describe("lines, effects, text and pictures", () => {
  it("reads a line", () => {
    const l = lineView({ compound: "double", dash: { kind: "preset", name: "dash" }, fill: { kind: "solid", color: rgb(255, 0, 0, [{ op: "alpha", val: 50000 }]) }, head: { kind: "triangle", len: "med", w: "lg" }, tail: null, width: 2, cap: null, join: null }, THEME);
    expect(l).toMatchObject({ kind: "solid", color: "#FF0000", transparency: 50, width: 2, dash: "dash", compound: "double", cap: "flat", head: { kind: "triangle", w: "lg" }, tail: null });
    expect(lineView({ fill: null, width: null }, THEME, "#00FF00")).toMatchObject({ kind: "auto", color: "#00FF00", width: 0.75 });
  });
  it("reads effects and 3-D", () => {
    const fx = effectsView(
      {
        glow: { color: rgb(0, 255, 0), radius: 8 },
        outerShadow: { align: "tl", blur: 4, color: rgb(0, 0, 0, [{ op: "alpha", val: 40000 }]), dir: 45, dist: 3, sx: 1, sy: 1 },
        reflection: { blur: 0.5, dist: 4, endPos: 0.55, startAlpha: 0.5 },
        softEdge: 3,
        raw3d: '<a:scene3d><a:camera prst="orthographicFront"><a:rot lat="0" lon="1200000" rev="0"/></a:camera><a:lightRig rig="threePt" dir="t"/></a:scene3d><a:sp3d><a:bevelT w="76200" h="76200" prst="circle"/></a:sp3d>',
      },
      THEME,
    );
    expect(fx.shadow).toMatchObject({ preset: "outer", transparency: 60, size: 100, blur: 4, angle: 45, distance: 3 });
    expect(fx.reflection).toMatchObject({ transparency: 50, size: 55 });
    expect(fx.glow).toMatchObject({ radius: 8, color: "#00FF00" });
    expect(fx.softEdge).toBe(3);
    expect(fx.threeD).toMatchObject({ present: true, rotX: 20, rotY: 0, top: { preset: "circle", w: 6, h: 6 }, bottom: null, lighting: "threePt" });
    expect(parseThreeD(null).present).toBe(false);
  });
  it("reads a text body and its first run", () => {
    const text = {
      body: { anchor: "middle", autofit: { kind: "shrink", font_scale: 1 }, colSpacing: 12, columns: 2, insetL: 7.2, insetT: 3.6, insetR: 7.2, insetB: 3.6, vert: "vertical", warp: "textArchUp", wrap: false },
      paragraphs: [{ runs: [{ props: { fill: { kind: "solid", color: rgb(74, 85, 104, [{ op: "alpha", val: 75000 }]) }, outline: { fill: { kind: "solid", color: rgb(255, 0, 0) }, width: 1.5 }, shadow: { blur: 3 } } }] }],
    };
    expect(textBoxView(text)).toEqual({ anchor: "middle", direction: "rotate90", autofit: "shrink", wrap: false, margins: { left: 7.2, top: 3.6, right: 7.2, bottom: 3.6 }, columns: 2, spacing: 12, warp: "textArchUp" });
    expect(firstRun(text, THEME)).toEqual({ color: "#4A5568", transparency: 25, outline: { color: "#FF0000", width: 1.5 }, shadow: true });
    expect(textBoxView(null)).toMatchObject({ anchor: "top", direction: "horizontal", autofit: "none", wrap: true, columns: 1 });
  });
  it("reads a picture's adjustments", () => {
    expect(pictureAdjust({ type: "picture", fill: { adjust: { brightness: 0.2, contrast: -0.1, saturation: 1.5, grayscale: false }, alpha: 0.7, crop: [0.1, 0.05, 0, 0] } })).toEqual({ brightness: 20, contrast: -10, saturation: 150, transparency: 30, grayscale: false, crop: { left: 10, top: 5, right: 0, bottom: 0 } });
    expect(pictureAdjust({ type: "shape" })).toBeNull();
  });
});

describe("the selection as the patch reports it", () => {
  const format = {
    id: 3, kind: "shape", name: "Rectangle 3", preset: "rect", x: 60, y: 60, w: 200, h: 120, rotation: 0, flipH: false, flipV: false,
    fill: "#2E6FD8", line: "#000000", lineWidth: 3, altText: "", locked: false, placeholder: null, count: 1,
    fillDetail: { kind: "gradient", rotateWithShape: true, shape: { angle: 45, kind: "linear", scaled: false }, stops: [{ color: scheme("accent1"), pos: 0 }, { color: scheme("accent2"), pos: 1 }] },
    lineTransparency: 0.25,
    lineStyle: { dash: { kind: "preset", name: "dash" }, cap: "round", join: null, compound: null, head: null, tail: { kind: "triangle", w: "med", len: "med" } },
    effects: { shadow: "outer" as const, shadowProps: { color: "#000000", blur: 4, dist: 3, dir: 45, sx: 1, sy: 1 }, glow: { color: "#FFC000", radius: 8 }, softEdges: 2.5, reflection: false, bevel: null, threeD: false },
    textBody: { anchor: "middle", vert: "vertical270", autofit: { kind: "shape" }, wrap: false, insetL: 10, insetT: 2, insetR: 10, insetB: 2, columns: 2, colSpacing: 6 },
  };
  const own = { fill: { kind: "gradient" }, line: null, effects: null, text: { body: { anchor: null } } };

  it("reads the fill from the patch, and mixed across shapes", () => {
    const g = selectionFill(format, own, THEME);
    expect(g.kind).toBe("gradient");
    expect(g.model).toMatchObject({ type: "gradient", kind: "linear", angle: 45, stops: [{ pos: 0, color: "2E6FD8" }, { pos: 100, color: "F26B1D" }] });
    expect(selectionFill({ ...format, fill: null, fillDetail: undefined, mixed: ["fill", "fillDetail"] }, own, THEME).kind).toBe("mixed");
    // No fill of its own: Automatic (the style's), as the model says.
    expect(selectionFill(format, { fill: null }, THEME).kind).toBe("auto");
  });

  it("reads the resolved line width and style", () => {
    const l = selectionLine(format, own, THEME);
    expect(l).toMatchObject({ kind: "auto", color: "#000000", width: 3, dash: "dash", cap: "round", transparency: 25, head: null, tail: { kind: "triangle" } });
    expect([...l.mixed]).toEqual([]);
    const m = selectionLine({ ...format, line: null, lineWidth: null, lineStyle: undefined, mixed: ["line", "lineWidth", "lineStyle"] }, own, THEME);
    expect([...m.mixed].sort()).toEqual(["kind", "style", "width"]);
  });

  it("reads resolved effects, the model's where it has them", () => {
    const fx = selectionEffects(format, own, THEME);
    expect(fx.mixed).toBe(false);
    expect(fx.shadow).toMatchObject({ preset: "outer", color: "#000000", size: 100, blur: 4, angle: 45, distance: 3 });
    expect(fx.glow).toMatchObject({ radius: 8, color: "#FFC000" });
    expect(fx.softEdge).toBe(2.5);
    expect(fx.reflection).toBeNull();
    // The model's own shadow keeps its transparency.
    const withOwn = selectionEffects(format, { effects: { outerShadow: { color: rgb(0, 0, 0, [{ op: "alpha", val: 40000 }]), blur: 4, dist: 3, dir: 45, sx: 1 } } }, THEME);
    expect(withOwn.shadow?.transparency).toBe(60);
    expect(selectionEffects({ ...format, effects: { ...format.effects, shadow: "none" } }, { effects: { outerShadow: { blur: 1 } } }, THEME).shadow).toBeNull();
    expect(selectionEffects({ ...format, effects: undefined, mixed: ["effects"] }, own, THEME)).toMatchObject({ mixed: true, shadow: null, glow: null });
  });

  it("reads the resolved text box", () => {
    expect(selectionTextBox(format, own)).toMatchObject({ mixed: false, anchor: "middle", direction: "rotate270", autofit: "resize", wrap: false, margins: { left: 10, top: 2, right: 10, bottom: 2 }, columns: 2, spacing: 6 });
    expect(selectionTextBox(null, { text: { body: { anchor: "bottom" } } }).anchor).toBe("bottom");
    expect(selectionTextBox({ ...format, textBody: undefined, mixed: ["textBody"] }, own).mixed).toBe(true);
    expect(frameField({ ...format, mixed: ["w"] }, "w", 200)).toBeNull();
    expect(frameField(format, "h", 120)).toBe(120);
  });
});
