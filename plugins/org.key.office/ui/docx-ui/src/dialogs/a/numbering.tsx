// Home › Paragraph › Numbering's two dialogs: Set Numbering Value (`para.setNumberingValue {value}`:
// the caret's item and those after it restart at the value) and Define New Number Format
// (`para.defineNumber {format, text, start}`: a one-level list of the selected paragraphs).
import { useState } from "react";
import { registerDialog, type DialogComponent } from "../../state/editor";
import { Field, Grid, NumberInput, Preview, Section, Select, Sheet, TextInput } from "../shared";
import { formatNumber } from "./list-util";

const NUMBER_STYLES: [string, string][] = [
  ["decimal", "1, 2, 3, …"],
  ["upperRoman", "I, II, III, …"],
  ["lowerRoman", "i, ii, iii, …"],
  ["upperLetter", "A, B, C, …"],
  ["lowerLetter", "a, b, c, …"],
  ["decimalZero", "01, 02, 03, …"],
  ["ordinal", "1st, 2nd, 3rd, …"],
  ["cardinalText", "One, Two, Three, …"],
];

/** A number format's text (`%1.`) with the level's number filled in. */
export function numberSample(format: string, text: string, n: number): string {
  return text.replace(/%1/g, formatNumber(format, n));
}

const SetNumberingValue: DialogComponent = ({ editor, close }) => {
  const [value, setValue] = useState<number | null>(1);
  return (
    <Sheet
      title="Set Numbering Value"
      width={360}
      okDisabled={value === null}
      onOk={async () => {
        await editor.run("para.setNumberingValue", { value: value ?? 1 });
        close();
      }}
      close={close}
      name="numberingValue"
    >
      <Section plain>
        <Field label="Set value to">
          <NumberInput value={value} min={0} max={100000} decimals={0} onChange={setValue} label="Set value to" />
        </Field>
      </Section>
    </Sheet>
  );
};

const DefineNumber: DialogComponent = ({ editor, close }) => {
  const [format, setFormat] = useState("decimal");
  const [text, setText] = useState("%1.");
  const [start, setStart] = useState<number | null>(1);
  const ok = text.includes("%1");
  return (
    <Sheet
      title="Define New Number Format"
      width={420}
      okDisabled={!ok || start === null}
      onOk={async () => {
        await editor.run("para.defineNumber", { format, text, start: start ?? 1 });
        close();
      }}
      close={close}
      error={ok ? null : "The number format needs the number (%1)."}
      name="defineNumber"
    >
      <Section title="Number format">
        <Grid cols={2}>
          <Field label="Number style">
            <Select<string> value={format} options={NUMBER_STYLES} onChange={setFormat} label="Number style" />
          </Field>
          <Field label="Start at">
            <NumberInput value={start} min={0} max={100000} decimals={0} onChange={setStart} label="Start at" />
          </Field>
          <Field label="Number format">
            <TextInput value={text} onChange={setText} label="Number format" mono />
          </Field>
        </Grid>
      </Section>
      <Section title="Preview">
        <Preview height={92} center={false}>
          <div className="kdx-number-sample">
            {[0, 1, 2].map((i) => (
              <div key={i}>
                <span>{numberSample(format, text, (start ?? 1) + i)}</span>
                <span className="kdx-number-sample-line" />
              </div>
            ))}
          </div>
        </Preview>
      </Section>
    </Sheet>
  );
};

registerDialog("numberingValue", SetNumberingValue);
registerDialog("defineNumber", DefineNumber);
