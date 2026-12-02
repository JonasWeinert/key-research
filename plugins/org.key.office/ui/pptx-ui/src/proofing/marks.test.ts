import { describe, expect, it } from "vitest";
import type { ProofMark, Proofing } from "../engine/protocol";
import { changeAllOrder, editParams, issuesFromList, matchCase } from "../dialogs/format/spelling-source";
import { proofingItem } from "../ribbon/StatusBar";
import { contextMark, markAt, markAtCaret, proofRows, squiggles } from "./marks";
import { proofMenuItems } from "./menu";
import { mergeProofing } from "./state";

const mark = (o: Partial<ProofMark> = {}): ProofMark => ({
  id: "7:3::0:4:7", kind: "spelling", word: "teh", message: "", lang: "en-US", shape: 3, para: 0, start: 4, end: 7,
  lines: [[[100, 200], [130, 200]]], ...o,
});
const proofing = (marks: ProofMark[], o: Partial<Proofing> = {}): Proofing => ({ surface: 2, marks, pending: false, ...o });

describe("squiggles", () => {
  it("draws each slide mark's lines on the current slide, notes marks left out", () => {
    const d = squiggles(proofing([mark(), mark({ id: "g", kind: "grammar", lines: [[[10, 50], [40, 80]]] }), mark({ id: "n", notes: true })]), 2);
    expect(d).toEqual([
      { className: "kpx-proof kpx-proof-spelling", rect: { page: 2, x: 100, y: 200, w: 30, h: 2.6 }, line: [[100, 200], [130, 200]], thickness: 3.5 },
      { className: "kpx-proof kpx-proof-grammar", rect: { page: 2, x: 10, y: 50, w: 30, h: 2.6 }, line: [[10, 50], [40, 80]], thickness: 3.5 },
    ]);
    // The same thickness at every zoom: pixels, not slide points.
    expect(d.every((x) => x.thickness === 3.5)).toBe(true);
  });
  it("draws nothing for another slide or no proofing", () => {
    expect(squiggles(proofing([mark()]), 3)).toEqual([]);
    expect(squiggles(null, 2)).toEqual([]);
  });
});

describe("the mark under a click", () => {
  const m = mark();
  it("takes the word above its squiggle", () => {
    expect(markAt([m], { x: 115, y: 192 })).toBe(m);
    expect(markAt([m], { x: 101, y: 201 })).toBe(m);
  });
  it("misses beside it, well above it and under it", () => {
    expect(markAt([m], { x: 90, y: 195 })).toBeNull();
    expect(markAt([m], { x: 115, y: 150 })).toBeNull();
    expect(markAt([m], { x: 115, y: 212 })).toBeNull();
  });
  it("follows turned text", () => {
    // A squiggle going down at 90°: the text is on its right in screen terms (left of its direction).
    const t = mark({ lines: [[[300, 100], [300, 130]]] });
    expect(markAt([t], { x: 308, y: 115 })).toBe(t);
    expect(markAt([t], { x: 288, y: 115 })).toBeNull();
  });
  it("finds the caret's mark", () => {
    expect(markAtCaret([m], { page: 2, x: 112, y: 182, h: 18 })).toBe(m);
    expect(markAtCaret([m], { page: 2, x: 150, y: 182, h: 18 })).toBeNull();
  });
  it("prefers the notes pane's own mark, and the click over the caret", () => {
    const n = mark({ id: "7:n::0:0:3", notes: true });
    expect(contextMark({ hover: { kind: "proofing", mark: n }, at: null }, null)).toBe(n);
    expect(contextMark({ hover: null, at: { page: 2, x: 115, y: 192 } }, proofing([m]))).toBe(m);
    expect(contextMark({ hover: null, at: { page: 1, x: 115, y: 192 } }, proofing([m]))).toBeNull();
    expect(contextMark({ hover: null, at: null }, proofing([m]), { page: 2, x: 112, y: 182, h: 18 })).toBe(m);
  });
});

describe("context menu rows", () => {
  it("spelling: suggestions, Ignore All, Add to Dictionary, Spelling & Grammar…", () => {
    expect(proofRows(mark(), "checking")).toEqual({ heading: "Possible spelling mistake", suggestions: "checking", dictionary: true });
    const labels = proofMenuItems(mark(), ["the", "ten"]).map((i) => ("label" in i ? i.label : i.kind));
    expect(labels).toEqual(["Possible spelling mistake", "the", "ten", "Ignore All", "Add to Dictionary", "Spelling & Grammar…", "separator"]);
    expect(proofMenuItems(mark(), "checking").map((i) => ("label" in i ? i.label : i.kind))).toContain("Checking…");
    expect(proofMenuItems(mark(), []).map((i) => ("label" in i ? i.label : i.kind))).toContain("(no suggestions)");
  });
  it("grammar: its message and its own fixes", () => {
    const g = mark({ kind: "grammar", message: "Repeated word", suggestions: ["the"] });
    expect(proofRows(g, "checking")).toEqual({ heading: "Repeated word", suggestions: ["the"], dictionary: false });
  });
});

describe("pending checks", () => {
  it("keep the slide's last marks until the check ends", () => {
    const a = mark({ id: "a" });
    const b = mark({ id: "b" });
    expect(mergeProofing(proofing([a, b]), proofing([b], { pending: true })).marks.map((m) => m.id)).toEqual(["b", "a"]);
    expect(mergeProofing(proofing([a, b]), proofing([b])).marks.map((m) => m.id)).toEqual(["b"]);
    expect(mergeProofing(proofing([a], { surface: 1 }), proofing([], { pending: true })).marks).toEqual([]);
  });
});

describe("status bar", () => {
  it("says issues, none, checking or off", () => {
    expect(proofingItem({ proofing: proofing([mark(), mark()]), on: true })).toMatchObject({ icon: "proofingIssues", tip: expect.stringContaining("2 proofing issues") });
    expect(proofingItem({ proofing: proofing([]), on: true })).toMatchObject({ icon: "proofingOk", tip: "No proofing errors on this slide" });
    expect(proofingItem({ proofing: proofing([], { pending: true }), on: true })).toMatchObject({ label: "Checking…" });
    expect(proofingItem({ proofing: null, on: false }).tip).toContain("off");
  });
});

describe("Spelling dialog's source", () => {
  const listed = [
    { id: "7:3::1:0:3", kind: "spelling", word: "teh", message: "", lang: "en-US", slide: 0, slideId: 7, shape: 3, cell: null, notes: false, para: 1, start: 0, end: 3, suggestions: ["the"] },
    { id: "7:3::1:8:11", kind: "spelling", word: "teh", message: "", lang: "en-US", slide: 0, slideId: 7, shape: 3, cell: null, notes: false, para: 1, start: 8, end: 11, suggestions: ["the"] },
    { id: "7:4:1.2:0:0:4", kind: "spelling", word: "wrod", message: "", lang: "en-US", slide: 0, slideId: 7, shape: 4, cell: [1, 2], notes: false, para: 0, start: 0, end: 4, suggestions: [] },
    { id: "8:n::0:2:5", kind: "spelling", word: "teh", message: "", lang: "en-US", slide: 1, slideId: 8, shape: null, cell: null, notes: true, para: 0, start: 2, end: 5, suggestions: ["the"] },
  ];
  it("reads proof.list, leaving out ignored words", () => {
    const issues = issuesFromList(listed, ["WROD"]);
    expect(issues.map((i) => i.id)).toEqual(["7:3::1:0:3", "7:3::1:8:11", "8:n::0:2:5"]);
    expect(issuesFromList(listed)[2]).toMatchObject({ shape: 4, row: 1, col: 2, notes: undefined });
    expect(issues[2]).toMatchObject({ shape: undefined, notes: true, slide: 1 });
  });
  it("changes all from the end of each paragraph, slide by slide", () => {
    const issues = issuesFromList(listed);
    expect(changeAllOrder(issues, issues[0]).map((i) => i.id)).toEqual(["7:3::1:8:11", "7:3::1:0:3", "8:n::0:2:5"]);
  });
  it("changes all in any case, keeping each word's case", () => {
    const issues = issuesFromList([...listed, { ...listed[0], id: "8:9::0:0:3", word: "TEH", slide: 1 }]);
    expect(changeAllOrder(issues, issues[0]).map((i) => i.id)).toContain("8:9::0:0:3");
    expect(matchCase("TEH", "the")).toBe("THE");
    expect(matchCase("Recieve", "receive")).toBe("Receive");
    expect(matchCase("recieve", "Receive")).toBe("receive");
  });
  it("puts the caret at the word in its shape, cell or the notes", () => {
    const issues = issuesFromList(listed);
    expect(editParams(issues[0])).toEqual({ id: 3, at: [1, 0] });
    expect(editParams(issues[2])).toEqual({ id: 4, at: [0, 0], cell: [1, 2] });
    expect(editParams(issues[3])).toEqual({ notes: true, at: [0, 2] });
  });
});
