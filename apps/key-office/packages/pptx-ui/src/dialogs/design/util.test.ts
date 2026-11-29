import { describe, expect, it } from "vitest";
import {
  albumLabel, albumParams, animationEditOf, animationOptionLabel, animationSteps, clock, dateFormats, headerFooterParams, move, needsScaleChoice, nextShowName, nudge,
  oriented, parseSlideList, readAnimations, readHeaderFooter, readShowSetup, readTransition, rotate, secondsToMs, showSetupParams, sizePreset, slideSizeParams,
  targetAnimation, transitionEditOf, transitionOptionLabel, transitionSteps, trimParams, zoomParams,
} from "./util";

describe("slide size", () => {
  it("names presets either way round and turns sizes", () => {
    expect(sizePreset(960, 540)).toBe(0);
    expect(sizePreset(540, 720)).toBe(1);
    expect(sizePreset(1000, 500)).toBe(-1);
    expect(oriented(960, 540, true)).toEqual([540, 960]);
    expect(oriented(540, 960, false)).toEqual([960, 540]);
  });
  it("asks Maximize or Ensure Fit only when the shape changes", () => {
    expect(needsScaleChoice([960, 540], [1920, 1080])).toBe(false);
    expect(needsScaleChoice([960, 540], [720, 540])).toBe(true);
    expect(slideSizeParams([960, 540], [960, 540], "maximize")).toBeNull();
    expect(slideSizeParams([960, 540], [720, 540], "maximize")).toEqual({ w: 720, h: 540, scale: "maximize" });
    expect(slideSizeParams([960, 540], [1920, 1080], "maximize")).toEqual({ w: 1920, h: 1080, scale: "ensureFit" });
    expect(slideSizeParams([960, 540], [10, 9000], "ensureFit")).toEqual({ w: 72, h: 4032, scale: "ensureFit" });
  });
});

describe("header and footer", () => {
  const slide = { shapes: [{ placeholder: "dt" }, { placeholder: "ftr", text: "Acme" }, { placeholder: "title" }] };
  it("reads the current slide's placeholders", () => {
    expect(readHeaderFooter({}, slide)).toMatchObject({ date: true, slideNumber: false, footer: true, footerText: "Acme", fixed: false });
    expect(readHeaderFooter({ headerFooter: { date: true, dateText: "1 May", slideNumber: true } }, slide)).toMatchObject({ date: true, fixed: true, dateText: "1 May", slideNumber: true, footer: false });
  });
  it("sends the date only when it changed", () => {
    const start = readHeaderFooter({}, slide);
    expect(headerFooterParams(start, { ...start, slideNumber: true }, true)).toEqual({ date: true, slideNumber: true, footer: true, footerText: "Acme", hideOnTitle: false, all: true });
    expect(headerFooterParams(start, { ...start, dateFormat: "datetime4" }, false)).toMatchObject({ dateFormat: "datetime4", all: false });
    expect(headerFooterParams(start, { ...start, fixed: true, dateText: "Q3" }, true)).toMatchObject({ dateText: "Q3" });
    expect(headerFooterParams({ ...start, fixed: true, dateText: "Q3" }, { ...start, fixed: false }, true)).toMatchObject({ dateText: "" });
  });
  it("lists the thirteen date formats", () => {
    const f = dateFormats(new Date(2026, 9, 9, 14, 5, 7));
    expect(f).toHaveLength(13);
    expect(f[0]).toEqual(["datetime1", "10/9/2026"]);
    expect(f[1][1]).toBe("Friday, October 9, 2026");
    expect(f[4][1]).toBe("9-Oct-26");
    expect(f[7][1]).toBe("10/9/2026 2:05 PM");
    expect(f[9][1]).toBe("14:05");
  });
});

describe("times and trim", () => {
  it("round-trips milliseconds", () => {
    expect(secondsToMs(0.333)).toBe(333);
    expect(secondsToMs(-2)).toBe(0);
    expect(secondsToMs(null)).toBe(0);
    expect(clock(61500)).toBe("01:01.500");
  });
  it("turns the end time into a trim", () => {
    expect(trimParams(10000, 1500, 8000, 250, 0)).toEqual({ trimStart: 1500, trimEnd: 2000, fadeIn: 250, fadeOut: 0 });
    expect(trimParams(10000, 5000, 2000, 0, 0)).toEqual({ trimStart: 5000, trimEnd: 5000, fadeIn: 0, fadeOut: 0 });
  });
});

describe("transitions", () => {
  it("labels options as PowerPoint does", () => {
    expect(transitionOptionLabel("push", "l")).toBe("From Right");
    expect(transitionOptionLabel("push", "u")).toBe("From Bottom");
    expect(transitionOptionLabel("wipe", "lu")).toBe("From Bottom-Right");
    expect(transitionOptionLabel("fade", "throughBlack")).toBe("Through Black");
    expect(transitionOptionLabel("fade", "smooth")).toBe("Smoothly");
    expect(transitionOptionLabel("split", "horzOut")).toBe("Horizontal Out");
    expect(transitionOptionLabel("shape", "in")).toBe("In");
    expect(transitionOptionLabel("morph", "words")).toBe("Words");
  });
  it("sends only what changed", () => {
    const start = transitionEditOf(readTransition({ transition: { kind: "push", option: "l", durationMs: 1000, advanceOnClick: true, advanceAfterMs: null } }));
    expect(transitionSteps(start, start, false)).toEqual([]);
    expect(transitionSteps(start, { ...start, option: "r", duration: 2 }, true)).toEqual([["transition.options", { option: "r" }], ["transition.timing", { duration: 2000 }], ["transition.applyAll", {}]]);
    expect(transitionSteps(start, { ...start, kind: "fade", option: "smooth" }, false)).toEqual([["transition.set", { kind: "fade", option: "smooth", duration: 1000 }]]);
    expect(transitionSteps(start, { ...start, after: 3, onClick: false, sound: "chime" }, false)).toEqual([["transition.timing", { onClick: false, after: 3000 }], ["transition.sound", { builtin: "chime", loop: false }]]);
    expect(transitionSteps({ ...start, sound: "keep" }, { ...start, sound: "none" }, false)).toEqual([["transition.sound", { none: true }]]);
  });
  it("reads a slide without a transition", () => {
    expect(readTransition({})).toMatchObject({ kind: "none", duration: 1000, onClick: true, after: null });
  });
});

describe("animations", () => {
  const list = readAnimations([
    { shape: 3, class: "entrance", effect: "fly", option: "b", start: "onClick", durationMs: 500, delayMs: 0, repeat: 0, rewind: false, textBuild: "asOne", trigger: null },
    { shape: 5, class: "exit", effect: "fade", option: "", start: "afterPrevious", durationMs: 750, delayMs: 250, repeat: 2, rewind: true, textBuild: "byParagraph", trigger: 3 },
  ]);
  it("finds the animation of the selection", () => {
    expect(targetAnimation(list, [5])?.effect).toBe("fade");
    expect(targetAnimation(list, [9])).toBeNull();
    expect(targetAnimation(list, [5], 0)?.effect).toBe("fly");
  });
  it("labels options", () => {
    expect(animationOptionLabel("fly", "lt")).toBe("From Top-Left");
    expect(animationOptionLabel("flyOut", "b")).toBe("To Bottom");
    expect(animationOptionLabel("wheel", "1")).toBe("1 Spoke");
    expect(animationOptionLabel("wheel", "4")).toBe("4 Spokes");
    expect(animationOptionLabel("zoom", "in")).toBe("Zoom In");
    expect(animationOptionLabel("shape", "circleIn")).toBe("Circle In");
    expect(animationOptionLabel("spin", "counterClockwise")).toBe("Counterclockwise");
  });
  it("sends options and timing that changed", () => {
    const start = animationEditOf(list[1]);
    expect(animationSteps(start, start, 1)).toEqual([]);
    expect(animationSteps(start, { ...start, textBuild: "asOne", delay: 1, repeat: 0, trigger: null }, 1)).toEqual([
      ["animation.options", { textBuild: "asOne", index: 1 }],
      ["animation.timing", { delay: 1000, repeat: 0, trigger: null, index: 1 }],
    ]);
    expect(animationSteps(animationEditOf(list[0]), { ...animationEditOf(list[0]), option: "l" }, null)).toEqual([["animation.options", { option: "l" }]]);
  });
});

describe("slide show", () => {
  it("reads and writes the show settings", () => {
    const s = readShowSetup({ showType: "browsed", loopUntilEsc: true, range: [2, 4], customShow: null, useTimings: false }, 9);
    expect(s).toMatchObject({ type: "browsed", loop: true, slides: "range", from: 2, to: 4, useTimings: false });
    expect(showSetupParams(s, 9)).toMatchObject({ type: "browsed", from: 2, to: 4, custom: "" });
    expect(showSetupParams({ ...s, slides: "all" }, 9)).toMatchObject({ all: true });
    expect(showSetupParams({ ...s, slides: "custom", custom: "Short" }, 9)).toMatchObject({ custom: "Short" });
    expect(showSetupParams({ ...s, type: "kiosk", loop: false, from: 7, to: 3 }, 5)).toMatchObject({ loop: true, from: 5, to: 5 });
  });
  it("parses slide lists", () => {
    expect(parseSlideList("1, 3 5-7, 3, 99", 8)).toEqual([0, 2, 4, 5, 6]);
    expect(parseSlideList("4-2", 8)).toEqual([3, 2, 1]);
    expect(nextShowName(["Custom Show 1", "Custom Show 2"])).toBe("Custom Show 3");
  });
});

describe("photo album and zoom", () => {
  it("edits pictures", () => {
    expect(rotate({ data: "x" }, -90).rot).toBe(270);
    expect(nudge({ data: "x", brightness: 0.95 }, "brightness", 0.1).brightness).toBe(1);
    expect(albumLabel({ path: "/a/b/cat.jpg" })).toBe("cat.jpg");
    expect(albumLabel({ text: " Hi " })).toBe("Text: Hi");
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(move([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
    expect(albumParams({ items: [{ data: "x" }], layout: "2", frame: "rect", captions: false, grayscale: true, theme: "Ember", themeWas: "Ember", album: 12 })).toEqual({ pictures: [{ data: "x" }], layout: "2", frame: "rect", captions: false, grayscale: true, album: 12 });
  });
  it("builds zoom params", () => {
    expect(zoomParams("slide", [3, 1, 3], false)).toEqual({ kind: "slide", slides: [1, 3], returnToZoom: false });
    expect(zoomParams("section", [2, 0], true)).toEqual({ kind: "section", sections: [0, 2], returnToZoom: true });
  });
});
