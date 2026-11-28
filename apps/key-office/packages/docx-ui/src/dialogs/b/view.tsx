// Word Count and Zoom (egui dialogs_view.rs).
import { useState } from "react";
import type { DialogComponent } from "../../state/editor";
import { Btn, Check, dialog, NumField, Radios, Row, Section, Sheet, noSettings, num, useEngine, useRun } from "./kit";

const ROWS: [string, string][] = [
  ["Pages", "pages"],
  ["Words", "words"],
  ["Characters (no spaces)", "characters"],
  ["Characters (with spaces)", "charactersWithSpaces"],
  ["Paragraphs", "paragraphs"],
  ["Lines", "lines"],
];

const WordCount: DialogComponent = ({ editor, close }) => {
  const [include, setInclude] = useState(true);
  const stats = useEngine<Record<string, number>>(editor, "review.wordCount", { includeTextBoxes: include });
  return (
    <Sheet title="Word Count" size="sm" onCancel={close} cancelLabel="Close" error={stats.error}>
      <Section title="Statistics">
        {ROWS.map(([label, key]) => (
          <Row key={key} label={label}>
            <span style={{ fontVariantNumeric: "tabular-nums" }}>{stats.data ? num(stats.data[key]).toLocaleString() : "…"}</span>
          </Row>
        ))}
      </Section>
      <Section>
        <Row>
          <Check checked={include} onChange={setInclude} label="Include text boxes, footnotes and endnotes" />
        </Row>
      </Section>
    </Sheet>
  );
};

const PRESETS = [200, 100, 75];
const FITS: [string, string][] = [
  ["pageWidth", "Page Width"],
  ["onePage", "Whole Page"],
  ["multiplePages", "Many Pages"],
];

const Zoom: DialogComponent = ({ editor, close }) => {
  const [percent, setPercent] = useState(Math.round(editor.state.view.zoom * 100));
  const { run, error } = useRun(editor, close);
  const preset = PRESETS.includes(percent) ? percent : -1;
  return (
    <Sheet title="Zoom" size="sm" onCancel={close} onAccept={() => run("view.zoom", { value: percent })} error={error}>
      <Section title="Zoom to">
        <Row>
          <Radios inline value={preset} options={PRESETS.map((p) => ({ value: p, label: `${p}%` }))} onChange={setPercent} />
        </Row>
        <Row label="Percent">
          <input
            type="range"
            min={Math.log(10)}
            max={Math.log(500)}
            step={0.001}
            value={Math.log(Math.max(10, percent))}
            onChange={(e) => setPercent(Math.round(Math.exp(Number(e.target.value))))}
            style={{ flex: 1, accentColor: "var(--kx-accent)" }}
          />
          <NumField value={percent} onChange={(v) => setPercent(Math.round(v))} min={10} max={500} unit="%" digits={0} width={56} />
        </Row>
      </Section>
      <Section title="Fit">
        <Row>
          {FITS.map(([value, label]) => (
            <Btn key={value} size="small" onClick={() => run("view.zoom", { value })}>
              {label}
            </Btn>
          ))}
        </Row>
      </Section>
    </Sheet>
  );
};

dialog("wordCount", WordCount, { "review.wordCount": noSettings });
dialog("zoom", Zoom);
