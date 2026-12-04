// The speaker notes as the host's second text story (plugins/org.key.office/crates/key-office/pptx/src/notes.rs): the
// host lays the notes out at the pane's text width (`notes.view`), draws them (`notes.render`,
// straight RGBA over transparency, put on the pane's paper here; text in the automatic colour in
// the theme's ink, which `notes.view {ink}` gives and a theme change sends again) and edits them:
// the pointer goes to it with `story: "notes"`, and keys, typing, the input method and the
// clipboard through the office kit's InputSink (a second one on the same editor, so focus moves
// between the slide and the notes as in PowerPoint; the host routes `input.*` to the notes while
// they are edited).
// Over the picture this draws the notes' caret, selection, composition underlines and spelling
// marks from the patches (`selection.notes`, `proofing.marks` with `notes`), in notes points.
import { canvasOf } from "@key/office-kit/canvas/DocumentView";
import { CaretView, type CaretCause } from "@key/office-kit/canvas/caret";
import { InputQueue, type Op } from "@key/office-kit/canvas/input-queue";
import { InputSink, type InputSinkView } from "@key/office-kit/canvas/input-sink";
import { modsOf } from "@key/office-kit/canvas/view";
import type { Hover, Patch as KitPatch } from "@key/office-kit/engine/protocol";
import type { Patch, ProofMark, SelectionGeometry } from "../engine/protocol";
import type { PptxController } from "../state/controller";
import { PX_PER_PT, hexOf, inRects, markAt, markRect, needsRender, nextClicks, notesMarks, renderScale, scrollToShow, textWidthPt, toNotesPt, type ClickState } from "./geometry";

type NotesSelection = NonNullable<SelectionGeometry["notes"]>;
type Layout = NonNullable<Patch["notesLayout"]>;
type Call = (command: string, args: unknown) => Promise<{ result: Record<string, unknown>; binary?: Uint8Array }>;
type Run = (command: string, args: unknown) => Promise<Record<string, unknown>>;

/** How long the pane's width settles before the notes are laid out again. */
const RESIZE_MS = 120;
/** Drag-selecting past the pane's edge scrolls it (px from the edge). */
const AUTOSCROLL_EDGE = 12;

/** What a right click over a notes squiggle hands the context menu (`ContextMenuRequest.hover`):
 *  the proofing menu's owner reads `mark` (its `id` is what `proof.*` take). */
export interface NotesProofingHover {
  kind: "proofing";
  mark: ProofMark;
  /** The mark is in the notes; `rect` is in notes points. */
  notes: true;
  rect: { page: number; x: number; y: number; w: number; h: number };
}

/** The paper's text colour (`--kpx-notes-ink`, the theme's) as `#rrggbb`; "" when unknown. */
export function inkOf(paper: HTMLElement): string {
  return hexOf(getComputedStyle(paper).color);
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = className;
  parent?.appendChild(e);
  return e;
};

export class NotesStory implements InputSinkView {
  readonly root: HTMLElement;
  readonly scroller: HTMLDivElement;
  /** The paper the notes are drawn on (the text area; its padding is the notes' margin). */
  readonly paper: HTMLDivElement;
  private content: HTMLDivElement;
  private picture: HTMLCanvasElement;
  private marksLayer: HTMLDivElement;
  private selLayer: HTMLDivElement;
  private compLayer: HTMLDivElement;
  private prompt: HTMLDivElement;
  readonly caret: CaretView;
  readonly sink: InputSink;
  private ownQueue: InputQueue;

  /** The width the host lays the notes out at (points), 0 until said. */
  private width = 0;
  /** The theme's ink the host draws automatic-colour text in (`#rrggbb`), as last sent. */
  private ink = "";
  private layout: Layout | null = null;
  /** Ask for a drawing once to learn the layout (the pane came back at a width the host had). */
  private probe = false;
  private drawn: { rev: number; scale: number } | null = null;
  private rendering = false;
  private sel: NotesSelection | null = null;
  private marks: ProofMark[] = [];
  /** The host is editing the notes (`selection.editing.notes`). */
  editing = false;
  focused = false;
  private empty = true;
  private cause: CaretCause | null = null;
  private clicks: ClickState = { count: 0, t: 0, x: 0, y: 0 };
  private pressed: { id: number; button: number; down: boolean } | null = null;
  private overlayKey = "";
  private resizeTimer = 0;
  private dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
  private dprQuery: MediaQueryList | null = null;
  private unsubs: (() => void)[] = [];
  private observer: ResizeObserver;
  private destroyed = false;

  constructor(
    root: HTMLElement,
    private readonly editor: PptxController,
  ) {
    this.root = root;
    root.classList.add("kpx-notes-body");
    this.scroller = el("div", "kpx-notes-scroll", root);
    this.scroller.tabIndex = -1;
    this.paper = el("div", "kpx-notes-text", this.scroller);
    this.content = el("div", "kpx-notes-content", this.paper);
    this.picture = el("canvas", "kpx-notes-picture", this.content);
    this.picture.setAttribute("aria-hidden", "true");
    const overlay = el("div", "kpx-notes-overlay", this.content);
    this.marksLayer = el("div", "kpx-notes-layer", overlay);
    this.selLayer = el("div", "kpx-notes-layer", overlay);
    this.compLayer = el("div", "kpx-notes-layer", overlay);
    this.caret = new CaretView(overlay);
    this.caret.el.classList.add("kpx-notes-caret");
    this.prompt = el("div", "kpx-notes-prompt", this.paper);
    this.prompt.textContent = "Click to add notes";
    this.prompt.setAttribute("aria-hidden", "true");

    this.ownQueue = new InputQueue((patch) => this.editor.apply(patch));
    this.sink = new InputSink(this, editor);
    this.sink.el.setAttribute("aria-label", "Notes");
    this.sink.el.classList.add("kpx-notes-input");

    const s = editor.state.selection as unknown as SelectionGeometry;
    this.sel = s.notes ?? null;
    this.editing = !!s.editing?.notes;

    this.unsubs.push(editor.onPatch((p) => this.patched(p)));
    this.scroller.addEventListener("pointerdown", this.onPointerDown);
    this.scroller.addEventListener("pointermove", this.onPointerMove);
    this.scroller.addEventListener("pointerup", this.onPointerUp);
    this.scroller.addEventListener("pointercancel", this.onPointerUp);
    this.scroller.addEventListener("contextmenu", this.onContextMenu);
    this.scroller.addEventListener("mousedown", (e) => e.preventDefault());
    this.scroller.addEventListener("scroll", () => this.placeSink(), { passive: true });
    // Before the sink and the editor's key handlers: Page Up / Down scroll the notes here (on the
    // slide they move between slides).
    root.addEventListener("keydown", this.onKeyCapture, true);
    this.observer = new ResizeObserver(() => this.resized());
    this.observer.observe(this.paper);
    this.watchDpr();
    this.watchTheme();
    this.installEditorHooks();
    this.drawOverlay("view");
    this.resized(true);
  }

  // ── InputSinkView ───────────────────────────────────────────────────
  get doc(): number {
    return this.editor.state.doc;
  }

  focus(): void {
    this.sink.focus();
  }

  setCause(cause: CaretCause): void {
    this.cause = cause;
  }

  /** Through the slide canvas's input queue when it is there, so slide and notes input stay in order. */
  send<R>(op: Op<R>): void {
    const canvas = canvasOf(this.editor);
    if (canvas) canvas.send(op);
    else this.ownQueue.push(op);
  }

  setFocused(focused: boolean): void {
    if (this.focused === focused) return;
    this.focused = focused;
    this.root.classList.toggle("is-focused", focused);
    this.drawOverlay("view");
  }

  /** The text's top left in the scroller's content px. */
  private origin(): { x: number; y: number } {
    const c = this.content.getBoundingClientRect();
    const s = this.scroller.getBoundingClientRect();
    return { x: c.left - s.left + this.scroller.scrollLeft - this.scroller.clientLeft, y: c.top - s.top + this.scroller.scrollTop - this.scroller.clientTop };
  }

  caretContentRect(): { x: number; y: number; h: number } | null {
    const c = this.sel?.caret;
    if (!c) return null;
    const o = this.origin();
    return { x: o.x + c.x * PX_PER_PT, y: o.y + c.y * PX_PER_PT, h: c.h * PX_PER_PT };
  }

  scrollOffset(): { left: number; top: number } {
    return { left: this.scroller.scrollLeft, top: this.scroller.scrollTop };
  }

  /** The caret in client px (citation popovers open there). */
  caretClientRect(): DOMRect | null {
    const c = this.sel?.caret;
    if (!c) return null;
    const r = this.content.getBoundingClientRect();
    return new DOMRect(r.left + c.x * PX_PER_PT, r.top + c.y * PX_PER_PT, 1, c.h * PX_PER_PT);
  }

  // ── the editor's services while the pane is up ──────────────────────
  /** The notes are the editor's second story: `editor.focus()` comes back to them while they are
   *  edited (a dialog or the finder closed, a ribbon click), and the caret popovers ask for
   *  (`caretRect`, e.g. the citations' `@` menu) is the notes' then. */
  private installEditorHooks(): void {
    this.unsubs.push(this.editor.setStory({ active: () => this.editing, focus: () => this.focus(), caretRect: () => this.caretClientRect() }));
  }

  // ── the host's answers ──────────────────────────────────────────────
  private patched(patch: KitPatch): void {
    if (this.destroyed) return;
    const p = patch as unknown as Patch;
    if (p.notesLayout) this.setLayout(p.notesLayout);
    if (p.proofing) this.marks = notesMarks(p.proofing.marks);
    const was = this.editing;
    const before = this.sel?.caret;
    this.sel = p.selection?.notes ?? null;
    this.editing = !!p.selection?.editing?.notes;
    const cause = this.cause ?? "command";
    this.cause = null;
    this.drawOverlay(cause);
    // Typing and dragging keep the caret in view (causes are per send, answers pipelined: any
    // move of the focused notes' caret counts).
    const after = this.sel?.caret;
    if (this.focused && after && (!before || before.x !== after.x || before.y !== after.y)) this.revealCaret();
    // Editing ended from the keyboard (Esc): the keyboard goes back to the slide, as in PowerPoint.
    if (was && !this.editing && this.focused) canvasOf(this.editor)?.focus();
  }

  private setLayout(l: Layout): void {
    this.layout = l;
    this.probe = false;
    this.sizeContent();
    void this.render();
  }

  private sizeContent(): void {
    const l = this.layout;
    const w = (l?.w ?? this.width) * PX_PER_PT;
    const h = (l?.h ?? 0) * PX_PER_PT;
    this.content.style.width = `${Math.max(0, w)}px`;
    this.content.style.height = `${Math.max(0, h)}px`;
  }

  /** Draws the notes when the picture is older than the layout (or at another scale). */
  private async render(): Promise<void> {
    if (this.rendering || this.destroyed || this.width < 1) return;
    const scale = renderScale(this.dpr);
    const want = this.layout ?? (this.probe ? { rev: Number.MAX_SAFE_INTEGER } : null);
    if (!needsRender(this.drawn, want, scale)) return;
    this.rendering = true;
    try {
      const { result, binary } = await (this.editor.client.call as unknown as Call)("notes.render", { doc: this.doc, scale });
      if (this.destroyed) return;
      const w = Number(result.w);
      const h = Number(result.h);
      const rev = Number(result.rev);
      if (binary && w > 0 && h > 0 && binary.byteLength >= w * h * 4) this.paint(binary, w, h, scale);
      this.drawn = { rev, scale };
      if (this.probe && !this.layout) {
        this.layout = { w: this.width, h: h / scale, rev };
        this.sizeContent();
      }
      this.probe = false;
    } catch {
      // No slide (an empty deck) or no width yet: nothing to draw.
      this.clearPicture();
      this.drawn = { rev: want?.rev ?? 0, scale };
      this.probe = false;
    } finally {
      this.rendering = false;
    }
    if (needsRender(this.drawn, this.layout, renderScale(this.dpr))) void this.render();
  }

  private paint(px: Uint8Array, w: number, h: number, scale: number): void {
    const c = this.picture;
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(px.buffer as ArrayBuffer, px.byteOffset, w * h * 4), w, h), 0, 0);
    c.style.width = `${(w / scale) * PX_PER_PT}px`;
    c.style.height = `${(h / scale) * PX_PER_PT}px`;
  }

  private clearPicture(): void {
    this.picture.width = this.picture.height = 0;
  }

  // ── the pane's width ────────────────────────────────────────────────
  private resized(now = false): void {
    if (this.destroyed) return;
    const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
    if (dpr !== this.dpr) {
      this.dpr = dpr;
      void this.render();
    }
    window.clearTimeout(this.resizeTimer);
    const go = () => this.sendWidth();
    if (now || this.width < 1) go();
    else this.resizeTimer = window.setTimeout(go, RESIZE_MS);
    this.placeSink();
  }

  private sendWidth(): void {
    const cs = getComputedStyle(this.paper);
    const px = this.paper.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    if (px <= 0) return;
    const width = textWidthPt(px);
    const ink = inkOf(this.paper);
    if (Math.abs(width - this.width) < 0.25 && ink === this.ink) return;
    this.width = width;
    this.ink = ink;
    if (!this.layout) this.sizeContent();
    const doc = this.doc;
    this.send({
      kind: "command",
      send: () => (this.editor.client.run as unknown as Run)("notes.view", ink ? { doc, width, ink } : { doc, width }),
      patchOf: (r) => r.patch as KitPatch | undefined,
      then: (r) => {
        const p = r.patch as Patch | undefined;
        if (!p?.notesLayout && !(this.layout && Math.abs(this.layout.w - width) < 0.01)) {
          this.layout = null;
          this.probe = true;
          void this.render();
        }
      },
      failed: () => {
        this.width = 0;
        this.ink = "";
      },
    });
  }

  /** Key's theme changes (its own choice, or the system's when it follows it): the notes are drawn
   *  again in the new ink. */
  private watchTheme(): void {
    const changed = () => {
      if (this.destroyed || this.width < 1) return;
      // The new tokens apply after this task (the attribute's style recalculation).
      requestAnimationFrame(() => !this.destroyed && this.sendWidth());
    };
    const observer = new MutationObserver(changed);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
    media?.addEventListener?.("change", changed);
    this.unsubs.push(() => {
      observer.disconnect();
      media?.removeEventListener?.("change", changed);
    });
  }

  private watchDpr(): void {
    if (typeof matchMedia !== "function") return;
    this.dprQuery?.removeEventListener?.("change", this.onDprChange);
    this.dprQuery = matchMedia(`(resolution: ${this.dpr}dppx)`);
    this.dprQuery.addEventListener?.("change", this.onDprChange, { once: true });
  }

  private onDprChange = () => {
    if (this.destroyed) return;
    this.resized(true);
    this.watchDpr();
  };

  // ── drawing over the picture ────────────────────────────────────────
  /** Notes text empty (`deck.notes`): the prompt shows until the notes are edited. */
  setEmpty(empty: boolean): void {
    this.empty = empty;
    this.drawOverlay("view");
  }

  private drawOverlay(cause: CaretCause): void {
    const k = PX_PER_PT;
    const sel = this.sel;
    this.prompt.style.display = this.empty && !this.editing ? "" : "none";
    this.root.classList.toggle("is-editing", this.editing);
    const key = JSON.stringify([this.marks.map((m) => [m.id, m.kind, m.lines]), sel?.rects, sel?.composition, this.focused]);
    if (key !== this.overlayKey) {
      this.overlayKey = key;
      const marks: HTMLElement[] = [];
      for (const m of this.marks) {
        for (const [a, b] of m.lines) {
          const d = document.createElement("div");
          d.className = `kpx-notes-squiggle is-${m.kind === "grammar" ? "grammar" : "spelling"}`;
          const x0 = Math.min(a[0], b[0]);
          d.style.transform = `translate(${x0 * k}px, ${((a[1] + b[1]) / 2) * k - 1}px)`;
          d.style.width = `${Math.abs(b[0] - a[0]) * k}px`;
          marks.push(d);
        }
      }
      this.marksLayer.replaceChildren(...marks);
      this.selLayer.replaceChildren(
        ...(sel && !sel.collapsed ? sel.rects : []).map((r) => {
          const d = document.createElement("div");
          d.className = "kpx-notes-sel";
          d.style.transform = `translate(${r.x * k}px, ${r.y * k}px)`;
          d.style.width = `${r.w * k}px`;
          d.style.height = `${r.h * k}px`;
          return d;
        }),
      );
      this.compLayer.replaceChildren(
        ...(sel?.composition ?? []).map((u) => {
          const d = document.createElement("div");
          d.className = `kpx-notes-comp${u.thick ? " is-thick" : ""}`;
          const x0 = Math.min(u.from[0], u.to[0]);
          d.style.transform = `translate(${x0 * k}px, ${u.from[1] * k}px)`;
          d.style.width = `${Math.abs(u.to[0] - u.from[0]) * k}px`;
          return d;
        }),
      );
    }
    this.drawCaret(cause);
    this.placeSink();
  }

  private drawCaret(cause: CaretCause): void {
    const c = this.sel?.caret;
    const show = this.focused && this.editing && !!this.sel?.collapsed && !!c;
    const viewport = this.viewport();
    if (!show || !c) {
      this.caret.set(null, cause, viewport);
      return;
    }
    const d = this.dpr;
    const w = Math.max(1, Math.round(d)) / d;
    const x = Math.round((c.x * PX_PER_PT - w / 2) * d) / d;
    const y = Math.round(c.y * PX_PER_PT * d) / d;
    this.caret.set({ x, y, h: Math.round(c.h * PX_PER_PT * d) / d, w, slant: 0 }, cause, viewport);
    // The colour of text typed there (document content), else the paper's ink.
    this.caret.el.style.background = c.color && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "";
  }

  /** The visible part of the text in its own px. */
  private viewport() {
    const o = this.origin();
    return { left: this.scroller.scrollLeft - o.x, top: this.scroller.scrollTop - o.y, width: this.scroller.clientWidth, height: this.scroller.clientHeight };
  }

  private placeSink(): void {
    if (this.sel?.caret) this.sink.place();
  }

  private revealCaret(): void {
    const c = this.sel?.caret;
    if (!c) return;
    const o = this.origin();
    const top = scrollToShow(this.scroller.scrollTop, this.scroller.clientHeight, o.y + c.y * PX_PER_PT, c.h * PX_PER_PT);
    if (top !== null) this.scroller.scrollTop = top;
  }

  // ── pointer ─────────────────────────────────────────────────────────
  private at(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = this.content.getBoundingClientRect();
    return toNotesPt(e.clientX, e.clientY, r, this.layout?.w ?? this.width);
  }

  private pointerArgs(e: PointerEvent) {
    const at = this.at(e);
    return { doc: this.doc, page: this.editor.deck.current, x: at.x, y: at.y, mods: modsOf(e), story: "notes" as const };
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button === 1) return;
    // The scroll bar is the pane's, not the text's.
    if (e.target === this.scroller && e.offsetX >= this.scroller.clientWidth) return;
    this.editor.closeContextMenu();
    this.focus();
    if (this.width < 1) return;
    this.clicks = nextClicks(this.clicks, performance.now(), e.clientX, e.clientY, e.button);
    const button = (e.button === 2 ? 2 : 0) as 0 | 2;
    const args = this.pointerArgs(e);
    // A right click in the selection keeps it (the menu acts on it).
    if (button === 2 && this.sel && !this.sel.collapsed && inRects(this.sel.rects, args.x, args.y)) {
      this.pressed = null;
      return;
    }
    if (button === 0) this.scroller.setPointerCapture(e.pointerId);
    this.pressed = { id: e.pointerId, button, down: true };
    const clicks = this.clicks.count;
    this.setCause("pointer");
    this.send({
      kind: "down",
      send: () => (this.editor.client.run as unknown as Run)("pointer.down", { ...args, clicks, button }),
      patchOf: (r) => r.patch as KitPatch | undefined,
      then: (r) => this.setCursor(r.cursor),
      failed: () => {},
    });
  };

  private onPointerMove = (e: PointerEvent) => {
    const p = this.pressed;
    if (!p || p.id !== e.pointerId || p.button !== 0 || !(e.buttons & 1)) return;
    const box = this.scroller.getBoundingClientRect();
    if (e.clientY > box.bottom - AUTOSCROLL_EDGE) this.scroller.scrollTop += Math.min(24, e.clientY - box.bottom + AUTOSCROLL_EDGE);
    else if (e.clientY < box.top + AUTOSCROLL_EDGE) this.scroller.scrollTop -= Math.min(24, box.top + AUTOSCROLL_EDGE - e.clientY);
    const args = this.pointerArgs(e);
    this.send({
      kind: "move",
      send: () => (this.editor.client.run as unknown as Run)("pointer.move", { ...args, buttons: e.buttons }),
      patchOf: (r) => r.patch as KitPatch | undefined,
      then: (r) => this.setCursor(r.cursor),
      failed: () => {},
    });
  };

  private onPointerUp = (e: PointerEvent) => {
    const p = this.pressed;
    if (!p || p.id !== e.pointerId) return;
    this.pressed = null;
    if (this.scroller.hasPointerCapture(e.pointerId)) this.scroller.releasePointerCapture(e.pointerId);
    if (e.type === "pointercancel" && p.button === 0) return;
    const args = this.pointerArgs(e);
    this.setCause("pointer");
    this.send({
      kind: "up",
      send: () => (this.editor.client.run as unknown as Run)("pointer.up", args),
      patchOf: (r) => r.patch as KitPatch | undefined,
      then: (r) => this.setCursor(r.cursor),
      failed: () => {},
    });
  };

  private setCursor(cursor: unknown): void {
    if (typeof cursor === "string") this.paper.style.cursor = cursor === "text" || cursor === "default" ? "" : cursor;
  }

  /** The slide's context menu (`editor.openContextMenu`), after the right button's press has
   *  placed the caret; over a squiggle, `hover` is the mark (`NotesProofingHover`). */
  private onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const at = this.at(e);
    const mark = markAt(this.marks, at.x, at.y);
    const hover: NotesProofingHover | null = mark ? { kind: "proofing", mark, notes: true, rect: markRect(mark, this.editor.deck.current) } : null;
    this.send({
      kind: "command",
      send: async () => undefined,
      then: () => this.editor.openContextMenu({ clientX: e.clientX, clientY: e.clientY, hover: hover as unknown as Hover | null, at: null }),
    });
  };

  // ── keys ────────────────────────────────────────────────────────────
  private onKeyCapture = (e: KeyboardEvent) => {
    if ((e.key === "PageDown" || e.key === "PageUp") && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.stopPropagation();
      e.preventDefault();
      const page = Math.max(16, this.scroller.clientHeight - 16);
      this.scroller.scrollTop += e.key === "PageDown" ? page : -page;
    }
  };

  destroy(): void {
    this.destroyed = true;
    window.clearTimeout(this.resizeTimer);
    this.observer.disconnect();
    for (const u of this.unsubs) u();
    this.unsubs = [];
    this.ownQueue.close();
    // A media query's listener would keep the closed story (and its layers) alive.
    this.dprQuery?.removeEventListener?.("change", this.onDprChange);
    this.dprQuery = null;
    this.root.removeEventListener("keydown", this.onKeyCapture, true);
    this.sink.destroy();
    this.caret.destroy();
    this.root.replaceChildren();
    this.root.classList.remove("kpx-notes-body", "is-focused", "is-editing");
  }
}
