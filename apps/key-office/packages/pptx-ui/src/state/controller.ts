// The presentation editor's controller: the office kit's EditorController (commands, states,
// dialogs, panes, the canvas's services) on the PPTX registry, plus the deck: its slides and
// sections, the slide shown, the slides selected, the notes, and the editor's chrome (notes pane,
// views). Everything PowerPoint registers goes into `pptxRegistry`.
import { useContext, useSyncExternalStore } from "react";
import type { EngineClient } from "@key/office-kit/engine/client";
import type { DocId, PageSize, Patch, ViewState } from "@key/office-kit/engine/protocol";
import type { HostIntegration } from "@key/office-kit/host/integration";
import { EditorContext, EditorController, EditorRegistry, kitRegistry, useEditor, type DialogComponent, type InputDialog, type PaneDefinition, type UiCommand } from "@key/office-kit/state/editor";
import { PX_PER_PT } from "@key/office-kit/canvas/geometry";
import { slideOverlays, type OverlayInput } from "../canvas/overlays";
import { clamp, nextDeck, sharedPatch, slideIndex, type DeckPatch, type DeckState } from "../engine/deck";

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
  /** View › Guides: the deck's drawing guides are shown (and dragged). */
  guides: boolean;
}

/** The parts of a patch's selection the slide overlays read. */
type OverlaySelection = { kind?: string; collapsed?: boolean; quads?: [[number, number], [number, number], [number, number], [number, number]][]; composition?: { from: [number, number]; to: [number, number]; thick: boolean }[] };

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
    this.chromeState = { mode: "normal", notes: stored("notes", true), notesHeight: stored("notesHeight", 96), sorterSize: stored("sorterSize", 200), shownZoom: 1, guides: stored("guides", false) };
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
    if (next.guides !== undefined) store("guides", next.guides);
    // The ribbon and status bar read the chrome from the editor's view state.
    const c = this.chromeState;
    const v = this.state.view;
    if (v.mode !== c.mode || v.extra?.notesPane !== c.notes || v.extra?.guides !== c.guides) this.setView({ ...v, mode: c.mode, extra: { ...(v.extra ?? {}), notesPane: c.notes, guides: c.guides } });
    if (next.shownZoom !== undefined || next.guides !== undefined) this.refreshOverlays();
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
    this.lastSelection = (p.selection as OverlaySelection | undefined) ?? this.lastSelection;
    this.refreshOverlays();
    if (this.deckState !== before) for (const l of this.deckListeners) l();
  }

  override setView(view: ViewState): void {
    super.setView(view);
    this.refreshOverlays();
  }

  private lastSelection: OverlaySelection = {};
  private overlayKey = "";
  /** Draws what the host sends over the slide (quads, input-method underlines, drag feedback) and
   *  the gridlines and guides the view shows; again after a zoom or a View toggle. */
  refreshOverlays(): void {
    const d = this.deckState;
    const view = d.deckView;
    const page = d.current;
    const size = this.state.pages[page];
    const sel = this.lastSelection;
    const input = {
      page,
      scale: this.chromeState.shownZoom * PX_PER_PT,
      quads: sel.kind === "text" && sel.collapsed === false ? sel.quads : undefined,
      composition: sel.composition,
      feedback: d.feedback as OverlayInput["feedback"],
      grid: this.state.view.gridlines && view?.gridSpacing ? { spacing: view.gridSpacing, size } : null,
      guides: this.chromeState.guides ? ((view?.guides ?? []) as { vertical: boolean; pos: number }[]) : null,
      size,
    };
    const key = JSON.stringify(input);
    if (key === this.overlayKey) return;
    this.overlayKey = key;
    for (const [owner, list] of Object.entries(slideOverlays(input))) this.setDecorations(owner, list);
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

  /** Reveals a slide for a link or a search hit: by index, or by slide id (Key's `KEY_SLIDE` key, the
   *  engine's id, or a slide number). A key the slide list doesn't know yet is asked of the host
   *  (`doc.slideOf`), which also resolves the old-style links by number. */
  async revealSlide(target: number | { slideId: string | number }): Promise<boolean> {
    let i = slideIndex(this.deckState.slides, target);
    if (i === null && typeof target === "object") {
      const want = String(target.slideId);
      const args = /^\d+$/.test(want) && Number(want) <= this.deckState.slides.length ? { number: Number(want) } : { key: want };
      const hit = await this.client.run("doc.slideOf", { doc: this.state.doc, ...args }).catch(() => null);
      if (hit && Number.isInteger(hit.index)) i = hit.index;
    }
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
