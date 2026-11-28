// File › Print (egui print_page.rs, print_page/preview.rs, printing.rs): settings beside a preview
// of the sheets. Key has no printer spooler of its own here: Print runs `ui.print` when a part
// registers it, else it writes the chosen pages to a PDF to print from any viewer.
import { useEffect, useMemo, useRef, useState } from "react";
import type { EditorController } from "../state/editor";
import { useEditorState } from "../state/editor";
import { Btn, Check, Choice, engine, NumField, Section, TextField } from "../dialogs/b/kit";
import { ErrorLine, fileName, hasUi, Icon, Page, stemOf, useAction } from "./shared";

export interface PrintSettings {
  range: "all" | "current" | "selection" | "custom";
  pages: string;
  parity: "all" | "odd" | "even";
  copies: number;
  collate: boolean;
  orientation: "auto" | "portrait" | "landscape";
  paper: string;
  pagesPerSheet: string;
}
const DEFAULTS: PrintSettings = { range: "all", pages: "", parity: "all", copies: 1, collate: true, orientation: "auto", paper: "none", pagesPerSheet: "1" };
// Kept for the editor's lifetime, as egui keeps `app.print.settings`.
let remembered: PrintSettings = { ...DEFAULTS };

export function printParams(s: PrintSettings): Record<string, unknown> {
  const v: Record<string, unknown> = {
    range: s.range,
    parity: s.parity,
    copies: s.copies,
    collate: s.collate,
    orientation: s.orientation,
    pagesPerSheet: /^\d+$/.test(s.pagesPerSheet) ? Number(s.pagesPerSheet) : s.pagesPerSheet,
  };
  if (s.range === "custom") v.pages = s.pages;
  if (s.paper !== "none") v.paper = s.paper;
  return v;
}

const RANGES = [
  { value: "all", label: "All pages" },
  { value: "current", label: "Current page" },
  { value: "selection", label: "Selected pages" },
  { value: "custom", label: "Custom range" },
] as const;
const PARITIES = [
  { value: "all", label: "All pages in the range" },
  { value: "odd", label: "Odd pages only" },
  { value: "even", label: "Even pages only" },
] as const;
const ORIENTATIONS = [
  { value: "auto", label: "Auto orientation" },
  { value: "portrait", label: "Portrait" },
  { value: "landscape", label: "Landscape" },
] as const;
const PER_SHEET = ["1", "2", "4", "6", "9", "16"].map((v) => ({ value: v, label: v === "1" ? "1 page per sheet" : `${v} pages per sheet` })).concat([
  { value: "booklet", label: "Booklet (left binding)" },
  { value: "bookletReverse", label: "Booklet (right binding)" },
]);
const PAPERS = ["Letter", "Legal", "Executive", "A3", "A4", "A5", "B4 (JIS)", "B5 (JIS)", "Tabloid", "Statement", "Envelope #10", "Envelope DL"];

/** The 0-based pages a setting prints, or an error (egui uses the engine's print::plan; same rules). */
export function planPages(s: PrintSettings, total: number, current: number[]): { pages: number[] } | { error: string } {
  let pages: number[] = [];
  if (s.range === "all") pages = [...Array(total).keys()];
  else if (s.range === "current" || s.range === "selection") pages = current.length ? [...new Set(current)].sort((a, b) => a - b) : [0];
  else {
    const spec = s.pages.trim();
    if (!spec) return { error: "Type the pages to print, like 1-3, 5." };
    for (const part of spec.split(/[,;]/)) {
      const p = part.trim();
      if (!p) continue;
      const m = p.match(/^(\d+)\s*(?:[-–]\s*(\d*))?$/);
      if (!m) return { error: `“${p}” isn't a page or a range of pages.` };
      const a = Number(m[1]);
      const b = m[2] === undefined ? a : m[2] === "" ? total : Number(m[2]);
      if (a < 1 || a > total || b < a) return { error: `The document has ${total} pages: ${p} is outside them.` };
      for (let i = a; i <= Math.min(b, total); i++) pages.push(i - 1);
    }
  }
  if (s.parity === "odd") pages = pages.filter((p) => p % 2 === 0);
  if (s.parity === "even") pages = pages.filter((p) => p % 2 === 1);
  if (!pages.length) return { error: "No pages in this range." };
  return { pages };
}

const GRID: Record<string, [number, number]> = { "1": [1, 1], "2": [2, 1], "4": [2, 2], "6": [3, 2], "9": [3, 3], "16": [4, 4], booklet: [2, 1], bookletReverse: [2, 1] };

/** A page thumbnail from the host (`render.thumb`, straight RGBA8). */
function Thumb({ editor, page, maxW, maxH, rev }: { editor: EditorController; page: number; maxW: number; maxH: number; rev: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    let live = true;
    const dpr = window.devicePixelRatio || 1;
    editor.client
      .call("render.thumb", { doc: editor.state.doc, page, maxW: Math.round(maxW * dpr), maxH: Math.round(maxH * dpr) })
      .then(({ result, binary }) => {
        const canvas = ref.current;
        if (!live || !canvas || !binary || binary.length < result.w * result.h * 4) return;
        canvas.width = result.w;
        canvas.height = result.h;
        const data = new Uint8ClampedArray(binary.buffer, binary.byteOffset, result.w * result.h * 4);
        canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(data), result.w, result.h), 0, 0);
        setSize({ w: result.w / dpr, h: result.h / dpr });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [editor, page, maxW, maxH, rev]);
  return <canvas ref={ref} style={size ? { width: size.w, height: size.h } : { width: maxW * 0.77, height: maxH }} aria-label={`Page ${page + 1}`} />;
}

function Preview({ editor, pages, perSheet }: { editor: EditorController; pages: number[]; perSheet: string }) {
  const sizes = useEditorState((s) => s.pages);
  const rev = useEditorState((s) => s.rev);
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 600, h: 700 });
  const [zoom, setZoom] = useState(1);
  const [sheet, setSheet] = useState(0);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width - 48, h: e.contentRect.height - 48 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [cols, rows] = GRID[perSheet] ?? [1, 1];
  const per = cols * rows;
  // Booklets print in folded order; the preview shows the chosen pages in reading order, two up.
  const sheets = Math.max(1, Math.ceil(pages.length / per));
  useEffect(() => setSheet((s) => Math.min(s, sheets - 1)), [sheets]);
  const on = pages.slice(sheet * per, sheet * per + per);
  const first = sizes[on[0] ?? 0] ?? { w: 612, h: 792 };
  // The sheet: one page, or a landscape/portrait sheet holding the grid.
  const sheetAspect = per === 1 ? first.w / first.h : (cols * first.w) / (rows * first.h);
  const fitW = Math.min(box.w, box.h * sheetAspect) * zoom;
  const fitH = fitW / sheetAspect;
  const cellW = per === 1 ? fitW : (fitW * 0.92) / cols;
  const cellH = per === 1 ? fitH : (fitH * 0.92) / rows;
  return (
    <div className="kbs-preview" aria-label="Print preview">
      <div className="kbs-preview-stage" ref={stage}>
        <div className="kbs-preview-sheet" style={{ width: fitW, height: fitH }}>
          {per === 1 ? (
            on[0] != null && <Thumb editor={editor} page={on[0]} maxW={fitW} maxH={fitH} rev={rev} />
          ) : (
            <div className="kbs-preview-grid" style={{ width: fitW, height: fitH, gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
              {on.map((p) => (
                <div key={p} style={{ display: "grid", placeItems: "center", minWidth: 0, minHeight: 0, boxShadow: "0 0 0 0.5px var(--kbs-paper-line)" }}>
                  <Thumb editor={editor} page={p} maxW={cellW} maxH={cellH} rev={rev} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="kbs-preview-bar">
        <button type="button" aria-label="Previous sheet" disabled={sheet <= 0} onClick={() => setSheet(sheet - 1)}>
          <Icon name="back" size={14} />
        </button>
        <input
          aria-label="Sheet"
          value={sheet + 1}
          onChange={(e) => {
            const n = parseInt(e.target.value, 10);
            if (n >= 1 && n <= sheets) setSheet(n - 1);
          }}
        />
        <span>of {sheets}</span>
        <button type="button" aria-label="Next sheet" disabled={sheet >= sheets - 1} onClick={() => setSheet(sheet + 1)}>
          <span style={{ display: "inline-flex", transform: "scaleX(-1)" }}><Icon name="back" size={14} /></span>
        </button>
        <span className="kbs-zoom">
          <input type="range" min={0.3} max={2.5} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Preview zoom" />
          <button type="button" aria-label="Fit" title="Fit to window" onClick={() => setZoom(1)} style={{ width: "auto", padding: "0 6px", fontSize: 11.5 }}>
            {Math.round(zoom * 100)}%
          </button>
        </span>
      </div>
    </div>
  );
}

export function PrintPage({ editor, leave }: { editor: EditorController; leave: () => void }) {
  const [s, setS] = useState<PrintSettings>(remembered);
  const set = (patch: Partial<PrintSettings>) =>
    setS((old) => {
      const next = { ...old, ...patch };
      remembered = next;
      return next;
    });
  const total = useEditorState((st) => st.pages.length);
  const selection = useEditorState((st) => st.selection);
  const title = useEditorState((st) => st.title);
  const markup = useEditorState((st) => st.commands["file.printMarkup"]?.checked ?? false);
  const current = useMemo(() => {
    if (s.range === "selection" && selection.rects.length) return selection.rects.map((r) => r.page);
    return [selection.caret?.page ?? 0];
  }, [s.range, selection]);
  const plan = planPages(s, total, current);
  const { busy, error, act } = useAction();
  const canSpool = hasUi("ui.print");
  const savePdf = () =>
    act("pdf", async () => {
      const files = editor.host.files;
      if (!files) throw new Error("Saving needs Key's file dialogs.");
      const path = await files.save({ defaultPath: `${stemOf(title)}.pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] });
      if (!path) return;
      await engine(editor, "file.printPdf", { path, ...printParams(s) });
      editor.host.notify?.(`Saved ${fileName(path)}: open it to print.`, "info");
    });
  const print = () =>
    act("print", async () => {
      if (canSpool) {
        await editor.run("ui.print", printParams(s));
        leave();
      } else await savePdf();
    });
  // Enter prints while the Print page shows (egui BackstagePageCommand::Print).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest("input, select, textarea, button")) return;
      if ("pages" in plan) void print();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const twoUp = s.pagesPerSheet === "2" || s.pagesPerSheet.startsWith("booklet");
  return (
    <Page title="Print" wide>
      <div className="kbs-print">
        <div className="kbs-print-settings">
          <div className="kbs-print-go">
            <Btn variant="primary" disabled={!!busy || !("pages" in plan)} onClick={() => void print()} data-autofocus>
              <Icon name="print" size={15} /> Print
            </Btn>
            <span className="kbs-muted" style={{ fontSize: 12 }}>
              {canSpool ? "Opens the system print dialog." : "Saves a PDF of these pages to print from any viewer."}
            </span>
          </div>
          <ErrorLine error={error} />
          <Section title="Copies">
            <div className="kbs-field kdxb-inline">
              <NumField value={s.copies} onChange={(v) => set({ copies: Math.max(1, Math.min(999, Math.round(v))) })} min={1} max={999} digits={0} width={56} />
              {s.copies > 1 && <Check checked={s.collate} onChange={(collate) => set({ collate })} label="Collated" />}
            </div>
          </Section>
          <Section title="Pages">
            <div className="kbs-field">
              <Choice value={s.range} options={[...RANGES]} onChange={(range) => set({ range })} />
            </div>
            {s.range === "custom" && (
              <div className="kbs-field">
                <TextField value={s.pages} onChange={(pages) => set({ pages: pages.slice(0, 500) })} placeholder="Pages like 1-3, 5" aria-label="Pages" />
              </div>
            )}
            <div className="kbs-field">
              <Choice value={s.parity} options={[...PARITIES]} onChange={(parity) => set({ parity })} />
            </div>
          </Section>
          <Section title="Layout">
            <div className="kbs-field">
              {twoUp ? <span className="kbs-muted">Landscape</span> : <Choice value={s.orientation} options={[...ORIENTATIONS]} onChange={(orientation) => set({ orientation })} />}
            </div>
            <div className="kbs-field">
              <Choice value={s.pagesPerSheet} options={PER_SHEET} onChange={(pagesPerSheet) => set({ pagesPerSheet })} />
            </div>
            <div className="kbs-field">
              <span className="kbs-stack-label">Scale to paper size</span>
              <Choice value={s.paper} options={[{ value: "none", label: "No Scaling" }, ...PAPERS.map((p) => ({ value: p, label: p }))]} onChange={(paper) => set({ paper })} />
            </div>
          </Section>
          {s.pagesPerSheet.startsWith("booklet") && <span className="kdxb-note">Booklets: duplex on the short edge. Blank pages are added at the end.</span>}
          <Section>
            <div className="kbs-field">
              <Check checked={!!markup} onChange={(value) => void engine(editor, "file.printMarkup", { value })} label="Print Markup" />
              <span className="kdxb-note">Comments beside each page and tracked changes.</span>
            </div>
          </Section>
          <p className="kbs-print-summary" data-bad={"error" in plan || undefined}>
            {"error" in plan ? plan.error : `${plan.pages.length} of ${total} pages will print`}
          </p>
          {canSpool && (
            <div className="kbs-more">
              <Btn size="small" disabled={!!busy || !("pages" in plan)} onClick={() => void savePdf()}>Save These Pages as PDF…</Btn>
            </div>
          )}
        </div>
        <Preview editor={editor} pages={"pages" in plan ? plan.pages : []} perSheet={s.pagesPerSheet} />
      </div>
    </Page>
  );
}
