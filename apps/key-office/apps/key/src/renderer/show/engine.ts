// A slide show as the show window runs it, in key-office-host. With the host's show (`show.*`:
// DeckCraft's show order, its step clock and transitions, frames drawn as the show draws them)
// the show plays transitions and animations; a host without it is shown slide by slide (each
// slide as exported, built, without effects), in the same order rules: hidden slides are skipped
// unless the show starts on one.
import { docxTransport } from "../office/transport";

/** Where the show is. */
export interface ShowStatus {
  /** The slide shown (its index in the deck). */
  slide: number;
  /** Its animation step (0: none played yet) and how many it has. */
  step: number;
  steps: number;
  /** Past the last slide: the end screen. */
  ended: boolean;
  /** The slides the show goes through, in order. */
  order: number[];
  /** What the window does now: play a step for `stepMs`, run the transition, nothing. */
  action?: "none" | "playStep" | "finishStep" | "stepBack" | "slide" | "end" | "exit";
  stepMs?: number;
  transition?: { kind: string; option?: string; durationMs: number; from: number | null };
  /** The slide moves on by itself after this long (its timing, when the show uses timings). */
  advanceAfterMs?: number;
  /** The host's show id (frames of the same show for the presenter view). */
  show?: number;
  /** The step playing (or the first one, once the slide has come in) runs by itself. */
  playing?: boolean;
  /** The slide that follows in the show (the presenter view's Next); null at the end. */
  next?: number | null;
}

/** A picture of the show: straight RGBA, or an image file's bytes. */
export type Frame = { kind: "rgba"; w: number; h: number; data: Uint8ClampedArray<ArrayBuffer> } | { kind: "png"; blob: Blob };

export interface DeckInfo {
  /** Slide size in points. */
  w: number;
  h: number;
  slides: { index: number; title: string; hidden: boolean }[];
}

const call = async (command: string, args: Record<string, unknown>) => docxTransport.invoke(command, args);
const unknownCommand = (e: unknown) => /not in the presentation editor's commands|unknown command|not supported/i.test(String((e as Error)?.message ?? e));

export async function deckInfo(doc: number): Promise<DeckInfo> {
  const { result } = await call("doc.state", { doc });
  const patch = result as { pages?: { w: number; h: number }[]; slides?: { index: number; title?: string; hidden?: boolean }[] };
  const page = patch.pages?.[0] ?? { w: 960, h: 540 };
  const listed: { index: number; title?: string; hidden?: boolean }[] = patch.slides ?? (patch.pages ?? []).map((_, index) => ({ index }));
  const slides = listed.map((s, i) => ({ index: s.index ?? i, title: s.title ?? "", hidden: !!s.hidden }));
  return { w: page.w, h: page.h, slides };
}

/** The slides' notes (plain text), by slide index. */
export async function deckNotes(doc: number): Promise<string[]> {
  const { result } = await call("query.text", { doc });
  return ((result as { sections?: { notes?: string[] }[] }).sections ?? []).map((s) => (s.notes ?? []).join("\n"));
}

/** A slide as the show draws it (no placeholder prompts), fitting `maxW`×`maxH` (thumbnails). */
export async function slideThumb(doc: number, slide: number, maxW: number, maxH: number): Promise<Frame | null> {
  const { result, binary } = await call("render.thumb", { doc, page: slide, maxW: Math.round(maxW), maxH: Math.round(maxH), prio: "visible" });
  const { w, h } = (result ?? {}) as { w?: number; h?: number };
  if (!binary || !w || !h) return null;
  return { kind: "rgba", w, h, data: new Uint8ClampedArray(binary.buffer as ArrayBuffer, binary.byteOffset, binary.byteLength) };
}

export interface ShowEngine {
  readonly status: ShowStatus;
  next(): Promise<ShowStatus>;
  prev(): Promise<ShowStatus>;
  goto(slide: number): Promise<ShowStatus>;
  /** A playing step's time ran out (the host chains steps that start by themselves). */
  stepDone(): Promise<ShowStatus>;
  /** The show now at `w`×`h` px; `t`: seconds into the playing step; `transition`: its progress. */
  frame(w: number, h: number, at?: { t?: number; transition?: number }): Promise<Frame | null>;
  end(): Promise<void>;
  /** Plays transitions and animations (the host's show). */
  readonly effects: boolean;
}

/** The host's show, else the slide-by-slide one. */
export async function startShow(doc: number, from: number, deck: DeckInfo): Promise<ShowEngine> {
  try {
    const { result } = await call("show.start", { doc, from });
    return new HostShow(doc, result as ShowStatus & { show: number; order: number[] }, deck);
  } catch (e) {
    if (!unknownCommand(e)) console.warn(`[show] the host's show didn't start: ${String((e as Error)?.message ?? e)}`);
    return new SteppedShow(doc, from, deck);
  }
}

class HostShow implements ShowEngine {
  readonly effects = true;
  status: ShowStatus;
  private readonly id: number;
  private readonly order: number[];

  constructor(
    private readonly doc: number,
    started: ShowStatus & { show: number; order: number[] },
    deck: DeckInfo,
  ) {
    this.id = started.show;
    this.order = started.order?.length ? started.order : deck.slides.filter((s) => !s.hidden).map((s) => s.index);
    this.status = this.read(started);
  }
  private read(r: unknown): ShowStatus {
    const s = (r ?? {}) as Partial<ShowStatus>;
    return {
      slide: s.slide ?? 0,
      step: s.step ?? 0,
      steps: s.steps ?? 0,
      ended: !!s.ended || s.action === "end",
      order: this.order,
      action: s.action,
      stepMs: s.stepMs,
      transition: s.transition,
      advanceAfterMs: s.advanceAfterMs,
      show: this.id,
      playing: !!s.playing,
      next: s.next ?? null,
    };
  }
  private async go(command: string, extra: Record<string, unknown> = {}): Promise<ShowStatus> {
    const { result } = await call(command, { doc: this.doc, show: this.id, ...extra });
    return (this.status = this.read(result));
  }
  next = () => this.go("show.next");
  prev = () => this.go("show.prev");
  goto = (slide: number) => this.go("show.goto", { slide });
  stepDone = () => this.go("show.stepDone");
  async frame(w: number, h: number, at: { t?: number; transition?: number } = {}): Promise<Frame | null> {
    const { result, binary } = await call("show.frame", { doc: this.doc, show: this.id, width: Math.round(w), height: Math.round(h), ...(at.t !== undefined ? { t: at.t } : {}), ...(at.transition !== undefined ? { transition: at.transition } : {}) });
    const r = (result ?? {}) as { w?: number; h?: number };
    if (!binary || !r.w || !r.h) return null;
    return { kind: "rgba", w: r.w, h: r.h, data: new Uint8ClampedArray(binary.buffer as ArrayBuffer, binary.byteOffset, binary.byteLength) };
  }
  async end(): Promise<void> {
    await call("show.end", { doc: this.doc, show: this.id }).catch(() => undefined);
  }
}

/** Slide by slide: each slide exported as the show draws it, the next one fetched ahead. */
class SteppedShow implements ShowEngine {
  readonly effects = false;
  status: ShowStatus;
  private readonly order: number[];
  private cache = new Map<string, Promise<Frame | null>>();

  constructor(
    private readonly doc: number,
    from: number,
    private readonly deck: DeckInfo,
  ) {
    const shown = deck.slides.filter((s) => !s.hidden || s.index === from).map((s) => s.index);
    this.order = shown.length ? shown : [0];
    const start = this.order.includes(from) ? from : (this.order.find((i) => i >= from) ?? this.order[0]);
    this.status = this.at(start, false);
  }
  private at(slide: number, ended: boolean): ShowStatus {
    const next = this.order[this.order.indexOf(slide) + 1];
    return { slide, step: 0, steps: 0, ended, order: this.order, action: ended ? "end" : "slide", next: ended || next === undefined ? null : next };
  }
  private position(): number {
    return Math.max(0, this.order.indexOf(this.status.slide));
  }
  async next(): Promise<ShowStatus> {
    if (this.status.ended) return (this.status = { ...this.status, action: "exit" });
    const i = this.position() + 1;
    return (this.status = i < this.order.length ? this.at(this.order[i], false) : this.at(this.status.slide, true));
  }
  async prev(): Promise<ShowStatus> {
    if (this.status.ended) return (this.status = this.at(this.status.slide, false));
    return (this.status = this.at(this.order[Math.max(0, this.position() - 1)], false));
  }
  async goto(slide: number): Promise<ShowStatus> {
    if (slide < 0 || slide >= this.deck.slides.length) return this.status;
    return (this.status = this.at(slide, false));
  }
  async stepDone(): Promise<ShowStatus> {
    return this.status;
  }
  frame(w: number, h: number): Promise<Frame | null> {
    const slide = this.status.slide;
    const frame = this.slideFrame(slide, w, h);
    // The next slide is ready by the time it is asked for.
    const next = this.order[this.position() + 1];
    if (next !== undefined) void this.slideFrame(next, w, h);
    return frame;
  }
  private slideFrame(slide: number, w: number, h: number): Promise<Frame | null> {
    const scale = Math.max(0.1, Math.min(w / this.deck.w, h / this.deck.h));
    const key = `${slide}:${scale.toFixed(4)}`;
    let made = this.cache.get(key);
    if (!made) {
      made = call("doc.export", { doc: this.doc, format: "png", slide, scale })
        .then(({ binary }) => (binary ? ({ kind: "png", blob: new Blob([binary as BlobPart], { type: "image/png" }) } as Frame) : null))
        .catch(() => null);
      this.cache.set(key, made);
      if (this.cache.size > 12) this.cache.delete(this.cache.keys().next().value!);
    }
    return made;
  }
  async end(): Promise<void> {
    this.cache.clear();
  }
}

/** Draws a frame into a canvas (its own size), letterboxed in the canvas's backdrop. */
export async function drawFrame(canvas: HTMLCanvasElement, frame: Frame): Promise<void> {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let image: CanvasImageSource & { width: number; height: number };
  if (frame.kind === "rgba") {
    const off = new OffscreenCanvas(frame.w, frame.h);
    off.getContext("2d")!.putImageData(new ImageData(frame.data, frame.w, frame.h), 0, 0);
    image = off;
  } else image = await createImageBitmap(frame.blob);
  const fit = Math.min(canvas.width / image.width, canvas.height / image.height);
  const w = image.width * fit;
  const h = image.height * fit;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  if ("close" in image && typeof image.close === "function") image.close();
}
