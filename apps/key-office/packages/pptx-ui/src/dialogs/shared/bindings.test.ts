import { describe, expect, it } from "vitest";
import { pptxRegistry } from "../../state/controller";
import { chartOfShape, PPTX_CHART_TYPES } from "./chart";
import { dateFieldText, dateRows, dateTimeParams } from "./date-time";
import { findParams, matchStatus, parseMatches } from "./find-replace";
import { seedOfClick, slidePlaces } from "./link";
import "./paste-special";
import { diagramKind, PPTX_LAYOUTS } from "./smart-art";
import "./symbol";

const FRI = new Date(2026, 9, 9, 20, 5, 7);

describe("Date and Time", () => {
  it("reads every field type as DeckCraft does (deckcraft_text::datetime tests)", () => {
    const f = (k: string) => dateFieldText(k, "en-US", FRI);
    expect(["datetime1", "datetime2", "datetime3", "datetime4", "datetime5", "datetime6", "datetime7", "datetime8", "datetime9", "datetime10", "datetime11", "datetime12", "datetime13"].map(f)).toEqual([
      "10/9/2026",
      "Friday, October 9, 2026",
      "9 October 2026",
      "October 9, 2026",
      "9-Oct-26",
      "October 26",
      "Oct-26",
      "10/9/2026 8:05 PM",
      "10/9/2026 8:05:07 PM",
      "20:05",
      "20:05:07",
      "8:05 PM",
      "8:05:07 PM",
    ]);
    expect(dateFieldText("datetime12", null, new Date(2024, 1, 29, 0, 0, 0))).toBe("12:00 AM");
    expect(dateFieldText("datetime2", null, new Date(2000, 0, 1))).toBe("Saturday, January 1, 2000");
  });
  it("orders numeric dates by language and keeps names English only", () => {
    expect(dateFieldText("datetime1", "en-GB", FRI)).toBe("09/10/2026");
    expect(dateFieldText("datetime1", "ja-JP", FRI)).toBe("2026/10/9");
    expect(dateFieldText("datetime1", "sv-SE", FRI)).toBe("2026-10-09");
    expect(dateFieldText("datetime1", "fr-FR", FRI)).toBe("09/10/2026");
    expect(dateFieldText("datetime10", "fr-FR", FRI)).toBe("20:05");
    expect(dateFieldText("datetime2", "fr-FR", FRI)).toBeNull();
    expect(dateFieldText("datetime2", "en-GB", FRI)).toBe("Friday, 9 October 2026");
    expect(dateFieldText("datetime3", "en-GB", FRI)).toBe("9 October, 2026");
    expect(dateFieldText("datetime4", "en-GB", FRI)).toBe("9 October 2026");
    expect(dateFieldText("datetime14", "en-US", FRI)).toBeNull();
  });
  it("lists only what a language can show, and falls back to datetime1", () => {
    expect(dateRows("ja-JP", FRI).map((r) => r.value)).toEqual(["datetime1", "datetime10", "datetime11"]);
    expect(dateRows("en-US", FRI)).toHaveLength(13);
    expect(dateTimeParams({ format: "datetime2", language: "sv-SE", update: true })).toEqual({ format: "datetime1", update: true, language: "sv-SE" });
    expect(dateTimeParams({ format: "datetime11", language: "sv-SE", update: false })).toEqual({ format: "datetime11", update: false, language: "sv-SE" });
  });
});

describe("Find", () => {
  it("reads text.find matches and says where the match is", () => {
    const list = parseMatches([{ slide: 2, shape: 7, para: 1, start: 3, end: 6 }, { slide: 0, shape: null, para: 0, start: 0, end: 2 }, { slide: 1, shape: 9, cell: [1, 2], para: 0, start: 4, end: 5 }, { bogus: true }]);
    expect(list).toEqual([
      { slide: 2, shape: 7, para: 1, start: 3, end: 6 },
      { slide: 0, shape: null, para: 0, start: 0, end: 2 },
      { slide: 1, shape: 9, cell: [1, 2], para: 0, start: 4, end: 5 },
    ]);
    expect(matchStatus(0, 3, list[0])).toBe("Match 1 of 3 on slide 3.");
    expect(matchStatus(1, 3, list[1])).toBe("Match 2 of 3 on slide 1 (notes).");
    expect(findParams({ text: "a", with: "b", options: { matchCase: true } })).toEqual({ text: "a", matchCase: true, wholeWords: false });
  });
});

describe("Link", () => {
  const slides = [{ id: 256, title: "Intro" }, { id: 300, title: " " }];
  it("lists the deck's slides", () => {
    expect(slidePlaces(slides)).toEqual([
      { value: "0", label: "1. Intro" },
      { value: "1", label: "2. Slide 2" },
    ]);
  });
  it("seeds from a shape's click action", () => {
    expect(seedOfClick({ action: { kind: "url", url: "https://x.org" }, tooltip: "tip" }, slides)).toEqual({ kind: "web", url: "https://x.org", tooltip: "tip" });
    expect(seedOfClick({ action: { kind: "url", url: "mailto:a@b.org?subject=Hi" } }, slides)).toEqual({ kind: "email", email: "a@b.org", subject: "Hi", tooltip: "" });
    expect(seedOfClick({ action: { kind: "slide", slide: 300 } }, slides)).toEqual({ kind: "place", place: "1", tooltip: "" });
    expect(seedOfClick({ action: { kind: "slide", slide: 999 } }, slides)).toBeNull();
    expect(seedOfClick({ action: { kind: "nextSlide" } }, slides)).toBeNull();
    expect(seedOfClick(null, slides)).toBeNull();
  });
});

describe("Chart and diagram", () => {
  it("reads the chart from shape.inspect", () => {
    const v = { shape: { kind: { type: "chart", kind: "stackedBar", categories: ["Q1", 2], series: [{ name: "S", values: [1, null, "x"] }] } } };
    expect(chartOfShape(v, 5)).toEqual({ id: 5, type: "stackedBar", categories: ["Q1", "2"], series: [{ name: "S", values: [1, null, null] }] });
    expect(chartOfShape({ shape: { kind: { type: "shape" } } }, 5)).toBeNull();
  });
  it("offers only kinds DeckCraft knows", () => {
    expect(new Set(PPTX_CHART_TYPES.map(([t]) => t)).size).toBe(PPTX_CHART_TYPES.length);
    expect(PPTX_LAYOUTS).toHaveLength(45);
    expect(diagramKind("basicList")).toBe("blockList");
    expect(diagramKind("venn")).toBe("venn");
    expect(diagramKind("nope")).toBeNull();
  });
});

describe("input dialogs", () => {
  const map = (id: string, params?: unknown) => pptxRegistry.inputDialogList().map((f) => f(id, params)).find(Boolean) ?? null;
  it("open the dialog a command without its input needs", () => {
    expect(map("text.find", {})).toBe("find");
    expect(map("text.find", { text: "a" })).toBeNull();
    expect(map("text.replace")).toBe("replace");
    expect(map("text.replace", { text: "a", with: "b" })).toBeNull();
    expect(map("insert.symbol", {})).toBe("symbol");
    expect(map("insert.symbol", { text: "§" })).toBeNull();
    expect(map("insert.hyperlink", {})).toBe("link");
    expect(map("insert.hyperlink", { slide: 0 })).toBeNull();
    expect(map("insert.hyperlink", { url: "https://x" })).toBeNull();
    expect(map("insert.dateTime", {})).toBe("dateTime");
    expect(map("insert.dateTime", { format: "datetime1" })).toBeNull();
    expect(map("edit.pasteSpecial", {})).toBe("pasteSpecial");
    expect(map("edit.pasteSpecial", { as: "text" })).toBeNull();
    expect(map("insert.chart", {})).toBe("insertChart");
    expect(map("insert.chart", { type: "pie" })).toBeNull();
    expect(map("chart.type", {})).toBe("changeChartType");
    expect(map("chart.data", {})).toBe("chartData");
    expect(map("chart.data", { series: [] })).toBeNull();
    expect(map("insert.smartArt", {})).toBe("insertSmartArt");
    expect(map("insert.smartArt", { kind: "cycle" })).toBeNull();
    expect(map("smartArt.layout", { layout: "venn" })).toBe("smartArtLayout");
    expect(map("smartArt.layout", { kind: "venn" })).toBeNull();
  });
  it("register the dialogs on the presentation registry", () => {
    for (const id of ["find", "replace", "symbol", "link", "dateTime", "pasteSpecial", "insertChart", "changeChartType", "chartData", "insertSmartArt", "smartArtLayout"]) expect(pptxRegistry.dialogFor(id), id).toBeDefined();
  });
});
