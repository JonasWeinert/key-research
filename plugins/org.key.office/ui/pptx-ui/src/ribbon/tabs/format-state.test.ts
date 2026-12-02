import { describe, expect, it } from "vitest";
import type { EditorSnapshot } from "@key/office-kit/state/editor";
import type { ShapeFormat } from "../../engine/protocol";
import {
  anchorIs, capsOf, characterSpacingIs, columnsAre, dashOf, deckUnderline, directionIs, directionOf, effectsOn, fillColor, frameSize, highlightColor, highlightId, lineColor, lineSpacingIs,
  lineWidthIs, noEffects, pressed, spacingLines, stateUnderline, textColor,
} from "./format-state";

const SHAPE: ShapeFormat = {
  id: 3, kind: "shape", name: "Rectangle 3", preset: "rect", x: 60, y: 60, w: 200, h: 120, rotation: 0, flipH: false, flipV: false,
  fill: "#2E6FD8", line: "#000000", lineWidth: 3, altText: "", locked: false, placeholder: null, count: 1,
  lineStyle: { dash: { kind: "preset", name: "dash" }, cap: null, join: null, compound: null, head: null, tail: null },
  effects: { shadow: "outer", shadowProps: { color: "#000000", blur: 4, dist: 3, dir: 45, sx: 1, sy: 1 }, glow: null, softEdges: 0, reflection: false, bevel: null, threeD: false },
  textBody: { anchor: "middle", vert: "horizontal", columns: 1, insetL: 7.2 },
};
/** A snapshot with this formatting (what `sharedPatch` makes of a patch). */
function snap(format: Record<string, unknown>, shape: ShapeFormat | null = SHAPE, commands: EditorSnapshot["commands"] = {}): EditorSnapshot {
  return { format: { font: null, size: null, bold: null, italic: null, underline: null, ...format, extra: { ...((format.extra as object) ?? {}), shape } }, commands } as unknown as EditorSnapshot;
}
const ed = {} as never;

describe("run toggles", () => {
  it("presses from the formatting, not where it is mixed", () => {
    expect(pressed("format.bold", "bold")(snap({ bold: true }), ed)).toBe(true);
    // The host's command state says checked, but the range is part bold: not pressed.
    expect(pressed("format.bold", "bold")(snap({ bold: null }, SHAPE, { "format.bold": { enabled: true, checked: true } }), ed)).toBe(false);
    expect(pressed("format.textShadow", "textShadow" as never)(snap({}, SHAPE, { "format.textShadow": { enabled: true, checked: true } }), ed)).toBe(true);
  });
});

describe("underline styles", () => {
  it("maps the reported (DOCX) names to DeckCraft's and back", () => {
    expect(deckUnderline("single")).toBe("sng");
    expect(deckUnderline("double")).toBe("dbl");
    expect(deckUnderline("thick")).toBe("heavy");
    expect(deckUnderline("wave")).toBe("wavy");
    expect(deckUnderline("doubleWave")).toBe("wavyDbl");
    expect(deckUnderline("none")).toBe("none");
    expect(deckUnderline(null)).toBeNull();
    expect(deckUnderline("sng")).toBe("sng");
    expect(stateUnderline("heavy")).toBe("thick");
    expect(stateUnderline("dash")).toBe("dash");
  });
});

describe("paragraph and character values", () => {
  it("reads line spacing in lines", () => {
    expect(spacingLines({ kind: "pct", v: 1.5 })).toBe(1.5);
    expect(spacingLines({ lines: 2 })).toBe(2);
    expect(spacingLines({ kind: "pts", v: 18 })).toBeNull();
    expect(spacingLines(null)).toBeNull();
    expect(lineSpacingIs(1.5)(snap({ lineSpacing: { kind: "pct", v: 1.5 } }), ed)).toBe(true);
    expect(lineSpacingIs(1)(snap({ lineSpacing: { kind: "pct", v: 1.5 } }), ed)).toBe(false);
  });

  it("checks character spacing and caps only where the selection agrees", () => {
    expect(characterSpacingIs(3)(snap({ extra: { characterSpacing: 3 } }), ed)).toBe(true);
    expect(characterSpacingIs(0)(snap({ extra: {} }), ed)).toBe(false);
    expect(capsOf(snap({ extra: { caps: "small" } }).format)).toBe("small");
    // Reported and null: no caps; not reported: mixed.
    expect(capsOf(snap({ extra: { caps: null } }).format)).toBe("none");
    expect(capsOf(snap({ extra: {} }).format)).toBeNull();
  });
});

describe("the text box", () => {
  it("reads anchor, direction and columns from the resolved body", () => {
    expect(anchorIs("middle")(snap({}), ed)).toBe(true);
    expect(anchorIs("top")(snap({}), ed)).toBe(false);
    expect(directionIs("horizontal")(snap({}), ed)).toBe(true);
    expect(columnsAre(1)(snap({}), ed)).toBe(true);
    expect(directionOf("vertical270")).toBe("rotate270");
    expect(directionOf("eaVertical")).toBe("rotate90");
    expect(directionOf("stackedRtl")).toBe("stacked");
    const mixed = { ...SHAPE, count: 2, mixed: ["textBody"], textBody: undefined };
    expect(anchorIs("middle")(snap({}, mixed), ed)).toBe(false);
    expect(directionIs("horizontal")(snap({}, mixed), ed)).toBe(false);
  });
});

describe("the outline and effects", () => {
  it("checks the weight and dash", () => {
    expect(dashOf(SHAPE)).toBe("dash");
    expect(dashOf({ ...SHAPE, lineStyle: { dash: null } })).toBe("solid");
    expect(dashOf({ ...SHAPE, mixed: ["lineStyle"], lineStyle: undefined })).toBeNull();
    expect(lineWidthIs(3)(snap({}), ed)).toBe(true);
    expect(lineWidthIs(3)(snap({}, { ...SHAPE, lineWidth: null, mixed: ["lineWidth"] }), ed)).toBe(false);
    expect(lineWidthIs(3)(snap({}, { ...SHAPE, line: "none" }), ed)).toBe(false);
  });

  it("knows which effects are on", () => {
    expect(effectsOn(SHAPE)).toEqual({ shadow: true, reflection: false, glow: false, softEdges: false });
    expect(noEffects(SHAPE)).toBe(false);
    expect(noEffects({ ...SHAPE, effects: { ...SHAPE.effects!, shadow: "none" } })).toBe(true);
    expect(effectsOn({ ...SHAPE, mixed: ["effects"], effects: undefined })).toBeNull();
  });
});

describe("colours the palettes mark", () => {
  it("marks the text, highlight, fill and outline colours", () => {
    expect(textColor(snap({ color: "#00b050" }), ed)).toBe("#00B050");
    expect(textColor(snap({ color: null }), ed)).toBeNull();
    expect(highlightColor(snap({ highlight: "#FFFF00" }), ed)).toBe("yellow");
    expect(highlightColor(snap({ highlight: "none" }), ed)).toBeNull();
    expect(highlightId("#123456")).toBe("#123456");
    expect(fillColor(snap({}), ed)).toBe("#2E6FD8");
    expect(fillColor(snap({}, { ...SHAPE, fill: "gradient" }), ed)).toBeNull();
    expect(fillColor(snap({}, { ...SHAPE, fill: null, mixed: ["fill"] }), ed)).toBeNull();
    expect(lineColor(snap({}), ed)).toBe("#000000");
  });

  it("blanks the frame size where the shapes differ", () => {
    expect(frameSize(snap({}).format, "w")).toBe(200);
    expect(frameSize(snap({}, { ...SHAPE, mixed: ["w"] }).format, "w")).toBeNull();
    expect(frameSize(snap({}, { ...SHAPE, mixed: ["w"] }).format, "h")).toBe(120);
    expect(frameSize(snap({}, null).format, "h")).toBeNull();
  });
});
