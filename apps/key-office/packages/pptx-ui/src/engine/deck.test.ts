import { describe, expect, it } from "vitest";
import { nextDeck, sharedPatch, slideIndex, type DeckPatch, type DeckState, type SlideInfo } from "./deck";

const empty: DeckState = { slides: [], deckSlides: [], sections: [], current: 0, selected: [0], notes: null, deckView: null, feedback: null };
const view = { mode: "normal" as const, zoom: 1.5, showMarks: false, rulers: false, gridlines: false, navigationPane: false, extra: { notesPane: true } };
const slide = (index: number, id: number, key = ""): SlideInfo => ({ id, key, index, title: `S${index}`, layout: "", hidden: false, section: null, thumbRev: 1, hasNotes: false });

describe("deck patches", () => {
  it("fills in what the wave-0 back-end leaves out", () => {
    const p: DeckPatch = { doc: 1, rev: 3, dirty: false, pages: [{ w: 960, h: 540 }, { w: 960, h: 540 }], changedPages: [1] };
    const shared = sharedPatch(p, view);
    expect(shared.selection).toEqual({ caret: null, collapsed: true, rects: [] });
    expect(shared.format.bold).toBeNull();
    expect(shared.view).toBeUndefined();
    const d = nextDeck(empty, p, p.pages!);
    expect(d.slides.map((s) => s.index)).toEqual([0, 1]);
    expect(d.slides[0].id).toBeLessThan(0);
  });

  it("keeps the UI's view and the deck's view beside it", () => {
    const p: DeckPatch = { doc: 1, rev: 4, dirty: true, view: { mode: "slideMaster", current: 2 }, current: 2 };
    expect(sharedPatch(p, view).view).toMatchObject({ zoom: 1.5, extra: { notesPane: true, deck: { mode: "slideMaster" } } });
  });

  it("follows the host's current slide and selection", () => {
    const slides = [slide(0, 10), slide(1, 11), slide(2, 12)];
    const pages = slides.map(() => ({ w: 960, h: 540 }));
    const d = nextDeck(empty, { doc: 1, rev: 1, dirty: false, slides, current: 1, selection: { slides: [11, 12] } }, pages);
    expect(d.current).toBe(1);
    expect(d.selected).toEqual([1, 2]);
    // A notes text arrives with its slide; another slide's notes are unknown until sent.
    const n = nextDeck(d, { doc: 1, rev: 2, dirty: false, notes: "Hello" }, pages);
    expect(n.notes).toBe("Hello");
    expect(nextDeck(n, { doc: 1, rev: 3, dirty: false, current: 0 }, pages).notes).toBeNull();
  });

  it("finds slides by index, key, engine id or number", () => {
    const slides = [slide(0, 10, "a1"), slide(1, 11, "b2")];
    expect(slideIndex(slides, 1)).toBe(1);
    expect(slideIndex(slides, { slideId: "b2" })).toBe(1);
    expect(slideIndex(slides, { slideId: 10 })).toBe(0);
    expect(slideIndex(slides, { slideId: "2" })).toBe(1);
    expect(slideIndex(slides, { slideId: "zz" })).toBeNull();
    expect(slideIndex(slides, 5)).toBeNull();
  });
});

describe("master views", () => {
  it("shows the surfaces in the rail and keeps the slides for later", () => {
    const slides = [slide(0, 10), slide(1, 11)];
    const two = [{ w: 960, h: 540 }, { w: 960, h: 540 }];
    const d = nextDeck(empty, { doc: 1, rev: 1, dirty: false, slides, pages: two, current: 0 }, two);
    const three = [...two, { w: 960, h: 540 }];
    const m = nextDeck(d, { doc: 1, rev: 2, dirty: false, pages: three, view: { mode: "slideMaster", current: 1, surfaces: [{ name: "Office Theme" }, { name: "Title Slide" }, { name: "Blank" }] }, current: 1 }, three);
    expect(m.slides.map((s) => s.title)).toEqual(["Office Theme", "Title Slide", "Blank"]);
    expect(m.deckSlides).toBe(slides);
    const back = nextDeck(m, { doc: 1, rev: 3, dirty: false, pages: two, view: { mode: "slides", current: 0 }, current: 0 }, two);
    expect(back.slides).toBe(slides);
  });
});
