// A tiny in-browser stand-in for key-office-host, for layout work when no host binary is running:
// plain paragraphs, one font, Letter pages, a caret and a range selection, tiles drawn with
// canvas text. It speaks the real protocol (Transport), so the canvas can't tell the difference.
import type { Transport } from "@key/office-kit/engine/client";
import type { CommandInfo, HostEvent, PageRect, Patch, ViewState } from "../src/engine/protocol";

const PAGE = { w: 612, h: 792 };
const MARGIN = { top: 72, bottom: 72, left: 90, right: 90 };
const FONT_PT = 12;
const LINE = 17;
const FONT = (px: number) => `${px}px "Times New Roman", Times, serif`;

interface Pos {
  p: number;
  i: number;
}
interface Line {
  p: number;
  start: number;
  end: number;
  page: number;
  y: number;
}

const LOREM =
  "Research writing benefits from a fast editor. The caret should follow every keystroke at once, pages should scroll like paper, and zooming should never stall. This paragraph is sample text from the mock host so the canvas can be laid out before the real engine runs.";

const COMMANDS: CommandInfo[] = [
  { id: "font.bold", label: "Bold", location: "Home › Font", shortcut: "Mod+B", params: "", mutates: true },
  { id: "font.italic", label: "Italic", location: "Home › Font", shortcut: "Mod+I", params: "", mutates: true },
  { id: "edit.undo", label: "Undo", location: "", shortcut: "Mod+Z", params: "", mutates: true },
  { id: "edit.selectAll", label: "Select All", location: "Home › Editing", shortcut: "Mod+A", params: "", mutates: false },
  { id: "view.zoom", label: "Zoom", location: "View › Zoom", shortcut: "", params: '{"value": number}', mutates: false },
  { id: "view.zoomIn", label: "Zoom In", location: "View › Zoom", shortcut: "Mod+=", params: "", mutates: false },
  { id: "view.zoomOut", label: "Zoom Out", location: "View › Zoom", shortcut: "Mod+-", params: "", mutates: false },
  { id: "view.onePage", label: "One Page", location: "View › Zoom", shortcut: "", params: "", mutates: false },
  { id: "view.pageWidth", label: "Page Width", location: "View › Zoom", shortcut: "", params: "", mutates: false },
  { id: "view.multiplePages", label: "Multiple Pages", location: "View › Zoom", shortcut: "", params: "", mutates: false },
  { id: "view.sideToSide", label: "Side to Side", location: "View › Page Movement", shortcut: "", params: "", mutates: false },
  { id: "view.ruler", label: "Ruler", location: "View › Show", shortcut: "", params: "", mutates: false },
];

export class MockHost implements Transport {
  private paras: string[] = [];
  private caret: Pos = { p: 0, i: 0 };
  private anchor: Pos = { p: 0, i: 0 };
  private lines: Line[] = [];
  private pageCount = 1;
  private rev = 1;
  private dirty = false;
  private view: ViewState = { mode: "print", zoom: 1, showMarks: false, rulers: true, gridlines: false, navigationPane: false, pageMovement: "vertical", extra: { fit: "", singleColumn: false, multiPage: false } };
  private measure: OffscreenCanvasRenderingContext2D;
  private widths = new Map<string, number>();
  private compose: { text: string; at: Pos } | null = null;
  private dragging = false;
  private listeners = new Set<(e: HostEvent) => void>();
  private indents = { left: 0, firstLine: 0, right: 0 };
  /** Artificial host latency, ms (0 = next task). */
  latency = 0;

  constructor() {
    this.measure = new OffscreenCanvas(1, 1).getContext("2d")!;
    this.measure.font = FONT(FONT_PT);
  }

  onEvent(listener: (e: HostEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async invoke(command: string, args: unknown, binary?: Uint8Array): Promise<{ result: unknown; binary?: Uint8Array }> {
    await new Promise((r) => setTimeout(r, this.latency));
    const a = (args ?? {}) as Record<string, unknown>;
    switch (command) {
      case "hello":
        return { result: { version: "mock", engine: "mock" } };
      case "commands.list":
        return { result: COMMANDS };
      case "doc.new":
        return { result: this.load([""], "Document 1") };
      case "doc.open":
      case "doc.openBytes": {
        const name = String(a.path ?? a.name ?? "Sample");
        const pages = Number(new URLSearchParams(location.search).get("mockPages") ?? 30);
        const paras = Array.from({ length: Math.max(1, Math.round(pages * 5.2)) }, (_, k) => `${k + 1}. ${LOREM}`);
        void binary;
        return { result: this.load(paras, name.split("/").pop() ?? name) };
      }
      case "doc.state":
        return { result: this.patch({ all: true }) };
      case "doc.close":
        return { result: {} };
      case "cmd.states":
        return { result: {} };
      case "cmd.preview":
        return { result: { patch: this.patch({}) } };
      case "cmd.run":
        return { result: { value: null, patch: this.run(String(a.id), a.params as Record<string, unknown> | undefined) } };
      case "input.text":
        this.insert(String(a.text));
        return { result: { patch: this.patch({ edit: true }) } };
      case "input.key":
        return { result: this.key(String(a.key), (a.mods ?? {}) as Record<string, boolean>) };
      case "input.compose": {
        this.deleteSelection();
        this.compose = String(a.text) ? { text: String(a.text), at: { ...this.caret } } : null;
        return { result: { patch: this.patch({ edit: true }) } };
      }
      case "input.commitComposition":
        this.compose = null;
        this.insert(String(a.text));
        return { result: { patch: this.patch({ edit: true }) } };
      case "input.copy": {
        const text = this.selectedText();
        if (a.cut) this.deleteSelection();
        return { result: { html: `<p>${text}</p>`, text, patch: this.patch({ edit: !!a.cut }) } };
      }
      case "input.paste":
        this.insert(String(a.text ?? ""));
        return { result: { patch: this.patch({ edit: true }) } };
      case "pointer.down": {
        const at = this.hit(Number(a.page), Number(a.x), Number(a.y));
        const clicks = Number(a.clicks);
        const mods = (a.mods ?? {}) as Record<string, boolean>;
        this.caret = at;
        if (clicks === 2) this.word(at);
        else if (clicks >= 3) {
          this.anchor = { p: at.p, i: 0 };
          this.caret = { p: at.p, i: this.paras[at.p].length };
        } else if (!mods.shift) this.anchor = { ...at };
        this.dragging = Number(a.button) === 0 && clicks === 1;
        return { result: { patch: this.patch({}), cursor: "text", capture: true } };
      }
      case "pointer.move": {
        if (this.dragging && Number(a.buttons)) {
          this.caret = this.hit(Number(a.page), Number(a.x), Number(a.y));
          return { result: { patch: this.patch({}), cursor: "text" } };
        }
        const x = Number(a.x);
        const inText = x >= MARGIN.left - 4 && x <= PAGE.w - MARGIN.right + 4;
        return { result: { cursor: inText ? "text" : "default" } };
      }
      case "pointer.up":
        this.dragging = false;
        return { result: { patch: this.patch({}) } };
      case "render.tile":
        return this.tile(a as { page: number; scale: number; tx: number; ty: number; size: number });
      case "query":
        if (a.name === "ruler") {
          const page = this.lineOf(this.caret)?.page ?? 0;
          return {
            result: {
              page,
              margins: MARGIN,
              column: { x: MARGIN.left, w: PAGE.w - MARGIN.left - MARGIN.right },
              indents: this.indents,
              tabs: [{ pos: 144, align: "left" }],
            },
          };
        }
        throw new Error(`unknown query ${String(a.name)}`);
      default:
        throw new Error(`mock host: ${command} not implemented`);
    }
  }

  // ── model ───────────────────────────────────────────────────────────
  private load(paras: string[], title: string) {
    this.paras = paras;
    this.caret = { p: 0, i: 0 };
    this.anchor = { p: 0, i: 0 };
    this.relayout();
    const patch = this.patch({ all: true });
    return { doc: 1, title, format: "docx", readOnly: false, pages: patch.pages!, patch };
  }

  private w(s: string): number {
    let v = this.widths.get(s);
    if (v === undefined) {
      v = this.measure.measureText(s).width;
      if (this.widths.size < 50000) this.widths.set(s, v);
    }
    return v;
  }

  private relayout(): void {
    const width = PAGE.w - MARGIN.left - MARGIN.right;
    const perPage = Math.floor((PAGE.h - MARGIN.top - MARGIN.bottom) / LINE);
    const lines: Line[] = [];
    this.paras.forEach((text, p) => {
      const t = this.compose && this.compose.at.p === p ? text.slice(0, this.compose.at.i) + this.compose.text + text.slice(this.compose.at.i) : text;
      let start = 0;
      if (!t.length) lines.push({ p, start: 0, end: 0, page: 0, y: 0 });
      while (start < t.length) {
        let end = start;
        let lastSpace = -1;
        let x = 0;
        while (end < t.length) {
          const cw = this.w(t[end]);
          if (x + cw > width) break;
          if (t[end] === " ") lastSpace = end;
          x += cw;
          end++;
        }
        if (end < t.length && lastSpace > start) end = lastSpace + 1;
        if (end === start) end = start + 1;
        lines.push({ p, start, end, page: 0, y: 0 });
        start = end;
      }
    });
    lines.forEach((l, k) => {
      l.page = Math.floor(k / perPage);
      l.y = MARGIN.top + (k % perPage) * LINE;
    });
    this.lines = lines;
    this.pageCount = Math.max(1, (lines[lines.length - 1]?.page ?? 0) + 1);
  }

  private lineOf(pos: Pos): Line | undefined {
    let found: Line | undefined;
    for (const l of this.lines) {
      if (l.p !== pos.p) {
        if (found) break;
        continue;
      }
      found = l;
      if (pos.i < l.end) break;
    }
    return found;
  }

  private xOf(l: Line, i: number): number {
    const t = this.paraText(l.p);
    return MARGIN.left + this.w(t.slice(l.start, Math.min(i, l.end)));
  }

  private paraText(p: number): string {
    const text = this.paras[p];
    return this.compose && this.compose.at.p === p ? text.slice(0, this.compose.at.i) + this.compose.text + text.slice(this.compose.at.i) : text;
  }

  private hit(page: number, x: number, y: number): Pos {
    const onPage = this.lines.filter((l) => l.page === page);
    if (!onPage.length) return { p: this.paras.length - 1, i: this.paras[this.paras.length - 1].length };
    let line = onPage[onPage.length - 1];
    for (const l of onPage) {
      if (y < l.y + LINE) {
        line = l;
        break;
      }
    }
    const t = this.paras[line.p];
    let i = line.start;
    let acc = MARGIN.left;
    while (i < line.end) {
      const cw = this.w(t[i]);
      if (acc + cw / 2 > x) break;
      acc += cw;
      i++;
    }
    if (i === line.end && line.end < t.length && t[line.end - 1] === " ") i = line.end - 1;
    return { p: line.p, i };
  }

  private word(at: Pos): void {
    const t = this.paras[at.p];
    let a = at.i;
    let b = at.i;
    while (a > 0 && /\w/.test(t[a - 1])) a--;
    while (b < t.length && /\w/.test(t[b])) b++;
    this.anchor = { p: at.p, i: a };
    this.caret = { p: at.p, i: b };
  }

  private ordered(): [Pos, Pos] {
    const a = this.anchor;
    const b = this.caret;
    return a.p < b.p || (a.p === b.p && a.i <= b.i) ? [a, b] : [b, a];
  }

  private collapsed(): boolean {
    return this.anchor.p === this.caret.p && this.anchor.i === this.caret.i;
  }

  private selectedText(): string {
    const [s, e] = this.ordered();
    if (s.p === e.p) return this.paras[s.p].slice(s.i, e.i);
    return [this.paras[s.p].slice(s.i), ...this.paras.slice(s.p + 1, e.p), this.paras[e.p].slice(0, e.i)].join("\n");
  }

  private deleteSelection(): boolean {
    if (this.collapsed()) return false;
    const [s, e] = this.ordered();
    const head = this.paras[s.p].slice(0, s.i);
    const tail = this.paras[e.p].slice(e.i);
    this.paras.splice(s.p, e.p - s.p + 1, head + tail);
    this.caret = { ...s };
    this.anchor = { ...s };
    return true;
  }

  private insert(text: string): void {
    this.deleteSelection();
    const parts = text.split(/\r?\n/);
    const { p, i } = this.caret;
    const t = this.paras[p];
    if (parts.length === 1) {
      this.paras[p] = t.slice(0, i) + text + t.slice(i);
      this.caret = { p, i: i + text.length };
    } else {
      const last = parts[parts.length - 1];
      const mid = parts.slice(1, -1);
      this.paras.splice(p, 1, t.slice(0, i) + parts[0], ...mid, last + t.slice(i));
      this.caret = { p: p + parts.length - 1, i: last.length };
    }
    this.anchor = { ...this.caret };
    this.dirty = true;
  }

  private key(key: string, mods: Record<string, boolean>) {
    let edit = false;
    let handled = true;
    const { p, i } = this.caret;
    const move = (to: Pos) => {
      this.caret = to;
      if (!mods.shift) this.anchor = { ...to };
    };
    const word = mods.alt;
    const line = this.lineOf(this.caret);
    switch (key) {
      case "Backspace":
        if (this.deleteSelection()) edit = true;
        else if (i > 0) {
          let k = i - 1;
          if (word) while (k > 0 && this.paras[p][k - 1] !== " ") k--;
          this.paras[p] = this.paras[p].slice(0, k) + this.paras[p].slice(i);
          move({ p, i: k });
          edit = true;
        } else if (p > 0) {
          const prev = this.paras[p - 1].length;
          this.paras[p - 1] += this.paras[p];
          this.paras.splice(p, 1);
          move({ p: p - 1, i: prev });
          edit = true;
        }
        break;
      case "Delete":
        if (this.deleteSelection()) edit = true;
        else if (i < this.paras[p].length) {
          this.paras[p] = this.paras[p].slice(0, i) + this.paras[p].slice(i + 1);
          edit = true;
        } else if (p < this.paras.length - 1) {
          this.paras[p] += this.paras[p + 1];
          this.paras.splice(p + 1, 1);
          edit = true;
        }
        break;
      case "Enter":
        this.insert("\n");
        edit = true;
        break;
      case "Tab":
        this.insert("\t");
        edit = true;
        break;
      case "ArrowLeft":
        if (!mods.shift && !this.collapsed()) move(this.ordered()[0]);
        else if (mods.meta && line) move({ p, i: line.start });
        else if (i > 0) {
          let k = i - 1;
          if (word) while (k > 0 && this.paras[p][k - 1] !== " ") k--;
          move({ p, i: k });
        } else if (p > 0) move({ p: p - 1, i: this.paras[p - 1].length });
        break;
      case "ArrowRight":
        if (!mods.shift && !this.collapsed()) move(this.ordered()[1]);
        else if (mods.meta && line) move({ p, i: line.end });
        else if (i < this.paras[p].length) {
          let k = i + 1;
          if (word) while (k < this.paras[p].length && this.paras[p][k] !== " ") k++;
          move({ p, i: k });
        } else if (p < this.paras.length - 1) move({ p: p + 1, i: 0 });
        break;
      case "ArrowUp":
      case "ArrowDown": {
        if (!line) break;
        if (mods.meta) {
          move(key === "ArrowUp" ? { p: 0, i: 0 } : { p: this.paras.length - 1, i: this.paras[this.paras.length - 1].length });
          break;
        }
        const k = this.lines.indexOf(line) + (key === "ArrowUp" ? -1 : 1);
        const target = this.lines[k];
        if (!target) break;
        const x = this.xOf(line, i);
        move(this.hit(target.page, x, target.y + 1));
        break;
      }
      case "Home":
        if (line) move({ p, i: line.start });
        break;
      case "End":
        if (line) move({ p, i: line.end });
        break;
      case "PageDown":
      case "PageUp": {
        if (!line) break;
        const k = Math.max(0, Math.min(this.lines.length - 1, this.lines.indexOf(line) + (key === "PageUp" ? -38 : 38)));
        const target = this.lines[k];
        move(this.hit(target.page, this.xOf(line, i), target.y + 1));
        break;
      }
      case "a":
        if (mods.meta) {
          this.anchor = { p: 0, i: 0 };
          this.caret = { p: this.paras.length - 1, i: this.paras[this.paras.length - 1].length };
        } else handled = false;
        break;
      default:
        handled = false;
    }
    if (edit) this.dirty = true;
    return { handled, patch: this.patch({ edit, reveal: true }) };
  }

  private run(id: string, params?: Record<string, unknown>): Patch {
    const extra = this.view.extra as Record<string, unknown>;
    const set = (v: Partial<ViewState>, e: Record<string, unknown> = {}) => {
      this.view = { ...this.view, ...v, extra: { ...extra, ...e } };
    };
    switch (id) {
      case "view.zoom":
        set({ zoom: Number(params?.value ?? 100) / 100 }, { fit: "" });
        break;
      case "view.shownZoom":
        this.view = { ...this.view, zoom: Number(params?.value ?? 100) / 100 };
        break;
      case "view.zoomIn":
        set({ zoom: Math.min(5, Math.round(this.view.zoom * 10 + 1) / 10) }, { fit: "" });
        break;
      case "view.zoomOut":
        set({ zoom: Math.max(0.1, Math.round(this.view.zoom * 10 - 1) / 10) }, { fit: "" });
        break;
      case "view.onePage":
        set({ pageMovement: "vertical" }, { fit: "onePage", singleColumn: true, multiPage: false });
        break;
      case "view.pageWidth":
        set({ pageMovement: "vertical" }, { fit: "pageWidth", singleColumn: true, multiPage: false });
        break;
      case "view.multiplePages":
        set({ pageMovement: "vertical" }, { fit: "multiplePages", singleColumn: false, multiPage: true });
        break;
      case "view.sideToSide":
        set({ pageMovement: this.view.pageMovement === "sideToSide" ? "vertical" : "sideToSide" }, { fit: "" });
        break;
      case "view.vertical":
        set({ pageMovement: "vertical" });
        break;
      case "view.ruler":
        set({ rulers: !this.view.rulers });
        break;
      case "para.indents":
        this.indents = { ...this.indents, ...(params as Partial<typeof this.indents>) };
        break;
      case "edit.selectAll":
        this.anchor = { p: 0, i: 0 };
        this.caret = { p: this.paras.length - 1, i: this.paras[this.paras.length - 1].length };
        break;
      default:
        break;
    }
    return this.patch({ view: true });
  }

  // ── patches ─────────────────────────────────────────────────────────
  private patch(o: { all?: boolean; edit?: boolean; reveal?: boolean; view?: boolean }): Patch {
    const before = this.pageCount;
    let changed: number[] | undefined;
    if (o.edit || o.all) {
      const page = this.lineOf(this.caret)?.page ?? 0;
      this.relayout();
      this.rev++;
      changed = [];
      for (let k = Math.max(0, page - 1); k < this.pageCount; k++) changed.push(k);
    }
    const caretLine = this.lineOf(this.compose ? { p: this.compose.at.p, i: this.compose.at.i + this.compose.text.length } : this.caret);
    const ci = this.compose ? this.compose.at.i + this.compose.text.length : this.caret.i;
    const caret = caretLine ? { page: caretLine.page, x: this.xOf(caretLine, ci), y: caretLine.y + 1, h: LINE - 2 } : null;
    const rects: PageRect[] = [];
    if (!this.collapsed()) {
      const [s, e] = this.ordered();
      for (const l of this.lines) {
        if (l.p < s.p || l.p > e.p) continue;
        const a = l.p === s.p ? Math.max(s.i, l.start) : l.start;
        const b = l.p === e.p ? Math.min(e.i, l.end) : l.end;
        if (b < a || (b === a && l.p !== e.p)) continue;
        const x0 = this.xOf(l, a);
        const x1 = b === l.end && l.p !== e.p ? Math.max(this.xOf(l, b), x0 + 4) : this.xOf(l, b);
        if (x1 > x0) rects.push({ page: l.page, x: x0, y: l.y, w: x1 - x0, h: LINE });
      }
    }
    const pages = o.all || before !== this.pageCount ? Array.from({ length: this.pageCount }, () => ({ ...PAGE })) : undefined;
    return {
      doc: 1,
      rev: this.rev,
      dirty: this.dirty,
      pages,
      changedPages: o.all || o.view ? "all" : changed,
      selection: { caret, collapsed: this.collapsed(), rects, text: this.collapsed() ? undefined : this.selectedText().slice(0, 10000) },
      format: { font: "Times New Roman", size: FONT_PT, bold: false, italic: false, underline: "none", strike: false, doubleStrike: false, superscript: false, subscript: false, smallCaps: false, allCaps: false, color: "auto", highlight: null, style: "Normal", align: "left", lineSpacing: 1, list: null },
      reveal: o.reveal && caret ? { page: caret.page, x: caret.x, y: caret.y, w: 1, h: caret.h } : undefined,
      view: o.view || o.all ? this.view : undefined,
      commands: o.all ? { "view.ruler": { enabled: true, checked: this.view.rulers }, "view.zoom": { enabled: true, value: this.view.zoom } } : undefined,
      title: o.all ? undefined : undefined,
    };
  }

  // ── tiles ───────────────────────────────────────────────────────────
  private canvas = new OffscreenCanvas(512, 512);
  private tile(a: { page: number; scale: number; tx: number; ty: number; size: number }) {
    const { page, scale, tx, ty, size } = a;
    const pw = Math.ceil(PAGE.w * scale);
    const ph = Math.ceil(PAGE.h * scale);
    const w = Math.max(0, Math.min(size, pw - tx * size));
    const h = Math.max(0, Math.min(size, ph - ty * size));
    if (!w || !h) return { result: { rev: this.rev, w: 0, h: 0 } };
    if (this.canvas.width !== size) this.canvas = new OffscreenCanvas(size, size);
    const ctx = this.canvas.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.setTransform(scale, 0, 0, scale, -tx * size, -ty * size);
    ctx.fillStyle = "#000";
    ctx.font = FONT(FONT_PT);
    ctx.textBaseline = "alphabetic";
    const y0 = (ty * size) / scale - LINE;
    const y1 = ((ty + 1) * size) / scale + LINE;
    for (const l of this.lines) {
      if (l.page !== page || l.y < y0 || l.y > y1) continue;
      const t = this.paraText(l.p).slice(l.start, l.end);
      ctx.fillText(t, MARGIN.left, l.y + LINE - 4);
      if (this.compose && this.compose.at.p === l.p) {
        const a0 = Math.max(this.compose.at.i, l.start);
        const a1 = Math.min(this.compose.at.i + this.compose.text.length, l.end);
        if (a1 > a0) {
          const x0 = this.xOf(l, a0);
          ctx.fillRect(x0, l.y + LINE - 2, this.xOf(l, a1) - x0, 0.75);
        }
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = FONT(9 * scale);
    ctx.fillStyle = "#888";
    if (ty * size <= ph && (ty + 1) * size >= ph - 40 * scale) ctx.fillText(String(page + 1), PAGE.w * scale * 0.5 - tx * size, (PAGE.h - 36) * scale - ty * size);
    const data = ctx.getImageData(0, 0, w, h).data;
    return { result: { rev: this.rev, w, h }, binary: new Uint8Array(data.buffer) };
  }

  emit(e: HostEvent): void {
    for (const l of this.listeners) l(e);
  }
}
