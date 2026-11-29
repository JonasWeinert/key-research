// Animation Pane ▸ Play From / Play All on the editing canvas (egui's `animation.preview`): the
// host draws the current slide on one "play everything" clock (`show.preview` / `show.previewFrame`,
// no show and no clicks), and the frames play in a layer over the slide, on the UI's clock. It
// stops at the sequence's end (after a short hold), on a click or a key, when the slide changes or
// is edited, and when another preview starts.
import type { PptxController } from "../state/controller";

/** How long the built slide stays after the last effect. */
const HOLD_MS = 400;

interface Playing {
  stop: () => void;
}

const playing = new WeakMap<PptxController, Playing>();

type Call = (command: string, args: unknown) => Promise<{ result: unknown; binary?: Uint8Array }>;

/** Whether a preview is playing on the editor's canvas. */
export const previewing = (editor: PptxController): boolean => playing.has(editor);

/** Stops the editor's preview, if one is playing. */
export function stopPreview(editor: PptxController): void {
  playing.get(editor)?.stop();
}

/** Plays the current slide's animations on the canvas from effect `from` (all of them without). */
export async function playPreview(editor: PptxController, from?: number): Promise<void> {
  stopPreview(editor);
  const call: Call = (command, args) => editor.client.call(command as never, args as never) as Promise<{ result: unknown; binary?: Uint8Array }>;
  const doc = editor.state.doc;
  const slide = editor.deck.current;
  const { result } = await call("show.preview", { doc, slide, ...(from !== undefined && from >= 0 ? { from } : {}) });
  const { durationMs, fromMs } = result as { durationMs: number; fromMs: number };
  const page = editor.state.pages[slide];
  if (!page || typeof document === "undefined") return;

  const layer = document.createElement("canvas");
  layer.className = "kpx-anim-preview";
  layer.setAttribute("aria-label", "Animation preview");
  Object.assign(layer.style, { position: "fixed", pointerEvents: "none", zIndex: "5", display: "none" });
  document.body.appendChild(layer);
  const ctx = layer.getContext("2d");

  let stopped = false;
  let raf = 0;
  let started = 0;
  let busy = false;
  const offs: (() => void)[] = [];
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    for (const off of offs) off();
    layer.remove();
    if (playing.get(editor) === entry) playing.delete(editor);
  };
  const entry: Playing = { stop };
  playing.set(editor, entry);

  // Anything the user does, another slide, or an edit to this one ends it.
  const end = () => stop();
  window.addEventListener("pointerdown", end, true);
  window.addEventListener("keydown", end, true);
  offs.push(() => window.removeEventListener("pointerdown", end, true));
  offs.push(() => window.removeEventListener("keydown", end, true));
  offs.push(editor.subscribeDeck(() => editor.deck.current !== slide && stop()));
  offs.push(editor.onPatch((p) => (p.changedPages === "all" || p.changedPages?.includes(slide)) && stop()));

  const tick = (now: number) => {
    if (stopped) return;
    if (!started) started = now;
    const time = fromMs + (now - started);
    if (time > durationMs + HOLD_MS) return stop();
    raf = requestAnimationFrame(tick);
    if (busy) return;
    const box = editor.toClient({ page: slide, x: 0, y: 0, w: page.w, h: page.h });
    if (!box || box.width < 1 || box.height < 1) return;
    const dpr = window.devicePixelRatio || 1;
    busy = true;
    void call("show.previewFrame", { doc, slide, time: Math.min(time, durationMs) / 1000, width: Math.round(box.width * dpr), height: Math.round(box.height * dpr) })
      .then(({ result, binary }) => {
        const r = result as { w?: number; h?: number };
        if (stopped || !ctx || !binary || !r.w || !r.h) return;
        if (layer.width !== r.w || layer.height !== r.h) Object.assign(layer, { width: r.w, height: r.h });
        ctx.putImageData(new ImageData(new Uint8ClampedArray(binary.buffer as ArrayBuffer, binary.byteOffset, binary.byteLength), r.w, r.h), 0, 0);
        // Where the slide is now (the view may have scrolled while the frame was drawn).
        const at = editor.toClient({ page: slide, x: 0, y: 0, w: page.w, h: page.h }) ?? box;
        Object.assign(layer.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px`, display: "block" });
      })
      .catch(() => stop())
      .finally(() => {
        busy = false;
      });
  };
  raf = requestAnimationFrame(tick);
}
