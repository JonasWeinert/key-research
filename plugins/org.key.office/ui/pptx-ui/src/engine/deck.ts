// What a deck's patches carry besides the office kit's shared patch, and how the UI reads them.
// The PPTX back-end's contract is `engine/protocol.ts` (plugins/org.key.office/crates/key-office/pptx mirrors it); this
// file takes what the rail, the sorter, the notes and the canvas need from any patch the host
// sends, so the UI works with the wave-0 back-end (no selection, no slide list) and with the
// full one alike.
import type { DocId, FormatState, PageRect, PageSize, Patch, SelectionGeometry, ViewState } from "@key/office-kit/engine/protocol";

/** One slide as the rail, the sorter and Key's links see it. */
export interface SlideInfo {
  /** The engine's slide id: stable while the deck is open (`slide.*` commands take it in `ids`). */
  id: number;
  /** Key's link key (`slide:<key>` anchors): the slide's `KEY_SLIDE` tag. */
  key: string;
  index: number;
  title: string;
  layout: string;
  hidden: boolean;
  /** The section it is in (index into `sections`). */
  section: number | null;
  /** Changes whenever the slide's picture does. */
  thumbRev: number;
  hasNotes: boolean;
  hasTransition?: boolean;
  hasAnimations?: boolean;
  hasComments?: boolean;
}

export interface SectionInfo {
  name: string;
  start: number;
  count: number;
}

/** The deck's own view state (`patch.view` from the PPTX back-end). */
export interface DeckView {
  /** `slides`, `slideMaster`, `handoutMaster` or `notesMaster`. */
  mode: string;
  current: number;
  surfaces?: unknown[];
  tool?: unknown;
  guides?: unknown[];
  snapToGrid?: boolean;
  gridSpacing?: number;
  smartGuides?: boolean;
  extra?: Record<string, unknown>;
}

/** Drag feedback (smart guides, marquee, the shape being drawn). */
export interface Feedback {
  guides?: { vertical: boolean; pos: number; from: number; to: number }[];
  marquee?: PageRect;
  /** The box a shape tool is drawing (`ends` for lines). */
  preview?: { rect: PageRect; preset: string; ends?: [[number, number], [number, number]] };
  /** A freeform being drawn. */
  path?: [number, number][];
  /** Connection sites under a connector end, and the one it would glue to. */
  sites?: [number, number][];
  glue?: [number, number];
  /** Ink being drawn: `[x, y, pressure]`. */
  ink?: [number, number, number][];
  /** A drawing guide being dragged: `[index, position]`. */
  guideDrag?: [number, number];
}

/** A deck's patch as it may arrive: the shared fields, possibly missing (wave 0), plus the deck's. */
export interface DeckPatch extends Omit<Patch, "selection" | "format" | "view"> {
  selection?: Partial<SelectionGeometry> & { kind?: string; slides?: number[]; shapes?: number[]; editing?: unknown };
  format?: Partial<FormatState> & { shape?: Record<string, unknown> | null };
  view?: DeckView;
  slides?: SlideInfo[];
  sections?: SectionInfo[];
  /** The current slide's index. */
  current?: number;
  feedback?: Feedback | null;
  /** The current slide's notes when they changed (plain text). */
  notes?: string;
}

export interface DeckState {
  /** What the rail shows: the slides, or in a master view its surfaces (masters and layouts). */
  slides: SlideInfo[];
  /** The deck's slides, kept while a master view shows other surfaces. */
  deckSlides: SlideInfo[];
  sections: SectionInfo[];
  /** The slide shown on the canvas (its index). */
  current: number;
  /** Selected slides (rail, sorter) by index, the current one included. */
  selected: number[];
  /** The current slide's notes (plain text), null until known. */
  notes: string | null;
  /** The back-end's view state, when it sends one. */
  deckView: DeckView | null;
  feedback: Feedback | null;
}

export const NO_SELECTION: SelectionGeometry = { caret: null, collapsed: true, rects: [] };

const EMPTY_FORMAT: FormatState = {
  font: null, size: null, bold: null, italic: null, underline: null, strike: null, doubleStrike: null, superscript: null, subscript: null,
  smallCaps: null, allCaps: null, color: null, highlight: null, style: null, align: null, lineSpacing: null, list: null,
};

/** The shared patch the kit's controller applies: missing parts filled in, the deck's view kept
 *  aside (the editor's view state is the UI's: zoom, fit, Normal / Sorter). */
export function sharedPatch(p: DeckPatch, view: ViewState): Patch {
  const format = p.format ? ({ ...EMPTY_FORMAT, ...p.format, extra: { ...(p.format.extra ?? {}), shape: p.format.shape ?? null } } as FormatState) : EMPTY_FORMAT;
  // Turned text sends exact quads too: the slide draws those (canvas/overlays.ts), not the boxes.
  const quads = (p.selection as { quads?: unknown[] } | undefined)?.quads;
  const selection: SelectionGeometry = p.selection ? { ...NO_SELECTION, ...p.selection, rects: quads?.length ? [] : (p.selection.rects ?? []) } : NO_SELECTION;
  const { view: deckView, slides: _s, sections: _x, current: _c, feedback: _f, notes: _n, ...rest } = p;
  return { ...rest, selection, format, view: deckView ? { ...view, extra: { ...(view.extra ?? {}), deck: deckView } } : undefined };
}

/** Slides the back-end didn't list (wave 0): one per page, numbered. */
export function slidesFromPages(pages: PageSize[], old: SlideInfo[], rev: number): SlideInfo[] {
  return pages.map((_, i) => old[i] ?? { id: -(i + 1), key: "", index: i, title: "", layout: "", hidden: false, section: null, thumbRev: rev, hasNotes: false });
}

/** A master view's surfaces as rail items (negative ids: not slides). */
function surfacesFrom(view: DeckView, pages: PageSize[], rev: number): SlideInfo[] {
  const names = (view.surfaces ?? []) as { kind?: string; name?: string | null }[];
  return pages.map((_, i) => ({ id: -(i + 1), key: "", index: i, title: names[i]?.name ?? "", layout: names[i]?.kind ?? "", hidden: false, section: null, thumbRev: rev, hasNotes: false }));
}

/** The deck's state after a patch. */
export function nextDeck(prev: DeckState, p: DeckPatch, pages: PageSize[]): DeckState {
  const view = p.view ?? prev.deckView;
  const master = !!view && view.mode !== "slides" && view.mode !== "normal";
  const deckSlides = p.slides ?? prev.deckSlides;
  let slides: SlideInfo[];
  if (master) slides = p.pages || p.view || pages.length !== prev.slides.length ? surfacesFrom(view, pages, p.rev) : prev.slides;
  else if (deckSlides.length === pages.length && deckSlides.length) slides = deckSlides;
  else slides = pages.length !== prev.slides.length || prev.slides === prev.deckSlides ? slidesFromPages(pages, prev.slides.length === pages.length ? prev.slides : [], p.rev) : prev.slides;
  const count = slides.length;
  const current = clamp(p.current ?? p.view?.current ?? prev.current, count);
  let selected = prev.selected;
  if (p.selection?.slides && p.slides) {
    const byId = new Map(slides.map((s) => [s.id, s.index]));
    const picked = p.selection.slides.map((id) => byId.get(id)).filter((i): i is number => i !== undefined);
    if (picked.length) selected = picked;
  }
  if (!selected.includes(current) || selected.some((i) => i >= count)) selected = [current];
  return {
    slides,
    deckSlides,
    sections: p.sections ?? prev.sections,
    current,
    selected,
    notes: p.notes !== undefined ? p.notes : current !== prev.current ? null : prev.notes,
    deckView: p.view ?? prev.deckView,
    feedback: p.feedback !== undefined ? p.feedback : prev.feedback,
  };
}

export function clamp(i: number, count: number): number {
  return Math.max(0, Math.min(count - 1, Number.isFinite(i) ? i : 0));
}

/** A slide's place in the deck from a link target: an index, the engine's id or Key's slide key. */
export function slideIndex(slides: SlideInfo[], target: number | { slideId: string | number }): number | null {
  if (typeof target === "number") return target >= 0 && target < slides.length ? target : null;
  const want = String(target.slideId);
  const hit = slides.find((s) => s.key === want || String(s.id) === want);
  if (hit) return hit.index;
  // Slide numbers (1-based) are the fallback for links made before a slide had a key.
  const n = Number(want);
  return Number.isInteger(n) && n >= 1 && n <= slides.length ? n - 1 : null;
}

/** `query.text`: each slide's title, text and notes (what `--extract` gives Key's index). */
export interface DeckText {
  title?: string;
  sections: { anchor: string; heading: string; paragraphs: string[]; notes: string[]; hidden: boolean }[];
}

/** A slide master and its layouts (`masters.list`). */
export interface MasterInfo {
  index: number;
  id: number;
  name: string;
  theme: string;
  layouts: { index: number; id: number; name: string; kind: string; used: number }[];
}

declare module "@key/office-kit/engine/protocol" {
  interface HostCommands {
    "query.text": { args: { doc: DocId }; result: DeckText };
    "masters.list": { args: { doc: DocId }; result: MasterInfo[] };
    /** A layout's (or the master's) picture for the New Slide and Layout galleries; RGBA bytes. */
    "layout.thumb": { args: { doc: DocId; master: number; layout?: number; maxW: number; maxH: number }; result: { w: number; h: number } };
    "slides.list": { args: { doc: DocId }; result: { slides: SlideInfo[]; sections: SectionInfo[] } };
    /** The slide an anchor names (`slide:<key>`, a key, the engine's id, or a number from 1). */
    "doc.slideOf": { args: { doc: DocId; anchor?: string; key?: string; id?: number; number?: number }; result: { index: number; id: number; key: string } };
  }
}

export type { DocId };
