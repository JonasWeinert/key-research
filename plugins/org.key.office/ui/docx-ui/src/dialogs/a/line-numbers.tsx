// Line Numbers (Layout › Line Numbers › Line Numbering Options…, `lineNumbers`) and Page Number
// Format (Insert › Page Number › Format Page Numbers…, `pageNumbers`) for the caret's section.
import { useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { Check, Field, Grid, MeasureInput, NumberInput, Radios, Section, Select, Sheet, useLoad } from "../shared";
import { readSection } from "./layout-util";

type Restart = "restartPage" | "restartSection" | "continuous";
interface LineNumbersForm {
  on: boolean;
  start: number;
  autoDistance: boolean;
  distance: number;
  countBy: number;
  restart: Restart;
}

/** `layout.lineNumbers` parameters for the form (egui `LineNumbersForm::params`). */
export function lineNumbersParams(f: LineNumbersForm): Record<string, unknown> {
  if (!f.on) return { value: "none" };
  return { value: f.restart, start: f.start, countBy: f.countBy, distance: f.autoDistance ? 0 : Math.max(0, f.distance) };
}

const LineNumbersDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(async () => {
    const l = (await readSection(editor)).lineNumbers;
    const cur = l ?? { countBy: 1, start: 1, distance: 0, restart: "page" as const };
    const form: LineNumbersForm = {
      on: !!l,
      start: Math.max(1, cur.start),
      autoDistance: cur.distance <= 0,
      distance: cur.distance > 0 ? cur.distance : 0.25 * 72,
      countBy: Math.max(1, cur.countBy),
      restart: cur.restart === "section" ? "restartSection" : cur.restart === "continuous" ? "continuous" : "restartPage",
    };
    return form;
  }, []);
  const [edit, setEdit] = useState<LineNumbersForm | null>(null);
  const f = edit ?? loaded.data;
  const set = (p: Partial<LineNumbersForm>) => f && setEdit({ ...f, ...p });
  const on = !!f?.on;
  return (
    <Sheet
      title="Line Numbers"
      width={400}
      onOk={async () => {
        if (f) await editor.run("layout.lineNumbers", lineNumbersParams(f));
        close();
      }}
      okDisabled={!f}
      close={close}
      error={loaded.error}
      name="lineNumbers"
    >
      {f && (
        <>
          <Section plain>
            <Check checked={f.on} onChange={(v) => set({ on: v })} label="Add line numbering" />
          </Section>
          <Section title="Options">
            <div className="kdx-pad kdx-stack">
              <Grid cols={2}>
                <Field label="Start at" disabled={!on}>
                  <NumberInput value={f.start} min={1} max={32767} decimals={0} disabled={!on} onChange={(v) => v !== null && set({ start: v })} />
                </Field>
                <Field label="Count by" disabled={!on}>
                  <NumberInput value={f.countBy} min={1} max={100} decimals={0} disabled={!on} onChange={(v) => v !== null && set({ countBy: v })} />
                </Field>
                <Field label="From text" disabled={!on || f.autoDistance}>
                  <MeasureInput value={f.distance} min={0} max={22 * 72} disabled={!on || f.autoDistance} onChange={(v) => v !== null && set({ distance: v })} />
                </Field>
                <Check checked={f.autoDistance} disabled={!on} onChange={(v) => set({ autoDistance: v })} label="Auto" />
              </Grid>
            </div>
          </Section>
          <Section title="Numbering">
            <div className="kdx-pad">
              <Radios
                value={f.restart}
                disabled={!on}
                onChange={(v) => set({ restart: v })}
                options={[
                  ["restartPage", "Restart each page"],
                  ["restartSection", "Restart each section"],
                  ["continuous", "Continuous"],
                ]}
              />
            </div>
          </Section>
        </>
      )}
    </Sheet>
  );
};

/** Number formats Format Page Numbers offers (egui `dialogs_notes::FORMATS`). */
export const PAGE_NUMBER_FORMATS: [string, string][] = [
  ["decimal", "1, 2, 3, …"],
  ["lowerLetter", "a, b, c, …"],
  ["upperLetter", "A, B, C, …"],
  ["lowerRoman", "i, ii, iii, …"],
  ["upperRoman", "I, II, III, …"],
];

const PageNumbersDialog: DialogComponent = ({ editor, close }) => {
  const loaded = useLoad(async () => {
    const sp = await readSection(editor);
    return { format: sp.pageNumFormat, cont: sp.pageNumStart === null, start: Math.min(100000, sp.pageNumStart ?? 1) };
  }, []);
  const [edit, setEdit] = useState<{ format: string; cont: boolean; start: number } | null>(null);
  const f = edit ?? loaded.data;
  const set = (p: Partial<NonNullable<typeof f>>) => f && setEdit({ ...f, ...p });
  const formats = f && !PAGE_NUMBER_FORMATS.some(([v]) => v === f.format) ? [...PAGE_NUMBER_FORMATS, [f.format, f.format] as [string, string]] : PAGE_NUMBER_FORMATS;
  return (
    <Sheet
      title="Page Number Format"
      width={400}
      onOk={async () => {
        if (f) await editor.run("layout.pageNumberFormat", { format: f.format, start: f.cont ? null : f.start });
        close();
      }}
      okDisabled={!f}
      close={close}
      error={loaded.error}
      name="pageNumbers"
    >
      {f && (
        <>
          <Section title="Number format">
            <div className="kdx-pad">
              <Select value={f.format} options={formats} onChange={(v) => set({ format: v })} label="Number format" width="100%" />
            </div>
          </Section>
          <Section title="Page numbering">
            <div className="kdx-pad kdx-stack">
              <Radios
                value={f.cont ? "cont" : "start"}
                onChange={(v) => set({ cont: v === "cont" })}
                options={[
                  ["cont", "Continue from previous section"],
                  ["start", "Start at:"],
                ]}
              />
              <NumberInput value={f.start} min={0} max={100000} decimals={0} disabled={f.cont} onChange={(v) => v !== null && set({ start: v })} label="Start at" />
            </div>
          </Section>
        </>
      )}
    </Sheet>
  );
};

registerDialog("lineNumbers", LineNumbersDialog);
registerDialog("pageNumbers", PageNumbersDialog);
