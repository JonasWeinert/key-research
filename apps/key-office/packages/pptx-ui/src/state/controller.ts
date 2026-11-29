// The presentation editor's controller: the office kit's EditorController (commands, states,
// dialogs, panes, the canvas's services) on the PPTX registry, plus the deck: its slides and
// sections, the slide shown, the slides selected, the notes, and the editor's chrome (notes pane,
// views). Everything PowerPoint registers goes into `pptxRegistry`.
import { useContext, useSyncExternalStore } from "react";
import type { EngineClient } from "@key/office-kit/engine/client";
import type { DocId, PageSize, Patch, ViewState } from "@key/office-kit/engine/protocol";
import type { HostIntegration } from "@key/office-kit/host/integration";
import { EditorContext, EditorController, EditorRegistry, kitRegistry, useEditor, type Decoration, type DialogComponent, type InputDialog, type PaneDefinition, type UiCommand } from "@key/office-kit/state/editor";
import { clamp, nextDeck, sharedPatch, slideIndex, type DeckPatch, type DeckState, type Feedback } from "../engine/deck";

export const pptxRegistry = new EditorRegistry(kitRegistry);
export function registerUiCommand(id: string, run: UiCommand): void {
  pptxRegistry.registerUiCommand(id, run);
}
export function registerDialog(id: string, component: DialogComponent): void {
  pptxRegistry.registerDialog(id, component);
}
export function registerPane(def: PaneDefinition): void {
  pptxRegistry.registerPane(def);
}
/** The dialog a user-run command opens when it lacks its input (egui's dialogs for `{}` params). */
export function registerInputDialog(map: InputDialog): void {
  pptxRegistry.registerInputDialog(map);
}

/** PowerPoint's views: Normal (rail, slide, notes), Slide Sorter, Reading View. */
export type DeckMode = "normal" | "sorter" | "reading";

/** The editor's chrome around the slide. */
export interface Chrome {
  mode: DeckMode;
  /** The notes pane under the slide (Normal view). */
  notes: boolean;
  /** Its height in px (the user drags the edge). */
  notesHeight: number;
  /** Slide Sorter's thumbnail width in px (its zoom). */
  sorterSize: number;
  /** The zoom the slide is shown at (fit resolved), 1 = 100 %. */
  shownZoom: number;
}

const stored = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(`key-pptx.${key}`);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
};
const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(`key-pptx.${key}`, JSON.stringify(value));
  } catch {
    /* per-viewer convenience only */
  }
};

export const INITIAL_VIEW: ViewState = { mode: "normal", zoom: 1, showMarks: false, rulers: false, gridlines: false, navigationPane: false, extra: {} };

export class PptxController extends EditorController {
  private deckState: DeckState;
  private chromeState: Chrome;
  private deckListeners = new Set<() => void>();

  constructor(client: EngineClient, host: HostIntegration, initial: { doc: DocId; title: string; pages: PageSize[]; patch: DeckPatch }) {
    const view = { ...INITIAL_VIEW, rulers: stored("rulers", false), gridlines: stored("gridlines", false), extra: { notesPane: stored("notes", true) } };
    super(client, host, { ...initial, patch: { ...sharedPatch(initial.patch, view), view } }, pptxRegistry);
    const pages = initial.patch.pages ?? initial.pages;
    this.deckState = nextDeck({ slides: [], deckSlides: [], sections: [], current: 0, selected: [0], notes: null, deckView: null, feedback: null }, initial.patch, pages);
    this.chromeState = { mode: "normal", notes: stored("notes", true), notesHeight: stored("notesHeight", 96), sorterSize: stored("sorterSize", 200), shownZoom: 1 };
  }

  // ── the deck ─────────────────────────────────────────────────────────
  get deck(): DeckState {
    return this.deckState;
  }
  get chrome(): Chrome {
    return this.chromeState;
  }
  subscribeDeck = (l: () => void): (() => void) => {
    this.deckListeners.add(l);
    return () => this.deckListeners.delete(l);
  };
  private setDeck(next: Partial<DeckState>): void {
    this.deckState = { ...this.deckState, ...next };
    for (const l of this.deckListeners) l();
  }
  setChrome(next: Partial<Chrome>): void {
    this.chromeState = { ...this.chromeState, ...next };
    if (next.notes !== undefined) store("notes", next.notes);
    if (next.notesHeight !== undefined) store("notesHeight", Math.round(next.notesHeight));
    if (next.sorterSize !== undefined) store("sorterSize", next.sorterSize);
    // The ribbon and status bar read the chrome from the editor's view state.
    const c = this.chromeState;
    const v = this.state.view;
    if (v.mode !== c.mode || v.extra?.notesPane !== c.notes) this.setView({ ...v, mode: c.mode, extra: { ...(v.extra ?? {}), notesPane: c.notes } });
    for (const l of this.deckListeners) l();
  }

  /** The last patch said which slide is current (the full back-end does; wave 0's doesn't). */
  private told = false;

  override apply(patch: Patch | DeckPatch): void {
    const p = patch as DeckPatch;
    this.told = p.current !== undefined || p.view?.current !== undefined;
    const before = this.deckState;
    this.deckState = nextDeck(before, p, p.pages ?? this.state.pages);
    const shared = sharedPatch(p, this.state.view);
    // The host keeps tiles by slide id and doesn't list slides that only moved; the canvas keeps
    // them by index, so an index now holding another slide is redrawn.
    const moved = movedIndices(before.slides, this.deckState.slides);
    if (moved.length && shared.changedPages !== "all") shared.changedPages = [...new Set([...(shared.changedPages ?? []), ...moved])];
    super.apply(shared);
    if (p.feedback !== undefined) this.setDecorations("pptx.feedback", feedbackRects(this.deckState.feedback, this.deckState.current));
    if (this.deckState !== before) for (const l of this.deckListeners) l();
  }

  /** Shows slide `index` (rail click, links, Page Down): the host's current slide follows. */
  async goTo(index: number, options: { select?: "only" | "add" | "range" | "keep" } = {}): Promise<void> {
    const count = this.deckState.slides.length;
    if (!count) return;
    const i = clamp(index, count);
    const mode = options.select ?? "only";
    const prev = this.deckState;
    let selected = prev.selected;
    if (mode === "only") selected = [i];
    else if (mode === "add") selected = prev.selected.includes(i) && prev.selected.length > 1 ? prev.selected.filter((s) => s !== i) : [...prev.selected, i];
    else if (mode === "range") {
      const [a, b] = [Math.min(prev.current, i), Math.max(prev.current, i)];
      selected = Array.from({ length: b - a + 1 }, (_, k) => a + k);
    }
    const current = mode === "add" && !selected.includes(i) ? (selected[selected.length - 1] ?? i) : i;
    this.setDeck({ current, selected: [...new Set(selected)].sort((x, y) => x - y), notes: current === prev.current ? prev.notes : null });
    try {
      const { patch } = await this.client.run("cmd.run", { doc: this.state.doc, id: "slide.go", params: { index: current } });
      this.apply(patch);
      if (selected.length > 1) {
        const r = await this.client.run("cmd.run", { doc: this.state.doc, id: "slide.selectSlides", params: { indices: selected } });
        this.apply(r.patch);
      }
    } catch {
      /* the canvas shows the slide either way */
    }
  }

  /** Reveals a slide for a link or a search hit: by index, or by slide id (Key's `KEY_SLIDE` key, the engine's id, or a slide number). */
  revealSlide(target: number | { slideId: string | number }): boolean {
    const i = slideIndex(this.deckState.slides, target);
    if (i === null) return false;
    if (this.chromeState.mode === "sorter") this.setChrome({ mode: "normal" });
    void this.goTo(i);
    return true;
  }

  /** Runs a command that adds or removes slides, then shows `then(current)` when the host didn't say. */
  async runSlides(id: string, params: unknown, then: (current: number, count: number) => number): Promise<void> {
    const before = this.deckState.current;
    const { patch } = await this.client.run("cmd.run", { doc: this.state.doc, id, params });
    this.apply(patch);
    if (!this.told) await this.goTo(then(before, this.deckState.slides.length));
  }

  /** The slides a slide command acts on: the selected ones (rail, sorter). */
  selectedIndices(): number[] {
    return this.deckState.selected.length ? this.deckState.selected : [this.deckState.current];
  }
}

/** Drag feedback as rectangles the canvas draws: smart guides (hairlines) and the marquee. */
export function feedbackRects(f: Feedback | null, page: number): Decoration[] {
  if (!f) return [];
  const out: Decoration[] = [];
  for (const g of f.guides ?? [])
    out.push({ className: "kpx-smart-guide", rect: g.vertical ? { page, x: g.pos, y: Math.min(g.from, g.to), w: 0.01, h: Math.abs(g.to - g.from) } : { page, x: Math.min(g.from, g.to), y: g.pos, w: Math.abs(g.to - g.from), h: 0.01 } });
  if (f.marquee) out.push({ className: "kpx-marquee", rect: f.marquee });
  return out;
}

/** Indices whose slide is another one than before (moved, inserted, deleted). */
export function movedIndices(before: { id: number }[], after: { id: number }[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < after.length; i++) if (before[i] && before[i].id !== after[i].id && after[i].id >= 0) out.push(i);
  return out;
}

export function usePptx(): PptxController {
  return useEditor() as PptxController;
}

/** Re-renders when the selected slice of the deck or chrome changes. */
export function useDeck<T>(select: (deck: DeckState, chrome: Chrome) => T, editor?: PptxController): T {
  const ctx = useContext(EditorContext) as PptxController | null;
  const ed = (editor ?? ctx)!;
  return useSyncExternalStore(ed.subscribeDeck, () => select(ed.deck, ed.chrome));
}
