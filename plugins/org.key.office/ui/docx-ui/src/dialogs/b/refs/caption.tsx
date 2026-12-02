// Caption, with New Label and Numbering (egui dialogs_refs/caption.rs).
import { useEffect, useState } from "react";
import type { DialogComponent } from "../../../state/editor";
import { Btn, Check, Choice, Row, Section, Sheet, TextField, dialog, noSettings, obj, useRun } from "../kit";
import { BUILT_IN_LABELS, HEADING_LEVELS, NUMBER_FORMATS, SEPARATORS, cleanLabel, inTable, lastLabel, ownLabels, setLastLabel, setUserLabels } from "./common";

interface CaptionForm {
  label: string;
  labels: string[];
  text: string;
  position: "below" | "above";
  excludeLabel: boolean;
  format: string;
  chapter: boolean;
  chapterLevel: number;
  separator: string;
}

function readCaption(): CaptionForm {
  const labels = ownLabels();
  const last = lastLabel();
  return {
    label: labels.includes(last) ? last : "Figure",
    labels,
    text: "",
    position: "below",
    excludeLabel: false,
    format: "ARABIC",
    chapter: false,
    chapterLevel: 1,
    separator: "-",
  };
}

/** The number as it will show (`Figure 1-A`). */
export function captionPreview(f: Pick<CaptionForm, "format" | "chapter" | "separator" | "excludeLabel" | "label">): string {
  const n = { alphabetic: "a", ALPHABETIC: "A", roman: "i", ROMAN: "I" }[f.format] ?? "1";
  const chapter = f.chapter ? `1${f.separator}` : "";
  const label = f.excludeLabel ? "" : `${f.label} `;
  return `${label}${chapter}${n}`;
}

function captionParams(f: CaptionForm) {
  const v: Record<string, unknown> = { label: f.label, text: f.text.trim(), position: f.position, excludeLabel: f.excludeLabel, format: f.format };
  if (f.chapter) {
    v.chapter = f.chapterLevel;
    v.separator = f.separator;
  }
  return v;
}

const Caption: DialogComponent = ({ editor, props, close }) => {
  const opened = obj(props).child;
  const [f, setF] = useState<CaptionForm>(readCaption);
  const [child, setChild] = useState<"newLabel" | "numbering" | null>(opened === "newLabel" ? "newLabel" : opened === "captionNumbering" ? "numbering" : null);
  const { run, error } = useRun(editor, close);
  useEffect(() => {
    void inTable(editor).then((yes) => yes && setF((f) => ({ ...f, label: "Table" })));
  }, [editor]);
  const set = (p: Partial<CaptionForm>) => setF({ ...f, ...p });
  const custom = !BUILT_IN_LABELS.includes(f.label);
  const accept = async () => {
    const r = await run("references.caption", captionParams(f));
    if (r !== undefined) setLastLabel(f.label);
  };
  const childDone = () => setChild(null);
  return (
    <>
      <Sheet title="Caption" onCancel={close} onAccept={accept} error={error} start={<Btn onClick={() => setChild("numbering")}>Numbering…</Btn>}>
        <Section>
          <Row label="Caption">
            <span className="kdxb-muted" style={{ whiteSpace: "nowrap" }}>{captionPreview(f)}</span>
            <TextField value={f.text} onChange={(text) => set({ text })} placeholder="Caption text" data-autofocus />
          </Row>
        </Section>
        <Section title="Options">
          <Row label="Label">
            <Choice value={f.label} options={f.labels.map((l) => ({ value: l, label: l }))} onChange={(label) => set({ label })} />
          </Row>
          <Row label="Position">
            <Choice value={f.position} options={[{ value: "below", label: "Below selected item" }, { value: "above", label: "Above selected item" }]} onChange={(position) => set({ position })} />
          </Row>
          <Row>
            <Check checked={f.excludeLabel} onChange={(excludeLabel) => set({ excludeLabel })} label="Exclude label from caption" />
          </Row>
          <Row>
            <Btn size="small" onClick={() => setChild("newLabel")}>New Label…</Btn>
            <Btn
              size="small"
              disabled={!custom}
              onClick={() => {
                const labels = f.labels.filter((l) => l !== f.label);
                setUserLabels(labels);
                set({ labels, label: "Figure" });
              }}
            >
              Delete Label
            </Btn>
          </Row>
        </Section>
      </Sheet>
      {child === "newLabel" && (
        <NewLabel
          onCancel={childDone}
          onAccept={(name) => {
            const labels = f.labels.includes(name) ? f.labels : [...f.labels, name];
            setUserLabels(labels);
            set({ labels, label: name });
            setChild(null);
          }}
        />
      )}
      {child === "numbering" && (
        <Numbering
          form={f}
          onCancel={childDone}
          onAccept={(n) => {
            set(n);
            setChild(null);
          }}
        />
      )}
    </>
  );
};

function NewLabel({ onCancel, onAccept }: { onCancel: () => void; onAccept: (name: string) => void }) {
  const [name, setName] = useState("");
  const clean = cleanLabel(name);
  return (
    <Sheet title="New Label" size="sm" onCancel={onCancel} onAccept={() => { if (clean) onAccept(clean); }} acceptDisabled={!clean}>
      <Section>
        <Row label="Label">
          <TextField value={name} onChange={setName} maxLength={60} data-autofocus />
        </Row>
      </Section>
    </Sheet>
  );
}

type NumberingFields = Pick<CaptionForm, "format" | "chapter" | "chapterLevel" | "separator">;

function Numbering({ form, onCancel, onAccept }: { form: CaptionForm; onCancel: () => void; onAccept: (n: NumberingFields) => void }) {
  const [n, setN] = useState<NumberingFields>({ format: form.format, chapter: form.chapter, chapterLevel: form.chapterLevel, separator: form.separator });
  return (
    <Sheet title="Caption Numbering" size="sm" onCancel={onCancel} onAccept={() => onAccept(n)}>
      <Section>
        <Row label="Format">
          <Choice value={n.format} options={NUMBER_FORMATS} onChange={(format) => setN({ ...n, format })} />
        </Row>
        <Row>
          <Check checked={n.chapter} onChange={(chapter) => setN({ ...n, chapter })} label="Include chapter number" />
        </Row>
        <Row label="Chapter starts with style" disabled={!n.chapter}>
          <Choice value={n.chapterLevel} options={HEADING_LEVELS} disabled={!n.chapter} onChange={(chapterLevel) => setN({ ...n, chapterLevel })} />
        </Row>
        <Row label="Use separator" disabled={!n.chapter}>
          <Choice value={n.separator} options={SEPARATORS} disabled={!n.chapter} onChange={(separator) => setN({ ...n, separator })} />
        </Row>
      </Section>
      <div className="kdxb-note">Example: {captionPreview({ ...form, ...n })}</div>
    </Sheet>
  );
}

dialog("caption", Caption, { "references.caption": noSettings });
dialog("newLabel", (p) => <Caption {...p} props={{ ...obj(p.props), child: "newLabel" }} />);
dialog("captionNumbering", (p) => <Caption {...p} props={{ ...obj(p.props), child: "captionNumbering" }} />);
