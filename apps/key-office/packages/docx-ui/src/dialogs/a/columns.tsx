// Layout › Columns › More Columns…: presets, number of columns, width and spacing (each column's
// when unequal), Line between, Apply to, and a page preview. OK runs `layout.columns`.
import { useEffect, useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { arr, bool, Check, Columns, Field, MeasureInput, NumberInput, num, obj, query, Section, Segmented, Select, Sheet } from "../shared";

type Apply = "section" | "document" | "forward" | "selection";
type Preset = "one" | "two" | "three" | "left" | "right" | null;

interface ColumnsState {
  count: number;
  space: number;
  /** [width, space after] per column when unequal. */
  widths: [number, number][];
  equal: boolean;
  separator: boolean;
  apply: Apply;
  preset: Preset;
}

const APPLY_LABELS: Record<Apply, string> = { section: "This section", document: "Whole document", forward: "This point forward", selection: "Selected text" };

export function equalWidths(count: number, space: number, textWidth: number): [number, number][] {
  const w = Math.max(36, (textWidth - space * (count - 1)) / count);
  return Array.from({ length: count }, (_, i) => [w, i < count - 1 ? space : 0]);
}

/** `layout.columns` params (the egui `columns_params`, rounded to 0.01 pt). */
export function columnsParams(c: ColumnsState): Record<string, unknown> {
  const r = (x: number) => Math.round(x * 100) / 100;
  const m: Record<string, unknown> = {};
  if (c.preset === "left" || c.preset === "right") m.preset = c.preset;
  if (!c.equal && c.widths.length > 1 && !m.preset) m.widths = c.widths.map(([w, s]) => [r(w), r(s)]);
  else {
    m.count = c.count;
    m.space = r(c.space);
  }
  m.separator = c.separator;
  m.apply = c.apply;
  return m;
}

const ColumnsDialog: DialogComponent = ({ editor, close }) => {
  const [textWidth, setTextWidth] = useState(468);
  const [page, setPage] = useState({ w: 612, h: 792 });
  const [choices, setChoices] = useState<Apply[]>(["document", "forward"]);
  const [c, setC] = useState<ColumnsState>({ count: 1, space: 36, widths: [], equal: true, separator: false, apply: "document", preset: null });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    query(editor, "page.setup")
      .then((v) => {
        const s = obj(v);
        const col = obj(s.columns);
        const count = Math.min(12, Math.max(1, num(col.count, 1)!));
        const widths = arr(col.widths).map((p) => arr(p).map((x) => Number(x) || 0) as [number, number]);
        const unequal = widths.length === count && count > 1;
        const m = obj(s.margins);
        const w = num(s.width, 612)!;
        const tw = num(s.textWidth) ?? w - (num(m.left, 72)! + num(m.right, 72)! + num(m.gutter, 0)!);
        const sections = num(s.sections, 1)! > 1;
        const selection = bool(s.selectionSectionable);
        const list: Apply[] = [...(sections ? ["section" as Apply] : []), "document", "forward", ...(selection ? ["selection" as Apply] : [])];
        setTextWidth(tw);
        setPage({ w, h: num(s.height, 792)! });
        setChoices(list);
        setC({
          count,
          space: Math.max(0, num(col.space, 36)!),
          widths: unequal ? widths : [],
          equal: !unequal,
          separator: bool(col.separator),
          apply: selection ? "selection" : sections ? "section" : "document",
          preset: null,
        });
      })
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, [editor]);

  const rows: [number, number][] = c.equal || c.widths.length !== c.count ? equalWidths(c.count, c.space, textWidth) : c.widths;
  const set = (patch: Partial<ColumnsState>) => setC((x) => ({ ...x, preset: null, ...patch }));
  const setCount = (n: number) => {
    const count = Math.min(12, Math.max(1, Math.round(n)));
    set({ count, widths: c.equal ? [] : equalWidths(count, c.space, textWidth), equal: c.equal || count === 1 });
  };
  const preset = (p: Exclude<Preset, null>) => {
    if (p === "left" || p === "right") {
      const avail = textWidth - c.space;
      const narrow = avail / 3;
      const widths: [number, number][] = p === "left" ? [[narrow, c.space], [avail - narrow, 0]] : [[avail - narrow, c.space], [narrow, 0]];
      setC({ ...c, count: 2, widths, equal: false, preset: p });
    } else setC({ ...c, count: p === "one" ? 1 : p === "two" ? 2 : 3, widths: [], equal: true, preset: p });
  };
  const current: Preset = c.preset ?? (c.equal ? (c.count === 1 ? "one" : c.count === 2 ? "two" : c.count === 3 ? "three" : null) : null);
  // Editing one column's width or spacing in unequal columns: the last column takes up the difference.
  const editRow = (i: number, which: 0 | 1, v: number | null) => {
    if (v === null) return;
    const next = rows.map((r) => [...r] as [number, number]);
    next[i][which] = Math.max(which === 0 ? 36 : 0, v);
    const used = next.reduce((s, [w, sp], k) => s + w + (k < next.length - 1 ? sp : 0), 0);
    const last = next.length - 1;
    if (last > i || which === 1) next[last][0] = Math.max(36, next[last][0] + (textWidth - used));
    set({ widths: next });
  };

  return (
    <Sheet
      title="Columns"
      width={600}
      onOk={async () => {
        await editor.run("layout.columns", columnsParams({ ...c, widths: rows }));
        close();
      }}
      okDisabled={!loaded}
      close={close}
      name="columns"
    >
      <Section title="Presets" plain>
        <Segmented<Exclude<Preset, null>>
          value={current}
          label="Presets"
          options={[
            ["one", "One"],
            ["two", "Two"],
            ["three", "Three"],
            ["left", "Left"],
            ["right", "Right"],
          ]}
          onChange={preset}
        />
      </Section>
      <Columns template="1fr 150px">
        <div>
          <Section title="Width and spacing" aside={<span className="kdx-inline">Number of columns: <NumberInput value={c.count} min={1} max={12} step={1} decimals={0} width={64} onChange={(n) => n !== null && setCount(n)} label="Number of columns" /></span>}>
            <div className="kdx-col-table">
              <span>Col #</span>
              <span>Width</span>
              <span>Spacing</span>
              {rows.map(([w, s], i) => {
                const locked = c.equal && i > 0;
                return (
                  <div key={i} className="kdx-col-row">
                    <span>{i + 1}:</span>
                    <MeasureInput
                      value={w}
                      disabled={locked}
                      min={36}
                      max={textWidth}
                      label={`Column ${i + 1} width`}
                      onChange={(v) => (c.equal ? v !== null && set({ space: c.count > 1 ? Math.max(0, (textWidth - v * c.count) / (c.count - 1)) : c.space }) : editRow(i, 0, v))}
                    />
                    {i < rows.length - 1 ? (
                      <MeasureInput value={s} disabled={locked} min={0} max={textWidth} label={`Spacing after column ${i + 1}`} onChange={(v) => (c.equal ? v !== null && set({ space: v }) : editRow(i, 1, v))} />
                    ) : (
                      <span />
                    )}
                  </div>
                );
              })}
            </div>
          </Section>
          <div className="kdx-stack" style={{ marginTop: 10 }}>
            <Check checked={c.equal} disabled={c.count < 2} onChange={(equal) => set({ equal, widths: equal ? [] : equalWidths(c.count, c.space, textWidth) })} label="Equal column width" />
            <Check checked={c.separator} disabled={c.count < 2} onChange={(separator) => setC({ ...c, separator })} label="Line between" />
            <Field label="Apply to:">
              <Select value={c.apply} options={choices.map((a) => [a, APPLY_LABELS[a]] as [Apply, string])} onChange={(apply) => setC({ ...c, apply })} />
            </Field>
          </div>
        </div>
        <Section title="Preview" plain>
          <div className="kdx-preview-page">
            {(() => {
                const s = Math.min(120 / page.w, 156 / page.h);
                let x = (page.w - textWidth) / 2;
                const cols = rows.map(([w, sp], i) => {
                  const el = (
                    <div key={i} className="kdx-page-col" style={{ left: x * s, width: Math.max(1, w * s), top: 72 * s, bottom: 72 * s }}>
                      {c.separator && i > 0 && <span className="kdx-page-rule" style={{ left: (-rows[i - 1][1] / 2) * s }} />}
                    </div>
                  );
                  x += w + sp;
                  return el;
                });
                return <div className="kdx-sheetpage" style={{ width: page.w * s, height: page.h * s }}>{cols}</div>;
              })()}
          </div>
        </Section>
      </Columns>
    </Sheet>
  );
};

registerDialog("columns", ColumnsDialog);
