// Define New Multilevel List (Home › Paragraph › Multilevel List › Define New Multilevel List…),
// from egui's dialogs_lists.rs: nine levels, each with its number format (text with %n
// placeholders, style, start, restart, linked paragraph style, font, bold, italic, legal) and
// position (alignment, aligned at, text indent at, follow with, tab stop). Opens on the caret's
// list (or the default numbered list); OK runs `list.define {levels}`, a new list applied to the
// selected paragraphs.
import { useEffect, useMemo, useState } from "react";
import { registerDialog, type DialogComponent, type EditorController } from "../../state/editor";
import { Check, Columns, Field, Grid, ListBox, MeasureInput, NumberInput, Preview, Radios, Section, Select, Sheet, TextInput, query } from "../shared";
import { defaultLevel, LEVELS, levelParams, readLevel, sample, type LevelForm, type LevelJson } from "./list-util";

const STYLES: [string, string][] = [
  ["decimal", "1, 2, 3, …"],
  ["lowerLetter", "a, b, c, …"],
  ["upperLetter", "A, B, C, …"],
  ["lowerRoman", "i, ii, iii, …"],
  ["upperRoman", "I, II, III, …"],
  ["decimalZero", "01, 02, 03, …"],
  ["ordinal", "1st, 2nd, 3rd, …"],
  ["cardinalText", "One, Two, Three, …"],
  ["bullet", "• Bullet"],
  ["none", "None"],
];
const FOLLOWS: [string, string][] = [
  ["tab", "Tab character"],
  ["space", "Space"],
  ["nothing", "Nothing"],
];
/** Positions egui allows (POSITION_RANGE), points. */
const MIN_POS = -720;
const MAX_POS = 1584;

async function readLevels(editor: EditorController): Promise<LevelForm[]> {
  let levels: LevelJson[] | null = null;
  if (editor.state.format.list) {
    try {
      const got = (await query(editor, "list.get")) as { levels?: LevelJson[] };
      levels = got.levels ?? null;
    } catch {
      levels = null;
    }
  }
  return Array.from({ length: LEVELS }, (_, i) => readLevel(i, levels ? levels[i] ?? null : defaultLevel(i)));
}

/** Visible paragraph styles, by name (for Link level to style). */
async function paragraphStyles(editor: EditorController): Promise<[string, string][]> {
  type Row = { id?: string; name?: string; type?: string; kind?: string; hidden?: boolean };
  let rows: Row[] = [];
  try {
    rows = ((await query(editor, "styles.manage", { sort: "alphabetical" })) as Row[]).filter((r) => (r.type === "paragraph" || r.type === "linked") && !r.hidden);
  } catch {
    try {
      rows = ((await query(editor, "styles.list")) as Row[]).filter((r) => r.kind === "paragraph");
    } catch {
      rows = [];
    }
  }
  return rows
    .filter((r) => r.id && r.name)
    .map((r) => [r.id!, r.name!] as [string, string])
    .sort((a, b) => a[1].localeCompare(b[1]));
}

function ListPreview({ levels, edited }: { levels: LevelForm[]; edited: number }) {
  // 324 points of line span the preview's width, as egui's.
  const x = (pt: number) => `${(Math.min(Math.max(pt, 0), 300) / 324) * 100}%`;
  return (
    <Preview height={190} center={false} label="Preview">
      <div className="kdx-list-preview">
        {levels.map((l, i) => {
          const s = sample(levels, i);
          const transform = l.align === "center" ? "translateX(-50%)" : l.align === "right" ? "translateX(-100%)" : undefined;
          return (
            <div key={i} className="kdx-list-preview-row" data-edited={i === edited || undefined}>
              <span className="kdx-list-number" style={{ left: x(l.alignedAt), transform, fontWeight: l.bold ? 700 : undefined, fontStyle: l.italic ? "italic" : undefined, fontFamily: l.font ? `"${l.font}"` : undefined }}>
                {s}
                {l.follow === "space" && <span className="kdx-list-gap" />}
                {l.follow !== "tab" && <span className="kdx-list-bar kdx-list-bar-inline" />}
              </span>
              {l.follow === "tab" && <span className="kdx-list-bar" style={{ left: `max(${x(l.indentAt)}, calc(${x(l.alignedAt)} + ${s.length * 0.6 + 0.2}em))` }} />}
            </div>
          );
        })}
      </div>
    </Preview>
  );
}

const DefineList: DialogComponent = ({ editor, close }) => {
  const [levels, setLevels] = useState<LevelForm[] | null>(null);
  const [styles, setStyles] = useState<[string, string][]>([]);
  const [level, setLevel] = useState(0);
  useEffect(() => {
    let live = true;
    void readLevels(editor).then((l) => live && setLevels(l));
    void paragraphStyles(editor).then((s) => live && setStyles(s));
    return () => {
      live = false;
    };
  }, [editor]);

  const all = levels ?? Array.from({ length: LEVELS }, (_, i) => readLevel(i, defaultLevel(i)));
  const i = Math.min(level, LEVELS - 1);
  const l = all[i];
  const set = (patch: Partial<LevelForm>) => setLevels(all.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const levelNames = useMemo(() => Array.from({ length: i }, (_, k) => [k + 1, `Level ${k + 1}`] as [number, string]), [i]);

  const chooseStyle = (format: string) => {
    let text = l.text;
    if (format === "bullet") text = "•";
    else if (l.format === "bullet" || !l.text.includes("%")) text = `%${i + 1}.`;
    set({ format, text });
  };

  const ok = async () => {
    await editor.run("list.define", { levels: all.map((x, k) => levelParams(x, k)) });
    close();
  };

  const tab = l.follow === "tab";
  return (
    <Sheet title="Define New Multilevel List" width={640} onOk={ok} okDisabled={!levels} close={close} name="defineList">
      <Columns template="120px 1fr">
        <Section title="Click level to modify" plain>
          <ListBox<number> label="Click level to modify" height={190} value={i} onChange={setLevel} items={all.map((_, k) => ({ value: k, label: String(k + 1) }))} />
        </Section>
        <Section title="Preview" plain>
          <ListPreview levels={all} edited={i} />
        </Section>
      </Columns>
      <Section title="Number format">
        <div className="kdx-pad">
          <Grid cols={2}>
            <Field label="Enter formatting for number:">
              <TextInput value={l.text} onChange={(text) => set({ text })} label="Enter formatting for number" />
            </Field>
            <Field label="Font:">
              <TextInput value={l.font} onChange={(font) => set({ font })} placeholder="Text font" label="Font" />
            </Field>
            <Field label="Number style for this level:">
              <Select<string> value={STYLES.some(([k]) => k === l.format) ? l.format : null} options={STYLES} onChange={chooseStyle} label="Number style for this level" />
            </Field>
            <Field label="Include level number from:" disabled={i === 0}>
              <Select<number>
                value={null}
                disabled={i === 0}
                options={levelNames}
                onChange={(n) => set({ text: `${l.text}%${n}` })}
                label="Include level number from"
              />
            </Field>
            <Field label="Start at:">
              <NumberInput value={l.start} onChange={(v) => set({ start: Math.round(Math.min(32767, Math.max(0, v ?? 0))) })} min={0} max={32767} decimals={0} label="Start at" />
            </Field>
            <Field label="Link level to style:">
              <Select<string> value={l.style} options={[["", "(no style)"], ...styles]} onChange={(style) => set({ style })} label="Link level to style" />
            </Field>
          </Grid>
          {i > 0 && (
            <div className="kdx-inline" style={{ marginTop: 10 }}>
              <Check checked={l.restart} onChange={(restart) => set({ restart })} label="Restart list after:" />
              <Select<number>
                value={Math.min(Math.max(l.restartAfter, 1), i)}
                disabled={!l.restart}
                options={levelNames}
                onChange={(restartAfter) => set({ restartAfter: Math.min(8, restartAfter) })}
                label="Restart list after"
              />
            </div>
          )}
          <div className="kdx-checks" style={{ marginTop: 8, ["--kdx-check-cols" as string]: 3 }}>
            <Check checked={l.bold} onChange={(bold) => set({ bold })} label="Bold" />
            <Check checked={l.italic} onChange={(italic) => set({ italic })} label="Italic" />
            <Check checked={l.legal} onChange={(legal) => set({ legal })} label="Legal style numbering" />
          </div>
        </div>
      </Section>
      <Section title="Position">
        <div className="kdx-pad">
          <div className="kdx-inline">
            <span className="kdx-muted">Number alignment:</span>
            <Radios<string>
              row
              value={["left", "center", "right"].includes(l.align) ? l.align : "left"}
              options={[
                ["left", "Left"],
                ["center", "Center"],
                ["right", "Right"],
              ]}
              onChange={(align) => set({ align })}
            />
          </div>
          <Grid cols={3}>
            <Field label="Aligned at:">
              <MeasureInput value={l.alignedAt} onChange={(v) => v !== null && set({ alignedAt: v })} min={MIN_POS} max={MAX_POS} label="Aligned at" />
            </Field>
            <Field label="Text indent at:">
              <MeasureInput value={l.indentAt} onChange={(v) => v !== null && set({ indentAt: v })} min={MIN_POS} max={MAX_POS} label="Text indent at" />
            </Field>
            <Field label="Follow number with:">
              <Select<string> value={FOLLOWS.some(([k]) => k === l.follow) ? l.follow : "tab"} options={FOLLOWS} onChange={(follow) => set({ follow })} label="Follow number with" />
            </Field>
          </Grid>
          <div className="kdx-inline" style={{ marginTop: 10 }}>
            <Check checked={l.tabOn} disabled={!tab} onChange={(tabOn) => set({ tabOn })} label="Add tab stop at:" />
            <MeasureInput value={l.tabAt} disabled={!tab || !l.tabOn} onChange={(v) => v !== null && set({ tabAt: v })} min={MIN_POS} max={MAX_POS} label="Add tab stop at" />
          </div>
        </div>
      </Section>
    </Sheet>
  );
};

registerDialog("defineList", DefineList);
