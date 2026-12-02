// Custom Table of Contents (with Options and the TOC styles) and Table of Figures (egui dialogs_refs/toc.rs).
import { useEffect, useState } from "react";
import type { DialogComponent, EditorController } from "../../../state/editor";
import { Btn, Check, Choice, ListBox, NumField, Row, Section, Sheet, arr, dialog, engine, noSettings, obj, str, useRun } from "../kit";
import { LEADERS, SampleCard, arg, bodyField, captionLabels, has, parseField, type SampleLine } from "./common";

interface TocForm {
  pageNumbers: boolean;
  rightAlign: boolean;
  leader: string;
  hyperlinks: boolean;
  levels: number;
  headingStyles: boolean;
  outlineLevels: boolean;
  tcFields: boolean;
  /** Other paragraph styles with a TOC level (0 = not in the table), by style name. */
  styleLevels: [string, number][];
}

const DEFAULT_TOC = String.raw`TOC \o "1-3" \h \z \u`;

/** The paragraph styles the Options list offers: not hidden, not headings, not TOC styles. */
async function paragraphStyles(editor: EditorController): Promise<string[]> {
  try {
    const list = arr<Record<string, unknown>>(await engine(editor, "styles.list"));
    return list
      .filter((s) => /paragraph|linked/i.test(str(s.kind)) && !s.hidden && !str(s.id).startsWith("Heading") && !str(s.id).startsWith("TOC"))
      .map((s) => str(s.name, str(s.id)));
  } catch {
    return [];
  }
}

async function readToc(editor: EditorController): Promise<TocForm> {
  const found = await bodyField(editor, "TOC");
  const f = found && !has(found.field, "c") ? found.field : parseField(DEFAULT_TOC);
  const range = arg(f, "o")?.match(/(\d+)\s*-\s*(\d+)/);
  const levels = Math.min(9, Math.max(1, range ? Number(range[2]) : 3));
  const listed: [string, number][] = [];
  const t = arg(f, "t");
  if (t) {
    const parts = t.split(",").map((p) => p.trim());
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const n = parseInt(parts[i + 1], 10);
      if (parts[i] && Number.isFinite(n)) listed.push([parts[i], Math.min(9, Math.max(1, n))]);
    }
  }
  const styles = await paragraphStyles(editor);
  const p = arg(f, "p");
  return {
    pageNumbers: !has(f, "n"),
    rightAlign: p == null || p.includes("\t"),
    leader: found?.leader && ["none", "dot", "hyphen", "underscore"].includes(found.leader) ? found.leader : "dot",
    hyperlinks: has(f, "h"),
    levels,
    headingStyles: has(f, "o"),
    outlineLevels: has(f, "u"),
    tcFields: has(f, "f"),
    styleLevels: styles.map((name) => [name, listed.find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1] ?? 0]),
  };
}

function tocParams(f: TocForm) {
  const styleLevels: Record<string, number> = {};
  for (const [n, l] of f.styleLevels) if (l > 0) styleLevels[n] = l;
  return {
    levels: f.levels,
    pageNumbers: f.pageNumbers,
    rightAlign: f.rightAlign,
    tabLeader: f.leader,
    hyperlinks: f.hyperlinks,
    headingStyles: f.headingStyles,
    outlineLevels: f.outlineLevels,
    tcFields: f.tcFields,
    styleLevels,
  };
}

function tocSample(f: TocForm): SampleLine[] {
  return Array.from({ length: Math.min(3, f.levels) }, (_, i) => ({ level: i, text: `Heading ${i + 1}`, page: f.pageNumbers ? String(i * 2 + 1) : "" }));
}

const Toc: DialogComponent = ({ editor, props, close }) => {
  const [form, setForm] = useState<TocForm | null>(null);
  const [child, setChild] = useState<"options" | "styles" | null>(props?.child === "options" ? "options" : null);
  const { run, error } = useRun(editor, close);
  useEffect(() => {
    void readToc(editor).then(setForm);
  }, [editor]);
  if (!form) return <Sheet title="Table of Contents" onCancel={close}><div className="kdxb-loading">Reading the table…</div></Sheet>;
  const set = (p: Partial<TocForm>) => setForm({ ...form, ...p });
  return (
    <>
      <Sheet
        title="Table of Contents"
        onCancel={close}
        onAccept={() => run("references.toc", tocParams(form))}
        error={error}
        start={
          <>
            <Btn onClick={() => setChild("options")}>Options…</Btn>
            <Btn onClick={() => setChild("styles")}>Modify…</Btn>
          </>
        }
      >
        <SampleCard lines={tocSample(form)} right={form.rightAlign} leader={form.pageNumbers && form.rightAlign ? form.leader : "none"} />
        <Section>
          <Row>
            <Check checked={form.pageNumbers} onChange={(v) => set({ pageNumbers: v })} label="Show page numbers" />
          </Row>
          <Row disabled={!form.pageNumbers}>
            <Check checked={form.rightAlign} disabled={!form.pageNumbers} onChange={(v) => set({ rightAlign: v })} label="Right align page numbers" />
          </Row>
          <Row label="Tab leader" disabled={!(form.pageNumbers && form.rightAlign)}>
            <Choice value={form.leader} options={LEADERS} disabled={!(form.pageNumbers && form.rightAlign)} onChange={(v) => set({ leader: v })} />
          </Row>
          <Row>
            <Check checked={form.hyperlinks} onChange={(v) => set({ hyperlinks: v })} label="Use hyperlinks instead of page numbers in web view" />
          </Row>
        </Section>
        <Section title="General">
          <Row label="Show levels">
            <NumField value={form.levels} min={1} max={9} digits={0} width={48} onChange={(v) => set({ levels: Math.round(v) })} />
          </Row>
        </Section>
      </Sheet>
      {child === "options" && (
        <TocOptions
          form={form}
          onCancel={() => setChild(null)}
          onAccept={(o) => {
            set(o);
            setChild(null);
          }}
        />
      )}
      {child === "styles" && <TocStylesSheet editor={editor} onClose={() => setChild(null)} />}
    </>
  );
};

type TocOptionFields = Pick<TocForm, "headingStyles" | "outlineLevels" | "tcFields" | "styleLevels">;

function TocOptions({ form, onCancel, onAccept }: { form: TocForm; onCancel: () => void; onAccept: (o: TocOptionFields) => void }) {
  const [o, setO] = useState<TocOptionFields>({ headingStyles: form.headingStyles, outlineLevels: form.outlineLevels, tcFields: form.tcFields, styleLevels: form.styleLevels });
  return (
    <Sheet title="Table of Contents Options" onCancel={onCancel} onAccept={() => onAccept(o)} start={<Btn onClick={() => setO({ headingStyles: true, outlineLevels: true, tcFields: false, styleLevels: o.styleLevels.map(([n]) => [n, 0]) })}>Reset</Btn>}>
      <Section title="Build table of contents from">
        <Row>
          <Check checked={o.headingStyles} onChange={(v) => setO({ ...o, headingStyles: v })} label={`Heading styles (levels 1–${form.levels})`} />
        </Row>
        <Row>
          <Check checked={o.outlineLevels} onChange={(v) => setO({ ...o, outlineLevels: v })} label="Outline levels" />
        </Row>
        <Row>
          <Check checked={o.tcFields} onChange={(v) => setO({ ...o, tcFields: v })} label="Table entry fields" />
        </Row>
      </Section>
      <Section title="Other styles" note="Give a style a TOC level to list its paragraphs; leave it empty to leave them out.">
        <div className="kdxb-refs-styles-grid">
          {o.styleLevels.length === 0 && <div className="kdxb-list-empty">No other paragraph styles.</div>}
          {o.styleLevels.map(([name, level], i) => (
            <Row key={name} label={name}>
              <input
                className="kdxb-input"
                style={{ width: 44, textAlign: "right" }}
                inputMode="numeric"
                aria-label={`TOC level for ${name}`}
                value={level > 0 ? String(level) : ""}
                onChange={(e) => {
                  const n = parseInt(e.target.value, 10);
                  const next = [...o.styleLevels];
                  next[i] = [name, Number.isFinite(n) ? Math.min(9, Math.max(1, n)) : 0];
                  setO({ ...o, styleLevels: next });
                }}
              />
            </Row>
          ))}
        </div>
      </Section>
    </Sheet>
  );
}

function TocStylesSheet({ editor, onClose }: { editor: EditorController; onClose: () => void }) {
  const [names, setNames] = useState<string[]>(Array.from({ length: 9 }, (_, i) => `TOC ${i + 1}`));
  const [level, setLevel] = useState(1);
  useEffect(() => {
    void engine(editor, "styles.list").then(
      (list) => {
        const styles = arr<Record<string, unknown>>(list);
        setNames(Array.from({ length: 9 }, (_, i) => str(styles.find((s) => s.id === `TOC${i + 1}`)?.name, `TOC ${i + 1}`)));
      },
      () => {},
    );
  }, [editor]);
  const modify = () => editor.openDialog("modifyStyle", { style: `TOC${level}` });
  return (
    <Sheet title="Table of Contents Styles" size="sm" onCancel={onClose} cancelLabel="Close" extra={<Btn variant="primary" onClick={modify}>Modify…</Btn>}>
      <Section title="Styles">
        <ListBox label="Styles" items={names.map((n, i) => ({ key: i + 1, label: n }))} value={level} onChange={setLevel} onActivate={modify} height={230} />
      </Section>
    </Sheet>
  );
}

const TocStyles: DialogComponent = ({ editor, close }) => <TocStylesSheet editor={editor} onClose={close} />;

// ── Table of Figures ─────────────────────────────────────────────────────

const Figures: DialogComponent = ({ editor, close }) => {
  const [labels, setLabels] = useState<string[]>(["Equation", "Figure", "Table"]);
  const [f, setF] = useState({ label: "Figure", includeLabel: true, pageNumbers: true, rightAlign: true, leader: "dot" });
  const { run, error } = useRun(editor, close);
  useEffect(() => {
    void captionLabels(editor).then(setLabels);
  }, [editor]);
  const lines: SampleLine[] = [
    [1, "1"],
    [2, "3"],
  ].map(([n, page]) => ({ level: 0, text: f.includeLabel ? `${f.label} ${n}: Text` : "Text", page: f.pageNumbers ? String(page) : "" }));
  const leaderOn = f.pageNumbers && f.rightAlign;
  return (
    <Sheet title="Table of Figures" onCancel={close} onAccept={() => run("references.tableOfFigures", { label: f.label, includeLabel: f.includeLabel, pageNumbers: f.pageNumbers, rightAlign: f.rightAlign, tabLeader: f.leader })} error={error}>
      <SampleCard lines={lines} right={f.rightAlign} leader={leaderOn ? f.leader : "none"} />
      <Section>
        <Row label="Caption label">
          <Choice value={f.label} options={labels.map((l) => ({ value: l, label: l }))} onChange={(label) => setF({ ...f, label })} />
        </Row>
        <Row>
          <Check checked={f.includeLabel} onChange={(v) => setF({ ...f, includeLabel: v })} label="Include label and number" />
        </Row>
        <Row>
          <Check checked={f.pageNumbers} onChange={(v) => setF({ ...f, pageNumbers: v })} label="Show page numbers" />
        </Row>
        <Row disabled={!f.pageNumbers}>
          <Check checked={f.rightAlign} disabled={!f.pageNumbers} onChange={(v) => setF({ ...f, rightAlign: v })} label="Right align page numbers" />
        </Row>
        <Row label="Tab leader" disabled={!leaderOn}>
          <Choice value={f.leader} options={LEADERS} disabled={!leaderOn} onChange={(leader) => setF({ ...f, leader })} />
        </Row>
      </Section>
    </Sheet>
  );
};

dialog("toc", Toc);
dialog("tocOptions", (p) => <Toc {...p} props={{ ...obj(p.props), child: "options" }} />);
dialog("tocStyles", TocStyles);
dialog("tableOfFigures", Figures, { "references.tableOfFigures": noSettings });
